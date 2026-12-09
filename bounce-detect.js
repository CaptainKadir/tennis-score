// Experimental, pure: ball track -> bounce frame -> court position -> In / Out / Too close to call.
// Only a SUGGESTION. Accuracy on phone footage is unverified. Image y grows downward, so a bounce is a local MAX of y.
import { distToSegment, courtLines, courtRect } from './court-homography.js';

const MIN_SPEED = 0.2;     // frame-heights per second, both before and after the turn
const FULL_SPEED = 0.8;    // speed at which the turn counts as fully convincing

// track: [{t (s), x, y}] in normalised image coordinates, ascending t. Returns {index, t, x, y, confidence} or null.
export function findBounce(track) {
  if (!Array.isArray(track) || track.length < 5) return null;
  let best = null;
  for (let i = 2; i < track.length - 2; i++) {
    const p = track[i];
    if (!(p.y >= track[i - 1].y && p.y >= track[i + 1].y)) continue;
    const a = track[i - 2], b = track[i + 2];
    const down = (p.y - a.y) / (p.t - a.t), up = (p.y - b.y) / (b.t - p.t);
    const strength = Math.min(down, up);
    if (!(strength > MIN_SPEED)) continue;
    if (!best || strength > best.strength) best = { i, strength };
  }
  if (!best) return null;
  const { i } = best, P = track;
  // Intersect the line through the two samples before the turn with the line through the two after it.
  const line = (u, v) => { const m = (v.y - u.y) / (v.t - u.t); return { m, c: u.y - m * u.t }; };
  const l1 = line(P[i - 2], P[i - 1]), l2 = line(P[i + 1], P[i + 2]);
  let t = P[i].t, y = P[i].y;
  if (Math.abs(l1.m - l2.m) > 1e-9) {
    const ti = (l2.c - l1.c) / (l1.m - l2.m);
    if (ti >= P[i - 1].t && ti <= P[i + 1].t) { t = ti; y = l1.m * ti + l1.c; }
  }
  const x = lerpX(P, i, t);
  const dts = [P[i - 1].t - P[i - 2].t, P[i].t - P[i - 1].t, P[i + 1].t - P[i].t, P[i + 2].t - P[i + 1].t];
  const step = Math.min(...dts), gaps = dts.filter(d => d > step * 1.6).length;
  const confidence = Math.max(0, Math.min(1, best.strength / FULL_SPEED)) * (gaps ? 0.5 : 1);
  return { index: i, t, x, y, confidence };
}
function lerpX(P, i, t) {
  const [a, b] = t < P[i].t ? [P[i - 1], P[i]] : [P[i], P[i + 1]];
  return a.x + (b.x - a.x) * ((t - a.t) / (b.t - a.t || 1));
}

// Verdict for a bounce point (normalised image coords) against the calibrated court.
// Judged against the OUTER lines of the calibrated kind; any line (service lines, centre) within the band is "close".
// Band = tolCm widened for low confidence and for coarse pixels (3 px of the frame at that spot).
export function judge(court, pt, { tolCm = 15, confidence = 1, minConfidence = 0.4, frame } = {}) {
  if (!court || !pt) return null;
  const [cx, cy] = court.toCourt(pt), { w, l } = courtRect(court.kind);
  const inside = cx >= 0 && cx <= w && cy >= 0 && cy <= l;
  let bd = Infinity, nearest = null;
  for (const ln of courtLines(court.kind)) {
    if (ln.name === 'net') continue;
    const d = distToSegment([cx, cy], ln.a, ln.b) * 100;
    if (ln.boundary && d < bd) bd = d;
    if (!nearest || d < nearest.distCm) nearest = { name: ln.name, distCm: d };
  }
  let band = tolCm * (1 + 2 * (1 - Math.max(0, Math.min(1, confidence))));
  if (frame) {
    const e = court.toCourt([pt[0] + 3 / frame.w, pt[1] + 3 / frame.h]);
    band = Math.max(band, Math.hypot(e[0] - cx, e[1] - cy) * 100);
  }
  const base = { court: [cx, cy], distCm: inside ? bd : -bd, nearest, confidence, bandCm: band };
  if (confidence < minConfidence) return { ...base, verdict: 'close', reason: 'low confidence' };
  if (nearest.distCm < band) return { ...base, verdict: 'close', reason: `within ${Math.round(band)} cm of the ${nearest.name}` };
  return { ...base, verdict: inside ? 'in' : 'out', reason: '' };
}
