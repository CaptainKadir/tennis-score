// Second angle import and clap sync (browser side: video element and WebAudio). The maths is in angles.js, clap-sync.js, mp4-time.js.
// Nothing here ever loads a whole recording into memory except a small non-mp4 file for the clap check (WHOLE_MAX).
import { blobSource, indexFragments, cutMp4 } from './mp4-cut.js';
import { readStartTime } from './mp4-time.js';
import { resolveStart, makeAngle } from './angles.js';
import { findClap } from './clap-sync.js';

export const WHOLE_MAX = 150e6;       // a file that cannot be cut by fragment is decoded whole for the clap check, up to this size
export const CLAP_WINDOW_MS = 60_000; // only the first minute of each video is searched
export const SAFETY_BYTES = 200e6;    // free space kept beyond the file when importing

export class AngleError extends Error { constructor(code, message) { super(message); this.code = code; } }
export const ERRORS = {
  unsupported: 'That is not a video this app can use. Choose an mp4, mov or webm video.',
  undecodable: 'This phone cannot play that video. Record the second angle with Camera only and send that file.',
  nospace: 'Not enough free storage for that video.',
  toolarge: 'That file is too big to check for a clap on this phone.',
  decode: 'Could not read the sound of that video.',
};
export const looksLikeVideo = f => !!f && (/^video\//.test(f.type) || /\.(mp4|m4v|mov|webm)$/i.test(f.name || ''));

// Can this phone decode it, and how long is it? duration null when the browser cannot tell (webm from Chrome reports Infinity).
export function probeVideo(blob) {
  return new Promise(res => {
    const v = document.createElement('video'), url = URL.createObjectURL(blob);
    const end = r => { clearTimeout(t); v.removeAttribute('src'); v.load(); URL.revokeObjectURL(url); res(r); };
    const t = setTimeout(() => end({ ok: false }), 10_000);
    v.muted = true; v.preload = 'metadata';
    v.onloadedmetadata = () => end({ ok: true, durationMs: Number.isFinite(v.duration) && v.duration > 0 ? Math.round(v.duration * 1000) : null, width: v.videoWidth, height: v.videoHeight });
    v.onerror = () => end({ ok: false });
    v.src = url;
  });
}

// Everything needed to describe a picked file: embedded start time, duration, audio track.
export async function inspectFile(file) {
  if (!looksLikeVideo(file)) throw new AngleError('unsupported', ERRORS.unsupported);
  const src = blobSource(file);
  let embedded = null, durationMs = null, hasAudio = null;
  try {
    embedded = await readStartTime(src);
    const ix = await indexFragments(src);
    if (ix.frags.length) durationMs = ix.frags[ix.frags.length - 1].endMs;
    if (ix.tracks.length) hasAudio = ix.hasAudio;
  } catch (_) { /* not an mp4 we can read: fall back to the element */ }
  const pr = await probeVideo(file);
  if (!pr.ok) throw new AngleError('undecodable', ERRORS.undecodable);
  return { embedded, durationMs: durationMs ?? pr.durationMs, hasAudio, portrait: pr.height > pr.width };
}

// Build the angle description for `file` added to recording `main` ({startedAt|createdAt, durationMs}).
export function describeAngle(file, info, main, id) {
  const mainStart = main.startedAt ?? main.createdAt;
  const r = resolveStart({ embedded: info.embedded, lastModifiedMs: file.lastModified, durationMs: info.durationMs, main: { startMs: mainStart, endMs: mainStart + (main.durationMs || 0) } });
  const baseMs = r.startMs == null ? 0 : Math.round(r.startMs - mainStart);
  return makeAngle({ id, label: 'Far', mime: file.type || (/\.webm$/i.test(file.name) ? 'video/webm' : 'video/mp4'), size: file.size, durationMs: info.durationMs, hasAudio: info.hasAudio, startMs: r.startMs, how: r.how, baseMs });
}

export async function checkSpace(size, nav = navigator) {
  try { const e = await nav.storage?.estimate?.(); if (e && e.quota && e.quota - (e.usage ?? 0) < size + SAFETY_BYTES) throw new AngleError('nospace', ERRORS.nospace); }
  catch (e) { if (e instanceof AngleError) throw e; }
}

// First ~minute of the audio of `blob`, decoded: {samples (mono), sampleRate, startMs}. Throws AngleError.
export async function decodeStart(blob, { maxMs = CLAP_WINDOW_MS, AudioCtx = globalThis.AudioContext ?? globalThis.webkitAudioContext } = {}) {
  let part, startMs = 0;
  try { const cut = await cutMp4(blobSource(blob), 0, maxMs); if (cut) { part = new Blob(cut.parts, { type: 'video/mp4' }); startMs = cut.startMs; } } catch (_) { /* not fragmented */ }
  if (!part) { if (blob.size > WHOLE_MAX) throw new AngleError('toolarge', ERRORS.toolarge); part = blob; }
  if (!AudioCtx) throw new AngleError('decode', ERRORS.decode);
  const ab = await part.arrayBuffer(), ctx = new AudioCtx();
  try {
    const buf = await ctx.decodeAudioData(ab);
    const n = Math.min(buf.length, Math.round(buf.sampleRate * (maxMs / 1000 + 5)));
    return { samples: buf.getChannelData(0).subarray(0, n), sampleRate: buf.sampleRate, startMs };
  } catch (_) { throw new AngleError('decode', ERRORS.decode); }
  finally { try { ctx.close?.(); } catch (_) { /* already closed */ } }
}

// Clap time in ms from the start of the video: {tMs, strength} | null (no clear clap) ; throws AngleError when the sound cannot be read.
export async function clapIn(blob, opts = {}, { aroundMs, radiusMs } = {}) {
  const { samples, sampleRate, startMs } = await decodeStart(blob, opts);
  const r = findClap(samples, sampleRate, aroundMs != null ? { fromMs: aroundMs - radiusMs - startMs, toMs: aroundMs + radiusMs - startMs } : {});
  return r ? { tMs: r.tMs + startMs, strength: r.strength } : null;
}
