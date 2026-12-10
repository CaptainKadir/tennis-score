// Pure helpers for point-by-point video clips. A recording is one continuous video; each scored point
// stores the offset (ms) at which it happened. A clip is the span between the previous point and this one.
// Entry: { rec, h, endMs, winner, label }  h = match.history.length right after the point.

export function addPoint(timeline, e) {
  const last = [...timeline].reverse().find(x => x.rec === e.rec);
  const endMs = Math.max(e.endMs, last ? last.endMs : 0); // never go backwards
  return [...timeline, { ...e, endMs }];
}

// Undo drops clips for points that no longer exist. Score edits push a history snapshot but add no entry,
// and undoing an edit only lowers the length to what the last point recorded, so those clips stay.
export function trimToHistory(timeline, historyLen) {
  return timeline.filter(e => e.h <= historyLen);
}

export function clipsFor(timeline, rec, durationMs = Infinity) {
  const mine = timeline.filter(e => e.rec === rec);
  const out = [];
  let start = 0;
  mine.forEach((e, i) => {
    const endMs = Math.min(e.endMs, durationMs);
    if (start < endMs) out.push({ n: i + 1, startMs: start, endMs, winner: e.winner, label: e.label, pid: e.pid, srv: e.srv, bp: !!e.bp, brk: !!e.brk, h: e.h });
    start = e.endMs;
  });
  return out;
}

export function clipTime(ms) {
  const s = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), r = s % 60;
  return (h ? `${h}:${String(m).padStart(2, '0')}` : String(m)) + `:${String(r).padStart(2, '0')}`;
}

// Safari records mp4 (H.264); Chrome/Firefox only do webm. '' lets the browser choose; null = no MediaRecorder.
const MIMES = ['video/mp4;codecs=avc1', 'video/mp4', 'video/webm;codecs=vp9', 'video/webm;codecs=vp8', 'video/webm'];
// With the mic on, the container must name an audio codec first (AAC in mp4, Opus in webm); the video-only list is the fallback.
const AUDIO_MIMES = ['video/mp4;codecs=avc1.42E01E,mp4a.40.2', 'video/mp4;codecs=avc1,mp4a.40.2', 'video/mp4', 'video/webm;codecs=vp9,opus', 'video/webm;codecs=vp8,opus', 'video/webm'];
export function pickMime(MR, audio = false) {
  if (!MR) return null;
  if (typeof MR.isTypeSupported !== 'function') return '';
  return (audio ? AUDIO_MIMES : MIMES).find(m => MR.isTypeSupported(m)) ?? '';
}

export function formatBytes(n) {
  if (n >= 1e9) return `${(n / 1e9).toFixed(2)} GB`;
  return `${(n / 1e6).toFixed(n >= 1e7 || n === 0 ? 0 : 1)} MB`;
}

// Score after a point, as a short line for the clip list: "Ann · 6-4 · 2-1 · 30-15".
export function scoreLabel(d, winner) {
  const parts = [d.names[winner]];
  if (d.sets.length) parts.push(d.sets.map(s => `${s[0]}-${s[1]}`).join(' '));
  if (d.banner) parts.push(d.banner);
  else parts.push(`${d.games[0]}-${d.games[1]}`, `${d.points[0]}-${d.points[1]}`);
  return parts.join(' · ');
}

// ---------- playback window, trim, filters ----------
export const LEAD_MS = 3000, TAIL_MS = 2000, MIN_MS = 500;
export const trimKey = c => c.pid;

// What actually plays: the clip plus lead/tail padding and the player's own trim, clamped to the recording.
export function playWindow(clip, durationMs, trim = {}) {
  const startMs = Math.min(Math.max(0, clip.startMs - LEAD_MS + (trim.s ?? 0)), Math.max(0, durationMs - MIN_MS));
  const endMs = Math.min(durationMs, Math.max(clip.endMs + TAIL_MS + (trim.e ?? 0), startMs + MIN_MS));
  return { startMs, endMs };
}

// filter: all | starred | bp | srv0 | srv1
export function filterClips(clips, filter, stars) {
  switch (filter) {
    case 'starred': return clips.filter(c => stars.has(c.pid));
    case 'bp': return clips.filter(c => c.bp);
    case 'srv0': return clips.filter(c => c.srv === 0);
    case 'srv1': return clips.filter(c => c.srv === 1);
    default: return clips;
  }
}
