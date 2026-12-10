// Embed and read the wall-clock start time of a recording inside an MP4, so a second phone's file keeps it across AirDrop.
// Two places, both in `moov` (the init header, a few KB, never the whole file):
//   1. a private `udta > lxst` box: version/flags (4 bytes) + start time in ms since the Unix epoch (u64). Millisecond exact.
//   2. mvhd creation/modification time (seconds since 1904, the standard field). Second precision, readable by other tools.
// Growing moov is safe only for a fragmented file whose offsets are relative to each moof (no tfhd base-data-offset,
// no sidx, no mfra): then nothing points at absolute file positions. Otherwise only mvhd is patched in place (same size).
// Everything is read through {size, read(off,len), slice(off,len)} sources (see mp4-cut.js): never the whole file.
import { blobSource } from './mp4-cut.js';

export const QT_EPOCH_S = 2082844800;   // seconds from 1904-01-01 to 1970-01-01
const dec = new TextDecoder(), enc = new TextEncoder();
const view = b => new DataView(b.buffer, b.byteOffset, b.byteLength);
const t4 = (b, o) => dec.decode(b.subarray(o, o + 4));

function children(b, from = 0, to = b.length) {
  const out = [], dv = view(b);
  for (let p = from; p + 8 <= to;) {
    let size = dv.getUint32(p), hdr = 8;
    if (size === 1 && p + 16 <= to) { size = dv.getUint32(p + 8) * 2 ** 32 + dv.getUint32(p + 12); hdr = 16; }
    if (size === 0) size = to - p;
    if (size < hdr || p + size > to) break;
    out.push({ type: t4(b, p + 4), start: p, end: p + size, body: p + hdr });
    p += size;
  }
  return out;
}

// Top-level scan: moov position and whether growing it is safe.
async function locate(src) {
  let moov = null, sawSidx = false, moofFlag = null;
  for (let off = 0; off + 8 <= src.size;) {
    const h = await src.read(off, 16), dv = view(h);
    let size = dv.getUint32(0), hdr = 8; const t = t4(h, 4);
    if (size === 1 && h.length >= 16) { size = dv.getUint32(8) * 2 ** 32 + dv.getUint32(12); hdr = 16; }
    if (size === 0) size = src.size - off;
    if (size < hdr || off + size > src.size) break;
    if (t === 'moov') moov = { off, size };
    else if (t === 'sidx') sawSidx = true;
    else if (t === 'moof') {
      const m = await src.read(off, size);
      const traf = children(m, 8).find(c => c.type === 'traf');
      const tfhd = traf && children(m, traf.body, traf.end).find(c => c.type === 'tfhd');
      moofFlag = { baseDataOffset: !!(tfhd && (view(m).getUint32(tfhd.body) & 0x1)) };
      break;
    }
    off += size;
  }
  let hasMfra = false;
  if (src.size >= 16) { const tail = await src.read(src.size - 16, 16); hasMfra = t4(tail, 4) === 'mfro'; }
  return { moov, grow: !!moov && !!moofFlag && !moofFlag.baseDataOffset && !sawSidx && !hasMfra };
}

function mvhdOf(moov) { return children(moov, 8).find(c => c.type === 'mvhd'); }

function patchMoov(moov, startMs, grow) {
  const out = moov.slice(), dv = view(out);
  const hasMvex = children(out, 8).some(c => c.type === 'mvex');
  const m = mvhdOf(out);
  if (m) {
    const secs = Math.floor(startMs / 1000) + QT_EPOCH_S;
    if (dv.getUint8(m.body) === 1) { for (const o of [m.body + 4, m.body + 12]) { dv.setUint32(o, Math.floor(secs / 2 ** 32)); dv.setUint32(o + 4, secs >>> 0); } }
    else { dv.setUint32(m.body + 4, secs >>> 0); dv.setUint32(m.body + 8, secs >>> 0); }
  }
  if (!(grow && hasMvex)) return out;
  const lxst = new Uint8Array(20), ld = view(lxst);
  ld.setUint32(0, 20); lxst.set(enc.encode('lxst'), 4); ld.setUint32(12, Math.floor(startMs / 2 ** 32)); ld.setUint32(16, startMs >>> 0);
  const udta = new Uint8Array(28), ud = view(udta);
  ud.setUint32(0, 28); udta.set(enc.encode('udta'), 4); udta.set(lxst, 8);
  const grown = new Uint8Array(out.length + udta.length);
  grown.set(out); grown.set(udta, out.length); view(grown).setUint32(0, grown.length);
  return grown;
}

// Returns a Blob with the start time written in. Anything that is not an mp4 with a moov is returned as is.
export async function stampStart(blob, startMs) {
  try {
    const src = blobSource(blob), { moov, grow } = await locate(src);
    if (!moov || !Number.isFinite(startMs)) return blob;
    const patched = patchMoov(await src.read(moov.off, moov.size), startMs, grow);
    return new Blob([blob.slice(0, moov.off), patched, blob.slice(moov.off + moov.size)], { type: blob.type });
  } catch (_) { return blob; }
}

// {startMs, source:'udta'|'mvhd'} or null.
export async function readStartTime(src) {
  try {
    const { moov } = await locate(src);
    if (!moov) return null;
    const b = await src.read(moov.off, moov.size), dv = view(b), kids = children(b, 8);
    for (const u of kids.filter(k => k.type === 'udta')) {
      const l = children(b, u.body, u.end).find(c => c.type === 'lxst');
      if (l && l.end - l.body >= 12) { const ms = dv.getUint32(l.body + 4) * 2 ** 32 + dv.getUint32(l.body + 8); if (ms > 0) return { startMs: ms, source: 'udta' }; }
    }
    const m = kids.find(k => k.type === 'mvhd');
    if (m) {
      const v1 = dv.getUint8(m.body) === 1;
      const secs = v1 ? dv.getUint32(m.body + 4) * 2 ** 32 + dv.getUint32(m.body + 8) : dv.getUint32(m.body + 4);
      if (secs > QT_EPOCH_S) return { startMs: (secs - QT_EPOCH_S) * 1000, source: 'mvhd' };
    }
    return null;
  } catch (_) { return null; }
}
