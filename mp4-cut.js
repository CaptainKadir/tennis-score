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

function timescaleOf(moov) {
  const trak = find(moov, children(moov, 8), 'trak'); if (!trak) return 1000;
  const mdia = find(moov, children(moov, trak.body, trak.end), 'mdia'); if (!mdia) return 1000;
  const mdhd = find(moov, children(moov, mdia.body, mdia.end), 'mdhd'); if (!mdhd) return 1000;
  const v = view(moov).getUint8(mdhd.body);
  return view(moov).getUint32(mdhd.body + (v === 1 ? 20 : 12)) || 1000;
}

const NON_SYNC = 0x10000;
// Parse one moof: start tick, duration ticks (or null), first-sample keyframe (true/false/null when unknown).
function parseMoof(m) {
  const dv = view(m);
  const traf = find(m, children(m, 8), 'traf'); if (!traf) return null;
  const kids = children(m, traf.body, traf.end);
  const tfhd = find(m, kids, 'tfhd'), tfdt = find(m, kids, 'tfdt'), trun = find(m, kids, 'trun');
  if (!tfdt || !trun) return null;
  let defDur = null, defFlags = null;
  if (tfhd) {
    const fl = dv.getUint32(tfhd.body) & 0xffffff; let p = tfhd.body + 4 + 4; // flags, track id
    if (fl & 0x1) p += 8; if (fl & 0x2) p += 4;
    if (fl & 0x8) { defDur = dv.getUint32(p); p += 4; }
    if (fl & 0x10) p += 4;
    if (fl & 0x20) defFlags = dv.getUint32(p);
  }
  const tv = dv.getUint8(tfdt.body);
  const dtOff = { off: tfdt.body + 4, ver: tv };
  const start = tv === 1 ? dv.getUint32(dtOff.off) * 2 ** 32 + dv.getUint32(dtOff.off + 4) : dv.getUint32(dtOff.off);
  const fl = dv.getUint32(trun.body) & 0xffffff, n = dv.getUint32(trun.body + 4);
  let p = trun.body + 8; const dataOffsetAt = fl & 0x1 ? p : null;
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
  return { start, dur: durKnown && n ? dur : null, sync: flags == null ? null : !(flags & NON_SYNC), dtOff, dataOffsetAt };
}

// Scan top-level boxes (reading only headers and each moof). Returns
// {timescale, initEnd, frags:[{off, len, moofLen, startMs, endMs, sync}]}; frags is empty when not fragmented.
export async function indexFragments(src) {
  const frags = []; let timescale = 1000, initEnd = 0, pending = null;
  for (let off = 0; off + 8 <= src.size;) {
    const h = await src.read(off, 16); const dv = view(h);
    let size = dv.getUint32(0), hdr = 8; const t = type4(h, 4);
    if (size === 1 && h.length >= 16) { size = dv.getUint32(8) * 2 ** 32 + dv.getUint32(12); hdr = 16; }
    if (size === 0) size = src.size - off;
    if (size < hdr || off + size > src.size) break; // truncated tail
    if (t === 'moov') timescale = timescaleOf(await src.read(off, size));
    if (t === 'moof') {
      const info = parseMoof(await src.read(off, size));
      pending = info ? { off, moofLen: size, info } : null;
    } else if (t === 'mdat' && pending) {
      const { info } = pending;
      frags.push({ off: pending.off, len: off + size - pending.off, moofLen: pending.moofLen, startTick: info.start, durTick: info.dur, sync: info.sync });
      pending = null;
    } else if (!frags.length && t !== 'mdat') initEnd = off + size;
    off += size;
  }
  frags.forEach((f, i) => {
    const next = frags[i + 1];
    f.startMs = Math.round(f.startTick * 1000 / timescale);
    const endTick = next ? next.startTick : f.startTick + (f.durTick ?? 0);
    f.endMs = Math.round(endTick * 1000 / timescale);
  });
  const first = frags[0]; if (first) initEnd = first.off;
  return { timescale, initEnd, frags };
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

// Returns {parts, startMs, endMs, offsetMs, durationMs, aligned} or null if the range is past the recording.
// `parts` go straight into new Blob([...parts], {type}). Throws when the file is not a fragmented mp4.
export async function cutMp4(src, startMs, endMs) {
  const ix = await indexFragments(src);
  if (!ix.frags.length) throw new Error('not fragmented mp4');
  const r = pickRange(ix, startMs, endMs); if (!r) return null;
  const base = ix.frags[r.from].startTick;
  const parts = [src.slice(0, ix.initEnd)];
  for (let i = r.from; i <= r.to; i++) {
    const f = ix.frags[i];
    const moof = await src.read(f.off, f.moofLen);
    const info = parseMoof(moof); const dv = view(moof);
    const next = info.start - base;
    if (info.dtOff.ver === 1) { dv.setUint32(info.dtOff.off, Math.floor(next / 2 ** 32)); dv.setUint32(info.dtOff.off + 4, next >>> 0); }
    else dv.setUint32(info.dtOff.off, next >>> 0);
    parts.push(moof, src.slice(f.off + f.moofLen, f.len - f.moofLen));
  }
  return { parts, startMs: r.startMs, endMs: r.endMs, offsetMs: Math.max(0, Math.round(startMs - r.startMs)), durationMs: r.endMs - r.startMs, aligned: r.aligned };
}
