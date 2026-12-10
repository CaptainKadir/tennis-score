// Cut a time range out of a fragmented MP4 (what Safari's MediaRecorder writes) without re-encoding.
// Layout: ftyp + moov (init), then moof+mdat fragments. We keep the init plus the fragments covering the
// range, starting at the nearest fragment whose first sample is a keyframe, and rebase each kept fragment's
// tfdt so the new file starts at time 0. Precision is whole fragments (~SLICE_MS) plus the distance back to
// a keyframe, so the file starts up to a few seconds before the point; `offsetMs` says where the point starts.
// Pure: sources are injected ({size, read(off,len)->Promise<Uint8Array>, slice(off,len)->BlobPart}).

const dec = new TextDecoder();
const type4 = (b, o) => dec.decode(b.subarray(o, o + 4));
const view = b => new DataView(b.buffer, b.byteOffset, b.byteLength);

export function bytesSource(u8) {
  return { size: u8.length, read: async (o, l) => u8.slice(o, o + l), slice: (o, l) => u8.slice(o, o + l) };
}
export function blobSource(blob) {
  return { size: blob.size, read: async (o, l) => new Uint8Array(await blob.slice(o, o + l).arrayBuffer()), slice: (o, l) => blob.slice(o, o + l) };
}

// Direct children of a box payload: [{type, start, end, body}] (offsets into `b`).
function children(b, from = 0, to = b.length) {
  const out = []; const dv = view(b);
  for (let p = from; p + 8 <= to;) {
    let size = dv.getUint32(p), hdr = 8;
    if (size === 1) { size = dv.getUint32(p + 8) * 2 ** 32 + dv.getUint32(p + 12); hdr = 16; }
    if (size === 0) size = to - p;
    if (size < hdr || p + size > to) break;
    out.push({ type: type4(b, p + 4), start: p, end: p + size, body: p + hdr });
    p += size;
  }
  return out;
}
const find = (b, list, t) => list.find(c => c.type === t);

// Tracks from moov: [{id, kind:'video'|'audio'|'other', timescale}]. Handler boxes are optional in odd files, so a
// file with no recognisable handler is treated as having one video track (the first).
function tracksOf(moov) {
  const out = []; const dv = view(moov);
  for (const trak of children(moov, 8).filter(c => c.type === 'trak')) {
    const kids = children(moov, trak.body, trak.end);
    const tkhd = find(moov, kids, 'tkhd'); const mdia = find(moov, kids, 'mdia'); if (!mdia) continue;
    const mk = children(moov, mdia.body, mdia.end);
    const mdhd = find(moov, mk, 'mdhd'), hdlr = find(moov, mk, 'hdlr');
    let id = null; if (tkhd) id = dv.getUint32(tkhd.body + (dv.getUint8(tkhd.body) === 1 ? 20 : 12));
    const timescale = mdhd ? (dv.getUint32(mdhd.body + (dv.getUint8(mdhd.body) === 1 ? 20 : 12)) || 1000) : 1000;
    const h = hdlr ? type4(moov, hdlr.body + 8) : '';
    out.push({ id, kind: h === 'vide' ? 'video' : h === 'soun' ? 'audio' : 'other', timescale });
  }
  if (!out.some(t => t.kind === 'video') && out.length) out[0].kind = 'video';
  return out;
}

