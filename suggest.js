// Experimental, pure: sampled frame masks -> ball track -> bounce -> In/Out/Too close to call. A suggestion only.
import { candidatesFromMasks, buildTrack } from './ball-track.js';
import { findBounce, judge } from './bounce-detect.js';
import { courtRect } from './court-homography.js';

// Region where the ball can plausibly be: the court's image bounding box with room above (flight) and a margin.
export function roiFor(court) {
  const { w, l } = courtRect(court.kind);
  const pts = [[0, 0], [w, 0], [w, l], [0, l]].map(p => court.toImage(p));
  const xs = pts.map(p => p[0]), ys = pts.map(p => p[1]);
  const x0 = Math.min(...xs) - 0.08, x1 = Math.max(...xs) + 0.08, y0 = Math.min(...ys) - 0.15, y1 = Math.max(...ys) + 0.06;
  return (x, y) => x >= x0 && x <= x1 && y >= y0 && y <= y1;
}

// A track broken by a gap longer than maxGap seconds is a different flight (ball out of view or a lost detection).
export function splitTrack(track, maxGap) {
  const segs = []; let cur = [];
  for (const p of track) { if (cur.length && p.t - cur[cur.length - 1].t > maxGap) { segs.push(cur); cur = []; } cur.push(p); }
  if (cur.length) segs.push(cur);
  return segs;
}

// scan: {masks, times, w, h}. Returns {status: 'ok'|'no-court'|'no-ball'|'no-bounce', track, bounce, verdict, others}.
// Several flights/bounces can be in the window: the most convincing one is judged and `others` counts the rest.
export function suggestCall(scan, court, opts = {}) {
  if (!court) return { status: 'no-court' };
  const cands = candidatesFromMasks(scan.masks, scan.w, scan.h, { roi: roiFor(court), ...opts });
  const track = buildTrack(cands, scan.times);
  if (track.length < 5) return { status: 'no-ball', track };
  const step = scan.times.length > 1 ? scan.times[1] - scan.times[0] : 1 / 30;
  const found = [];
  for (const seg of splitTrack(track, step * 4)) {
    if (seg.length < 5) continue;
    const bounce = findBounce(seg); if (!bounce) continue;
    // Coverage = frames with a detection across the segment's own span: missed detections near the bounce make it less reliable.
    const expected = Math.round((seg[seg.length - 1].t - seg[0].t) / step) + 1;
    const coverage = Math.min(1, seg.length / expected * 1.1);
    const verdict = judge(court, [bounce.x, bounce.y], { confidence: bounce.confidence * coverage, frame: { w: scan.w, h: scan.h } });
    found.push({ bounce, verdict });
  }
  if (!found.length) return { status: 'no-bounce', track };
  found.sort((a, b) => b.verdict.confidence - a.verdict.confidence);
  return { status: 'ok', track, bounce: found[0].bounce, verdict: found[0].verdict, others: found.length - 1 };
}
