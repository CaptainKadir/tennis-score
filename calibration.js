// Court calibration data: 4 corners in normalised video coordinates (0..1), clicked near-left, near-right, far-right, far-left.
// Stored per recording (meta.calib) and as a remembered default in prefs (prefs.calib) for the next recording.
import { quadValid } from './court-homography.js';

export function normalizeCalib(c) {
  if (!c || typeof c !== 'object' || !quadValid(c.corners) || !c.corners.every(p => p.every(v => v >= 0 && v <= 1))) return null;
  const out = { kind: c.kind === 'singles' ? 'singles' : 'doubles', corners: c.corners.map(p => [p[0], p[1]]) };
  if (['portrait', 'landscape'].includes(c.orientation)) out.orientation = c.orientation;
  if (['wide', 'ultra'].includes(c.lens)) out.lens = c.lens;
  return out;
}
export const makeCalib = (kind, corners, video) => ({ kind, corners, orientation: video.orientation, lens: video.lens });
// The camera must be in the same place: a remembered calibration only carries over for the same orientation and lens.
export function calibFor(remembered, video) {
  const c = normalizeCalib(remembered);
  return c && c.orientation === video.orientation && c.lens === video.lens ? c : null;
}