const NON_SYNC = 0x10000;
// One traf: track id, start tick, duration ticks (or null), first-sample keyframe (true/false/null when unknown).
function parseTraf(m, traf) {
  const dv = view(m);
  const kids = children(m, traf.body, traf.end);
  const tfhd = find(m, kids, 'tfhd'), tfdt = find(m, kids, 'tfdt'), trun = find(m, kids, 'trun');
  if (!tfdt || !trun) return null;
  let defDur = null, defFlags = null, trackId = null;
  if (tfhd) {
    const fl = dv.getUint32(tfhd.body) & 0xffffff; trackId = dv.getUint32(tfhd.body + 4); let p = tfhd.body + 4 + 4; // flags, track id
    if (fl & 0x1) p += 8; if (fl & 0x2) p += 4;
    if (fl & 0x8) { defDur = dv.getUint32(p); p += 4; }
    if (fl & 0x10) p += 4;
    if (fl & 0x20) defFlags = dv.getUint32(p);
  }
  const tv = dv.getUint8(tfdt.body);
  const dtOff = { off: tfdt.body + 4, ver: tv };
  const start = tv === 1 ? dv.getUint32(dtOff.off) * 2 ** 32 + dv.getUint32(dtOff.off + 4) : dv.getUint32(dtOff.off);
  const fl = dv.getUint32(trun.body) & 0xffffff, n = dv.getUint32(trun.body + 4);
  let p = trun.body + 8;
  if (fl & 0x1) p += 4;
  let first = null; if (fl & 0x4) { first = dv.getUint32(p); p += 4; }
  let dur = 0, durKnown = true;
  for (let i = 0; i < n; i++) {
    if (fl & 0x100) { dur += dv.getUint32(p); p += 4; } else if (defDur != null) dur += defDur; else durKnown = false;
    if (fl & 0x200) p += 4;
    if (fl & 0x400) { if (i === 0 && first == null) first = dv.getUint32(p); p += 4; }
    if (fl & 0x800) p += 4;
  }
  const flags = first ?? defFlags;
  return { trackId, start, dur: durKnown && n ? dur : null, sync: flags == null ? null : !(flags & NON_SYNC), dtOff };
}
// A moof may hold one traf per track (video+audio together) or just one track (Safari interleaves single-track fragments).
function parseMoof(m) {
  const trafs = children(m, 8).filter(c => c.type === 'traf').map(t => parseTraf(m, t)).filter(Boolean);
  return trafs.length ? trafs : null;
}

// Scan top-level boxes (reading only headers and each moof). Returns
// {timescale, initEnd, frags:[{off, len, moofLen, startMs, endMs, sync}], audio:[...], hasAudio}.
// `frags` are the video-track fragments (they drive timing and keyframes); `audio` are fragments carrying only
// non-video tracks, each with startMs/endMs. frags is empty when not fragmented.
export async function indexFragments(src) {
  const all = []; let tracks = [], initEnd = 0, pending = null, sawFrag = false;
  for (let off = 0; off + 8 <= src.size;) {
    const h = await src.read(off, 16); const dv = view(h);
    let size = dv.getUint32(0), hdr = 8; const t = type4(h, 4);
    if (size === 1 && h.length >= 16) { size = dv.getUint32(8) * 2 ** 32 + dv.getUint32(12); hdr = 16; }
    if (size === 0) size = src.size - off;
    if (size < hdr || off + size > src.size) break; // truncated tail
    if (t === 'moov') tracks = tracksOf(await src.read(off, size));
    if (t === 'moof') {
      const trafs = parseMoof(await src.read(off, size));
      pending = trafs ? { off, moofLen: size, trafs } : null;
    } else if (t === 'mdat' && pending) {
      all.push({ off: pending.off, len: off + size - pending.off, moofLen: pending.moofLen, trafs: pending.trafs });
      pending = null; sawFrag = true;
    } else if (!sawFrag && t !== 'mdat') initEnd = off + size;
    off += size;
  }
  const video = tracks.find(t => t.kind === 'video');
  const vts = video?.timescale ?? 1000;
  const tsOf = id => tracks.find(t => t.id === id)?.timescale ?? vts;
  const isVideo = tr => tracks.length <= 1 || tr.trackId === video?.id;
  const frags = [], audio = [];
  for (const f of all) {
    const v = f.trafs.find(isVideo);
    if (v) frags.push({ off: f.off, len: f.len, moofLen: f.moofLen, startTick: v.start, durTick: v.dur, sync: v.sync, av: f.trafs.some(t => !isVideo(t)) });
    else {
      const a = f.trafs[0], ts = tsOf(a.trackId);
      audio.push({ av: true, off: f.off, len: f.len, moofLen: f.moofLen, startMs: Math.round(a.start * 1000 / ts), endMs: Math.round((a.start + (a.dur ?? 0)) * 1000 / ts) });
    }
  }
  frags.forEach((f, i) => {
    const next = frags[i + 1];
    f.startMs = Math.round(f.startTick * 1000 / vts);
    const endTick = next ? next.startTick : f.startTick + (f.durTick ?? 0);
    f.endMs = Math.round(endTick * 1000 / vts);
  });
  const firstOff = Math.min(frags[0]?.off ?? Infinity, audio[0]?.off ?? Infinity);
  if (Number.isFinite(firstOff)) initEnd = firstOff;
  const hasAudio = tracks.some(t => t.kind === 'audio');
  return { timescale: vts, initEnd, frags, audio, hasAudio, tracks, isVideo };
}

