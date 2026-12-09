// Experimental, pure: ball track -> a fading trail for replays. Honest by design: noisy or sparse tracks draw nothing.
// No DOM, no fetch. Track points are {t (s), x, y} with x,y normalised 0..1 in video coordinates.
import { candidatesFromMasks, buildTrack } from './ball-track.js';
import { roiFor } from './suggest.js';

export const TAIL_SEC = 0.6;          // how much of the track is visible behind the ball
export const MAX_GAP_FRAMES = 3;      // more missing frames than this breaks the line
export const MAX_SPEED = 5;           // normalised picture widths/heights per second (0.17 per frame at 30 fps)
const MIN_SEG = 3, MIN_POINTS = 10, MIN_SPAN_COVERAGE = 0.6, MIN_KEPT = 0.7;

// Drop detections outside the region, and ones that jump faster than a ball can move.
export function cleanTrack(track, { roi, maxSpeed = MAX_SPEED } = {}) {
  const pts = roi ? track.filter(p => roi(p.x, p.y)) : track.slice();
  const fast = (a, b) => Math.hypot(b.x - a.x, b.y - a.y) / Math.max(1e-3, b.t - a.t) > maxSpeed;
  let start = 0; // an isolated bad first point (the next two agree with each other, not with it) must not poison the chain
  while (start + 2 < pts.length && fast(pts[start], pts[start + 1]) && !fast(pts[start + 1], pts[start + 2])) start++;
  const out = [];
  for (let i = start; i < pts.length; i++) { const p = pts[i]; if (!out.length || !fast(out[out.length - 1], p)) out.push(p); }
  return out;
}

// Split where more than MAX_GAP_FRAMES frames are missing; drop fragments too short to be a line.
export function splitSegments(track, step, maxGap = MAX_GAP_FRAMES) {
  const segs = []; let cur = [];
  for (const p of track) {
    if (cur.length && p.t - cur[cur.length - 1].t > step * (maxGap + 1) + 1e-6) { segs.push(cur); cur = []; }
    cur.push(p);
  }
  if (cur.length) segs.push(cur);
  return segs.filter(s => s.length >= MIN_SEG);
}

// raw = detections before cleaning. ok only when the track is dense and mostly survived the sanity rules.
export function summarise(track, step, { raw = track.length } = {}) {
  if (track.length < MIN_POINTS) return { ok: false, coverage: 0, kept: 0, reason: 'few' };
  const span = Math.round((track[track.length - 1].t - track[0].t) / step) + 1;
  const coverage = Math.min(1, track.length / span), kept = raw ? track.length / raw : 0;
  const ok = coverage >= MIN_SPAN_COVERAGE && kept >= MIN_KEPT;
  return { ok, coverage, kept, reason: ok ? '' : coverage < MIN_SPAN_COVERAGE ? 'sparse' : 'noisy' };
}

// Polylines to draw at video time `now`: the last TAIL_SEC of each segment, alpha 0..1 rising to the newest point.
export function trailAt(segs, now, tail = TAIL_SEC) {
  const out = [];
  for (const seg of segs) {
    const last = seg[seg.length - 1];
    if (now - last.t > tail) continue;
    const pts = seg.filter(p => p.t <= now && now - p.t <= tail);
    if (pts.length < 2) continue;
    out.push(pts.map(p => ({ x: p.x, y: p.y, a: Math.max(0.05, 1 - (now - p.t) / tail) })));
  }
  return out;
}

// Small cache form: [tMs, x, y] with x,y to 3 decimals.
export const packTrack = track => track.map(p => [Math.round(p.t * 1000), Math.round(p.x * 1000) / 1000, Math.round(p.y * 1000) / 1000]);
export const unpackTrack = packed => Array.isArray(packed) && packed.every(r => Array.isArray(r) && r.length === 3 && r.every(Number.isFinite))
  ? packed.map(([t, x, y]) => ({ t: t / 1000, x, y })) : [];

// scan {masks, times, w, h} (+ optional calibrated court) -> {ok, track, coverage, reason}. Track is empty unless ok.
export function traceFromScan(scan, court) {
  const roi = court ? roiFor(court) : undefined;
  const cands = candidatesFromMasks(scan.masks, scan.w, scan.h, { roi });
  const raw = buildTrack(cands, scan.times);
  const step = scan.times.length > 1 ? scan.times[1] - scan.times[0] : 1 / 30;
  const track = cleanTrack(raw, { roi });
  const s = summarise(track, step, { raw: raw.length });
  return { ...s, track: s.ok ? track : [], step };
}
