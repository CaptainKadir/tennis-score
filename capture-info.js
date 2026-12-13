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

// Average bitrate of the saved file in Mbps (one decimal), or null when size or duration is not known.
// Safari treats the requested bitrate as a target; this shows what the encoder really delivered.
export function avgMbps(m) {
  const size = m?.size, ms = m?.durationMs;
  if (!(size > 0) || !(ms > 0)) return null;
  return Math.round(size * 8 / ms / 1000 * 10) / 10;
}

// captureLabel plus the real bitrate and the size the player decodes (decoded = { width, height } from the <video>).
// A file that decodes smaller than the camera reported means the encoder, not the camera, lost the detail.
export function diagLabel(m, decoded) {
  const parts = [captureLabel(m)];
  const mbps = avgMbps(m); if (mbps != null) parts.push(`avg ${mbps} Mbps`);
  const dw = pos(decoded?.width), dh = pos(decoded?.height);
  if (dw && dh) {
    const w = pos(m?.width), h = pos(m?.height);
    const smaller = w && h && Math.min(dw, dh) < Math.min(w, h) * 0.9;
    parts.push(`file plays at ${dw}×${dh}${smaller ? ' (smaller than recorded)' : ''}`);
  }
  return parts.join(' · ');
}
