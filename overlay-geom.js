// Pure geometry for drawing the court overlay over a video and for zoom/pan in review mode.
import { courtLines } from './court-homography.js';

export const MAX_ZOOM = 6;

// Where a video of vw x vh is drawn inside a cw x ch element ('contain' letterboxes, 'cover' crops).
export function displayedRect(cw, ch, vw, vh, fit = 'contain') {
  if (!cw || !ch || !vw || !vh) return { x: 0, y: 0, w: 0, h: 0 };
  const k = (fit === 'cover' ? Math.max : Math.min)(cw / vw, ch / vh), w = vw * k, h = vh * k;
  return { x: (cw - w) / 2, y: (ch - h) / 2, w, h };
}

// Court lines as segments in normalised video coordinates (0..1), ready for an SVG with viewBox "0 0 1 1".
export function overlaySegments(court) {
  if (!court) return [];
  return courtLines(court.kind).map(l => ({ name: l.name, boundary: l.boundary, pts: [court.toImage(l.a), court.toImage(l.b)] }));
}

// Zoom/pan transform {s, x, y}: a content point p appears at p*s + (x,y) on the stage. Keeps content covering the stage.
export function clampT(t, stage, content) {
  const s = Math.min(MAX_ZOOM, Math.max(1, t.s));
  const ax = (a, c, st) => { const size = c * s; return size <= st ? (st - size) / 2 : Math.min(0, Math.max(st - size, a)); };
  return { s, x: ax(t.x, content.w, stage.w), y: ax(t.y, content.h, stage.h) };
}
export function zoomAt(t, s2, cx, cy, stage, content) {
  const s = Math.min(MAX_ZOOM, Math.max(1, s2));
  const px = (cx - t.x) / t.s, py = (cy - t.y) / t.s;
  return clampT({ s, x: cx - px * s, y: cy - py * s }, stage, content);
}
// Two-finger gesture: p0/p1 = {d: finger distance, cx, cy: midpoint} at start and now.
export function pinchT(t, p0, p1, stage, content) {
  const s = Math.min(MAX_ZOOM, Math.max(1, t.s * (p1.d / (p0.d || 1))));
  const px = (p0.cx - t.x) / t.s, py = (p0.cy - t.y) / t.s;
  return clampT({ s, x: p1.cx - px * s, y: p1.cy - py * s }, stage, content);
}
