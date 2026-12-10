// Pure rules for video storage and sharing.
import { clipTime } from './recording-timeline.js';

import { thresholds } from './video-config.js';
import { metaBytes } from './angles.js';
export const REFUSE_BYTES = 150e6;

// level: ok | low (< 1 GB or < 10% free) | critical (< 150 MB) | unknown. The byte limits are for 4.5 Mbps and
// scale with the recording bitrate (60 fps doubles them).
export function storageStatus(est, bitrate = 4_500_000) {
  if (!est || !est.quota) return { free: null, quota: null, level: 'unknown' };
  const t = thresholds(bitrate);
  const free = Math.max(0, est.quota - (est.usage ?? 0));
  const level = free < t.refuse ? 'critical' : free < t.low || free / est.quota < 0.1 ? 'low' : 'ok';
  return { free, quota: est.quota, level };
}

// Which recordings to delete (oldest first) to free at least targetBytes. Skips the running match and unfinished recordings.
export function oldestPlan(metas, targetBytes, keepMatchKey) {
  const ids = []; let bytes = 0;
  for (const m of [...metas].sort((a, b) => a.createdAt - b.createdAt)) {
    if (bytes >= targetBytes) break;
    if (m.status === 'recording' || (keepMatchKey != null && m.matchKey === keepMatchKey)) continue;
    ids.push(m.id); bytes += metaBytes(m);
  }
  return { ids, bytes };
}

export const shareText = (c, title) => `${title}, point ${c.n}: ${c.label}. Starts at ${clipTime(c.startMs)} in the video.`;

// Share text for one point. `whole`: the file is the whole recording, so say where the point is in it.
export function clipShareText(c, title, { whole, offsetMs = 0 } = {}) {
  const head = `${title}, point ${c.n}: ${c.label}.`;
  if (whole) return `${head} Starts at ${clipTime(c.startMs)} in the video.`;
  const s = Math.round(offsetMs / 1000);
  return s >= 1 ? `${head} The point starts ${s} s in.` : head;
}
// Loxford-Sam-v-Alex-point-7.mp4 (-part-2 only when the match has several recordings)
export function clipFileName(names, n, ext, part) {
  const clean = x => String(x ?? '').replace(/[^\w ]+/g, '').trim().replace(/\s+/g, '-');
  const [a, b] = names.map(clean);
  const who = a && b ? `${a}-v-${b}` : a || b;
  return ['Loxford', who, 'point', n, part ? `part-${part}` : ''].filter(x => x !== '').join('-') + `.${ext}`;
}
