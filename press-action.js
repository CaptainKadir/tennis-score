// Single Play/Pause press (Apple Watch Double Tap, headset button): star the last point's clip, or repeat the score.
// Pure helpers; main.js does the timing (after the double-press window) and the storage.
import { isDone } from './video-store.js';

export const normalizePressAction = v => (v === 'repeat' ? 'repeat' : 'star');

// Last point of the match with a clip: the running recording's timeline first, else the most recent saved part.
// Returns {rec, pid, n} (n = the point's number within that recording, as the clip viewer numbers it) or null.
export function pickTarget({ timeline, metas, matchKey } = {}) {
  const pick = (entries, rec) => (entries?.length ? { rec, pid: entries[entries.length - 1].pid, n: entries.length } : null);
  if (timeline?.length) { const last = timeline[timeline.length - 1]; return pick(timeline.filter(x => x.rec === last.rec), last.rec); }
  const parts = (metas ?? []).filter(m => m.matchKey === matchKey && isDone(m) && m.entries?.length).sort((a, b) => b.createdAt - a.createdAt);
  return parts.length ? pick(parts[0].entries, parts[0].id) : null;
}
// Where a point lives now: {rec, n} (n = its number within that recording) or null when it was undone.
export function locate(timeline, metas, pid) {
  const t = (timeline ?? []).find(x => x.pid === pid);
  if (t) return { rec: t.rec, n: timeline.filter(x => x.rec === t.rec).findIndex(x => x.pid === pid) + 1 };
  const m = (metas ?? []).find(x => (x.entries ?? []).some(y => y.pid === pid));
  return m ? { rec: m.id, n: m.entries.findIndex(y => y.pid === pid) + 1 } : null;
}
export const hasPoint = (timeline, metas, pid) => !!locate(timeline, metas, pid);
export const addStar = (stars, pid) => { const s = [...(stars ?? [])]; if (!s.includes(pid)) s.push(pid); return s; };
export const routePress = (action, target) => (action === 'star' && target ? 'star' : 'repeat');
export const starredNowPlaying = (base, n) => ({ title: base.title, artist: `★ Point ${n} starred` });
