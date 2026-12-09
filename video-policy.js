// Pure rules for video storage and sharing.
import { clipTime } from './recording-timeline.js';

const GB = 1e9;
export const REFUSE_BYTES = 150e6;

// level: ok | low (< 1 GB or < 10% free) | critical (< 150 MB) | unknown
export function storageStatus(est) {
  if (!est || !est.quota) return { free: null, quota: null, level: 'unknown' };
  const free = Math.max(0, est.quota - (est.usage ?? 0));
  const level = free < REFUSE_BYTES ? 'critical' : free < GB || free / est.quota < 0.1 ? 'low' : 'ok';
  return { free, quota: est.quota, level };
}

// Which recordings to delete (oldest first) to free at least targetBytes. Skips the running match and unfinished recordings.
export function oldestPlan(metas, targetBytes, keepMatchKey) {
  const ids = []; let bytes = 0;
  for (const m of [...metas].sort((a, b) => a.createdAt - b.createdAt)) {
    if (bytes >= targetBytes) break;
    if (m.status === 'recording' || (keepMatchKey != null && m.matchKey === keepMatchKey)) continue;
    ids.push(m.id); bytes += m.size;
  }
  return { ids, bytes };
}

export const shareText = (c, title) => `${title}, point ${c.n}: ${c.label}. Starts at ${clipTime(c.startMs)} in the video.`;