// Choose fragments for [startMs, endMs]: back to the nearest keyframe fragment, forward to the one covering endMs.
// aligned=false means keyframe flags were not readable, so the start may not decode cleanly (±1 fragment).
export function pickRange(ix, startMs, endMs) {
  const fr = ix.frags; if (!fr.length) return null;
  const last = fr[fr.length - 1];
  if (startMs >= last.endMs) return null;
  let from = 0; for (let i = 0; i < fr.length; i++) if (fr[i].startMs <= startMs) from = i;
  let aligned = true;
  let k = from; while (k > 0 && fr[k].sync === false) k--;
  if (fr[k].sync === null) aligned = false;
  from = k;
  let to = fr.length - 1; for (let i = from; i < fr.length; i++) if (fr[i].endMs >= endMs) { to = i; break; }
  return { from, to, startMs: fr[from].startMs, endMs: fr[to].endMs, aligned };
}

// Returns {parts, startMs, endMs, offsetMs, durationMs, aligned, hasAudio, audioFragments} or null if the range is past the recording.
// `parts` go straight into new Blob([...parts], {type}). Throws when the file is not a fragmented mp4.
// Video fragments pick the range (keyframe aligned). Audio-only fragments overlapping that span are kept too, and
// every track's tfdt is rebased by the same instant so audio and video stay in sync.
export async function cutMp4(src, startMs, endMs) {
  const ix = await indexFragments(src);
  if (!ix.frags.length) throw new Error('not fragmented mp4');
  const r = pickRange(ix, startMs, endMs); if (!r) return null;
  const vFrom = ix.frags[r.from], baseMs = vFrom.startTick * 1000 / ix.timescale;
  const tsOf = id => ix.tracks.find(t => t.id === id)?.timescale ?? ix.timescale;
  const keep = [];
  for (let i = r.from; i <= r.to; i++) keep.push(ix.frags[i]);
  for (const a of ix.audio) if (a.startMs >= r.startMs - 50 && a.startMs < r.endMs) keep.push(a);
  keep.sort((a, b) => a.off - b.off);
  const parts = [src.slice(0, ix.initEnd)];
  for (const f of keep) {
    const moof = await src.read(f.off, f.moofLen);
    const dv = view(moof);
    for (const t of parseMoof(moof)) {
      const base = ix.isVideo(t) ? vFrom.startTick : Math.round(baseMs * tsOf(t.trackId) / 1000);
      const next = Math.max(0, t.start - base);
      if (t.dtOff.ver === 1) { dv.setUint32(t.dtOff.off, Math.floor(next / 2 ** 32)); dv.setUint32(t.dtOff.off + 4, next >>> 0); }
      else dv.setUint32(t.dtOff.off, next >>> 0);
    }
    parts.push(moof, src.slice(f.off + f.moofLen, f.len - f.moofLen));
  }
  return { parts, startMs: r.startMs, endMs: r.endMs, offsetMs: Math.max(0, Math.round(startMs - r.startMs)), durationMs: r.endMs - r.startMs, aligned: r.aligned, hasAudio: ix.hasAudio, audioFragments: keep.filter(f => f.av).length };
}
