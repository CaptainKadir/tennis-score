// Second camera angle: pure offset maths and helpers. No DOM, no storage.
//
// SIGN CONVENTION (everything goes through farTime):
//   offsetMs = farStart - mainStart            (the far phone started this much LATER than the main one)
//   farTime  = mainTime - offsetMs             (main 10 s with offset +5 s is 5 s into the far video)
// offsetMs = baseMs (from start times or the clap) + nudgeMs (the user's fine tune, +-30 s in 0.1 s steps).
// angle: {id, label, mime, size, durationMs|null, hasAudio (true|false|null unknown), startMs|null, how, baseMs, nudgeMs, offsetMs}

export const NUDGE_MAX_MS = 30_000, NUDGE_STEP_MS = 100;
export const MIN_FOOTAGE_MS = 300;
const HOUR = 3_600_000;

export const alignOffset = (mainStartMs, farStartMs) => Math.round(farStartMs - mainStartMs);
export const farTime = (mainMs, offsetMs) => mainMs - offsetMs;

export function makeAngle({ id, label = 'Far', mime = '', size = 0, durationMs = null, hasAudio = null, startMs = null, how = null, baseMs = 0 } = {}) {
  return { id, label, mime, size, durationMs, hasAudio, startMs, how, baseMs, nudgeMs: 0, offsetMs: baseMs };
}
export const withNudge = (a, nudgeMs) => {
  const n = Math.max(-NUDGE_MAX_MS, Math.min(NUDGE_MAX_MS, Math.round(nudgeMs / NUDGE_STEP_MS) * NUDGE_STEP_MS));
  return { ...a, nudgeMs: n, offsetMs: (a.baseMs ?? 0) + n };
};
export const stepNudge = (a, deltaMs) => withNudge(a, (a.nudgeMs ?? 0) + deltaMs);
export const resetNudge = a => withNudge(a, 0);
// A new base (start-time or clap result); the nudge starts again from 0.
export const withBase = (a, baseMs, how) => ({ ...a, baseMs, how: how ?? a.how, nudgeMs: 0, offsetMs: baseMs });

// The near play window {startMs, endMs} as the far video sees it, clamped to its footage. null = nothing to show.
// durationMs null/0 = unknown: the end is not clamped.
export function angleWindow(w, offsetMs, durationMs) {
  const s0 = farTime(w.startMs, offsetMs), e0 = farTime(w.endMs, offsetMs);
  const startMs = Math.max(0, s0);
  const endMs = durationMs > 0 ? Math.min(durationMs, e0) : e0;
  if (endMs - startMs < MIN_FOOTAGE_MS) return null;
  return { startMs, endMs, clipped: startMs !== s0 || endMs !== e0 };
}

// Where did the far video start? embedded = readStartTime() result, lastModifiedMs = File.lastModified, durationMs of the far video,
// main = {startMs, endMs} of the recording it is added to. Every candidate must make the far span overlap the match to within
// 3 hours, otherwise it is a re-saved copy (Photos re-encode, copied file) and is ignored. how: embedded | mvhd | modified | null.
export function resolveStart({ embedded, lastModifiedMs, durationMs, main }) {
  const ok = s => Number.isFinite(s) && s > Date.UTC(2015, 0, 1)
    && s < main.endMs + 3 * HOUR && s + (durationMs > 0 ? durationMs : 0) > main.startMs - 3 * HOUR;
  if (embedded && ok(embedded.startMs)) return { startMs: embedded.startMs, how: embedded.source === 'mvhd' ? 'mvhd' : 'embedded' };
  if (durationMs > 0 && Number.isFinite(lastModifiedMs)) { const s = lastModifiedMs - durationMs; if (ok(s)) return { startMs: s, how: 'modified' }; }
  return { startMs: null, how: null };
}

export function cameraFileName(startMs, ext = 'mp4') {
  const d = new Date(startMs), p = (n, l = 2) => String(n).padStart(l, '0');
  return `Loxford-camera-${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}.${ext}`;
}
export const metaBytes = m => (m.size || 0) + (m.angles ?? []).reduce((s, a) => s + (a.size || 0), 0);
export const angleOf = (m, id) => (m.angles ?? []).find(a => id == null || a.id === id) ?? null;
export const fmtOffset = ms => { const s = Math.round(ms / 100) / 10; return `${s > 0 ? '+' : ''}${s.toFixed(1)} s`; };
export const HOW = {
  embedded: 'Aligned by the start time stored in the file. Phone clocks can differ by a second or two: use the slider or Sync by clap to fine tune.',
  mvhd: 'Aligned by the file creation time (whole seconds). Fine tune with the slider or Sync by clap.',
  modified: 'Start time estimated from when the file was saved, so it may be off by several seconds. Fine tune with the slider or Sync by clap.',
  clap: 'Aligned by the clap sound. Fine tune with the slider if needed.',
  none: 'Could not read when this video started, so it is not aligned (offset 0). Use the slider or Sync by clap.',
};
