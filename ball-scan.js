// Experimental: sample frames of a saved clip window into small colour masks (cheap, cancellable, on demand).
// Seeks a hidden <video> frame by frame (no live capture, never touches the recorder) and keeps 1 byte/pixel masks.
import { colourMask } from './ball-track.js';

const MAX_FRAMES = 300;
const seek = (v, t) => new Promise((res, rej) => {
  const done = ok => { clearTimeout(to); v.removeEventListener('seeked', onS); ok ? res() : rej(new Error('seek timeout')); };
  const onS = () => done(true), to = setTimeout(() => done(false), 3000);
  v.addEventListener('seeked', onS); v.currentTime = t;
});

// from/to in seconds. Returns {masks, times, w, h}. Rejects with an AbortError when `signal` aborts.
export async function scanClip({ blob, from, to, fps = 30, longSide = 480, signal, onProgress }) {
  const v = document.createElement('video'), url = URL.createObjectURL(blob);
  v.muted = true; v.playsInline = true; v.preload = 'auto';
  const abort = () => Object.assign(new Error('aborted'), { name: 'AbortError' });
  try {
    v.src = url;
    await new Promise((res, rej) => { v.onloadedmetadata = res; v.onerror = () => rej(new Error('decode')); });
    const k = longSide / Math.max(v.videoWidth, v.videoHeight), w = Math.round(v.videoWidth * k), h = Math.round(v.videoHeight * k);
    const cv = document.createElement('canvas'); cv.width = w; cv.height = h;
    const ctx = cv.getContext('2d', { willReadFrequently: true });
    const dur = Number.isFinite(v.duration) ? v.duration : to;
    const t0 = Math.max(0, from), t1 = Math.min(to, dur), step = 1 / fps;
    const n = Math.min(MAX_FRAMES, Math.max(0, Math.floor((t1 - t0) / step) + 1));
    const masks = [], times = [];
    for (let i = 0; i < n; i++) {
      if (signal?.aborted) throw abort();
      const t = t0 + i * step;
      await seek(v, t);
      ctx.drawImage(v, 0, 0, w, h);
      masks.push(colourMask(ctx.getImageData(0, 0, w, h).data, w * h)); times.push(t);
      onProgress?.((i + 1) / n);
    }
    return { masks, times, w, h };
  } finally { v.removeAttribute('src'); v.load(); URL.revokeObjectURL(url); }
}
