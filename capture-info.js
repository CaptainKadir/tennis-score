// What a recording was actually captured at (the camera can give less than asked) and which app version made it.
// Stored with each recording so a blurry clip can be explained: low resolution, 60 fps mode, or an old app copy.
const pos = n => (Number.isFinite(n) && n > 0 ? Math.round(n) : null);

export function captureFields(info, version) {
  return { width: pos(info?.width), height: pos(info?.height), fps: pos(info?.fps), appVersion: typeof version === 'string' && version ? version : null };
}

export function captureLabel(m) {
  const w = pos(m?.width), h = pos(m?.height), fps = pos(m?.fps);
  const parts = [w && h ? `${w}×${h}` : 'Resolution not recorded'];
  if (fps) parts.push(`${fps} fps`);
  if (m?.appVersion) parts.push(m.appVersion);
  return parts.join(' · ');
}

// Short side under 1000 px is below 1080p in either orientation. Unknown size is not an alarm.
export function isLowRes(m) {
  const w = pos(m?.width), h = pos(m?.height);
  return !!(w && h && Math.min(w, h) < 1000);
}

export function captureWarning(m) {
  if (!isLowRes(m)) return '';
  const short = Math.min(pos(m.width), pos(m.height));
  return `This phone recorded ${short}p, which is below 1080p, so the video looks softer.`;
}
