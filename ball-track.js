// Experimental, pure: find a tennis ball in downscaled RGBA frames and string detections into a track.
// Colour + "not static" blob detection. Phone footage accuracy is unverified: small ball, motion blur, similar-coloured objects.

// Tennis-ball yellow-green in HSV: hue ~ 50..95°, clearly saturated and bright.
export function isBallColour(r, g, b) {
  const max = Math.max(r, g, b), min = Math.min(r, g, b), d = max - min;
  if (max < 110 || d / max < 0.4) return false;
  let h;
  if (max === g) h = 60 * (2 + (b - r) / d); else if (max === r) h = 60 * (((g - b) / d + 6) % 6); else h = 60 * (4 + (r - g) / d);
  return h >= 50 && h <= 95;
}

// 1 byte per pixel: 1 where the pixel is ball-coloured. Keeping masks instead of RGBA frames is 4x less memory.
export function colourMask(data, size) {
  const m = new Uint8Array(size);
  for (let i = 0; i < size; i++) m[i] = isBallColour(data[i * 4], data[i * 4 + 1], data[i * 4 + 2]) ? 1 : 0;
  return m;
}
// masks: one colourMask per frame, all w x h. Returns, per frame, [{x, y, n}] (x,y normalised, n = blob pixels).
// A pixel that is ball-coloured in over half of the frames is background (a yellow sign, a ball on the ground) and is ignored.
export function candidatesFromMasks(masks, w, h, { minPx = 2, maxPx = 150, roi } = {}) {
  if (!masks.length) return [];
  const N = masks.length, size = w * h;
  const counts = new Uint16Array(size); for (const m of masks) for (let i = 0; i < size; i++) counts[i] += m[i];
  const staticAbove = N >= 4 ? N / 2 : Infinity;
  return masks.map(m => {
    const seen = new Uint8Array(size), out = [];
    for (let s = 0; s < size; s++) {
      if (!m[s] || seen[s] || counts[s] > staticAbove) continue;
      const stack = [s]; seen[s] = 1; let n = 0, sx = 0, sy = 0;
      while (stack.length) {
        const p = stack.pop(), x = p % w, y = (p / w) | 0; n++; sx += x; sy += y;
        for (const q of [x > 0 ? p - 1 : -1, x < w - 1 ? p + 1 : -1, y > 0 ? p - w : -1, y < h - 1 ? p + w : -1]) if (q >= 0 && m[q] && !seen[q] && counts[q] <= staticAbove) { seen[q] = 1; stack.push(q); }
      }
      if (n < minPx || n > maxPx) continue;
      const cand = { x: (sx / n + 0.5) / w, y: (sy / n + 0.5) / h, n };
      if (!roi || roi(cand.x, cand.y)) out.push(cand);
    }
    return out;
  });
}
// frames: [{t, w, h, data: RGBA}] all the same size.
export function findCandidates(frames, opts) {
  if (!frames.length) return [];
  const { w, h } = frames[0];
  return candidatesFromMasks(frames.map(f => colourMask(f.data, w * h)), w, h, opts);
}

// Viterbi over frames: each frame picks one candidate or "missing". Cost = jump distance (capped) + a penalty for missing.
export function buildTrack(cands, times, { maxJump = 0.2, missCost = 0.08 } = {}) {
  const n = cands.length; if (!n) return [];
  const opts = cands.map(l => [...l, null]);               // null = missing
  const cost = [], back = [];
  for (let k = 0; k < n; k++) {
    cost.push([]); back.push([]);
    opts[k].forEach((c, j) => {
      const own = c ? 0 : missCost;
      if (k === 0) { cost[k][j] = own; back[k][j] = -1; return; }
      let best = Infinity, arg = -1;
      opts[k - 1].forEach((p, i) => {
        let step;
        if (!c || !p) step = 0;
        else { const d = Math.hypot(c.x - p.x, c.y - p.y); if (d > maxJump) return; step = d; }
        const v = cost[k - 1][i] + step; if (v < best) { best = v; arg = i; }
      });
      cost[k][j] = best + own; back[k][j] = arg;
    });
  }
  let j = 0, best = Infinity; cost[n - 1].forEach((v, i) => { if (v < best) { best = v; j = i; } });
  const out = [];
  for (let k = n - 1; k >= 0 && j >= 0; k--) { const c = opts[k][j]; if (c) out.push({ t: times[k], x: c.x, y: c.y }); j = back[k][j]; }
  return out.reverse();
}

// frames -> track (empty when fewer than 5 consistent detections).
export function trackBall(frames, opts) {
  const tr = buildTrack(findCandidates(frames, opts), frames.map(f => f.t), opts);
  return tr.length >= 5 ? tr : [];
}
