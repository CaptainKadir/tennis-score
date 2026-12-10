// Find the loudest sharp transient (a hand clap) in mono audio, and turn two of them into an offset.
// Pure signal maths on Float32Array: the app decodes ~60 s of each file with WebAudio and calls findClap on channel 0.
// Method: 5 ms RMS frames. For each frame, rise = rms - mean(rms over the previous 250 ms). The clap is the frame with the
// largest rise. It must be loud in absolute terms (rms > 0.03) and well above the typical rise (>= 6x the median frame rise
// level + noise), so steady noise, music and speech are not accepted. The time is then refined to the first sample that
// reaches 30% of the burst's peak, so it points at the onset rather than the middle of the clap.

const HOP_MS = 5, BACK_MS = 250, MIN_RMS = 0.03, MIN_RATIO = 6;

export function findClap(samples, sampleRate, { fromMs = 0, toMs = Infinity } = {}) {
  if (!samples || !samples.length || !(sampleRate > 0)) return null;
  const hop = Math.max(1, Math.round(sampleRate * HOP_MS / 1000));
  const n = Math.floor(samples.length / hop);
  if (n < 4) return null;
  const rms = new Float32Array(n);
  for (let f = 0; f < n; f++) { let s = 0; for (let i = f * hop; i < (f + 1) * hop; i++) s += samples[i] * samples[i]; rms[f] = Math.sqrt(s / hop); }
  const back = Math.max(2, Math.round(BACK_MS / HOP_MS));
  const rise = new Float32Array(n); let run = 0;           // running sum of the previous `back` frames
  for (let f = 0; f < n; f++) {
    const m = f ? run / Math.min(f, back) : rms[0];
    rise[f] = Math.max(0, rms[f] - m);
    run += rms[f]; if (f >= back) run -= rms[f - back];
  }
  const lo = Math.max(1, Math.floor(fromMs / HOP_MS)), hi = Math.min(n - 1, Math.ceil(Number.isFinite(toMs) ? toMs / HOP_MS : n));
  let best = -1, bestRise = 0;
  for (let f = lo; f <= hi; f++) if (rise[f] > bestRise) { bestRise = rise[f]; best = f; }
  if (best < 0 || rms[best] < MIN_RMS) return null;
  const typical = [...rise].sort((a, b) => a - b)[Math.floor(n * 0.9)] + 1e-4;   // 90th percentile of rises
  if (bestRise < MIN_RATIO * typical) return null;
  // refine: first sample in this frame or the one before it at 30% of the peak amplitude
  let peak = 0; const a = Math.max(0, (best - 1) * hop), b = Math.min(samples.length, (best + 2) * hop);
  for (let i = a; i < b; i++) peak = Math.max(peak, Math.abs(samples[i]));
  let at = best * hop; for (let i = a; i < b; i++) if (Math.abs(samples[i]) >= peak * 0.3) { at = i; break; }
  return { tMs: Math.round(at / sampleRate * 1000), strength: Math.round(bestRise / typical * 10) / 10 };
}

// farTime = mainTime - offset; at the clap mainTime = tMainMs and farTime = tFarMs, so offset = tMain - tFar.
export const clapOffsetMs = (tMainMs, tFarMs) => Math.round(tMainMs - tFarMs);
