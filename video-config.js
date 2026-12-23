// Pure rules for the Video settings: what to ask the camera for, how fast it records, what we actually got.
export const DEFAULT_VIDEO = { orientation: 'portrait', lens: 'wide', fps: 30 };

export function normalizeVideo(v) {
  const o = v && typeof v === 'object' ? v : {};
  return {
    orientation: ['portrait', 'landscape'].includes(o.orientation) ? o.orientation : DEFAULT_VIDEO.orientation,
    lens: ['wide', 'ultra'].includes(o.lens) ? o.lens : DEFAULT_VIDEO.lens,
    fps: o.fps === 60 ? 60 : 30,
  };
}

// Audio is AAC at 128 kbps (about 58 MB/hour on top of the video).
export const AUDIO_BITRATE = 128_000;

// 10 Mbps at 30 fps (≈4.5 GB/hour), 16 Mbps at 60 fps (≈7 GB/hour). Lower rates pixelated on moving play.
// Safari treats this as a target; the clip viewer shows what it really delivered.
export const bitrateFor = fps => (fps === 60 ? 16_000_000 : 10_000_000);
export const gbPerHour = bps => bps * 3600 / 8 / 1e9;
export const fpsHint = fps => (fps === 60 ? '60 fps uses about 7 GB/hour' : '');

// Free-space limits scale with bitrate so a 60 fps match gets the same number of minutes of headroom.
export function thresholds(bps = 4_500_000) {
  const k = bps / 4_500_000;
  return { refuse: 150e6 * k, stop: 60e6 * k, low: 1e9 * k };
}

// Microphone constraints for ball hits: voice processing (echo cancellation, noise suppression, auto gain) would
// flatten or gate short sharp sounds, so all three are off. `supported` is getSupportedConstraints(); when it is
// given only the names it lists are sent (an unknown constraint is ignored by most browsers but can throw in others).
export function audioConstraints(supported) {
  const names = ['echoCancellation', 'noiseSuppression', 'autoGainControl'];
  if (!supported || typeof supported !== 'object') return Object.fromEntries(names.map(n => [n, false]));
  const ok = names.filter(n => supported[n]);
  return ok.length ? Object.fromEntries(ok.map(n => [n, false])) : true;
}

export function buildConstraints(cfg, deviceId, supported) {
  const portrait = cfg.orientation === 'portrait';
  const video = { width: { ideal: portrait ? 1080 : 1920 }, height: { ideal: portrait ? 1920 : 1080 }, frameRate: { ideal: cfg.fps } };
  if (deviceId) video.deviceId = { exact: deviceId }; else video.facingMode = { ideal: 'environment' };
  return { video, audio: audioConstraints(supported) };
}

// enumerateDevices() entry for the back ultra wide camera. Labels are empty until camera permission is granted.
export function pickUltraWide(devices) {
  return (devices ?? []).find(d => d.kind === 'videoinput' && /ultra.?wide/i.test(d.label || '') && !/front/i.test(d.label)) ?? null;
}

// What track.getSettings() says we got versus what was asked.
export function assess(cfg, s = {}) {
  const warnings = [];
  const w = s.width, h = s.height;
  const fps = s.frameRate ? Math.round(s.frameRate) : cfg.fps;
  const portrait = cfg.orientation === 'portrait';
  if (w && h) {
    const isPortrait = h > w;
    if (isPortrait !== portrait) warnings.push(`Got ${isPortrait ? 'portrait' : 'landscape'} video, not ${cfg.orientation}`);
    if (Math.min(w, h) < 1000) warnings.push(`Got ${w}×${h}, lower than 1080p`);
  }
  if (s.frameRate && fps < cfg.fps - 2) warnings.push(`Got ${fps} fps, not ${cfg.fps}`);
  return { text: w && h ? `${w}×${h} at ${fps} fps` : 'Unknown resolution', warnings, width: w ?? null, height: h ?? null, fps };
}
