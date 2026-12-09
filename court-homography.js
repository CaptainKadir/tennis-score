// Pure court geometry: 4-point homography between the video frame and the court plane (metres).
// Court coordinates: x across (0 = left sideline of the calibrated rectangle), y along (0 = near baseline, 23.77 = far baseline).
// Calibration corners are clicked in this order: near-left, near-right, far-right, far-left.
export const COURT = { length: 23.77, doublesW: 10.97, singlesW: 8.23, alley: 1.37, serviceFromNet: 6.4 };

export const courtRect = kind => ({ w: kind === 'singles' ? COURT.singlesW : COURT.doublesW, l: COURT.length });

// Solve for H (row-major, h22 = 1) with H*[x,y,1] ~ [u,v,1] for 4 point pairs (DLT, 8x8 Gaussian elimination).
export function solveHomography(src, dst) {
  const A = [], b = [];
  for (let i = 0; i < 4; i++) {
    const [x, y] = src[i], [u, v] = dst[i];
    A.push([x, y, 1, 0, 0, 0, -u * x, -u * y]); b.push(u);
    A.push([0, 0, 0, x, y, 1, -v * x, -v * y]); b.push(v);
  }
  const h = gauss(A, b); if (!h) return null;
  return [...h, 1];
}
function gauss(A, b) {
  const n = b.length, M = A.map((r, i) => [...r, b[i]]);
  for (let c = 0; c < n; c++) {
    let p = c; for (let r = c + 1; r < n; r++) if (Math.abs(M[r][c]) > Math.abs(M[p][c])) p = r;
    if (Math.abs(M[p][c]) < 1e-10) return null;
    [M[c], M[p]] = [M[p], M[c]];
    for (let r = 0; r < n; r++) if (r !== c) { const f = M[r][c] / M[c][c]; for (let k = c; k <= n; k++) M[r][k] -= f * M[c][k]; }
  }
  return M.map((r, i) => r[n] / r[i]);
}
export function applyH(H, [x, y]) {
  const w = H[6] * x + H[7] * y + H[8];
  return [(H[0] * x + H[1] * y + H[2]) / w, (H[3] * x + H[4] * y + H[5]) / w];
}
export function invertH(H) {
  const [a, b, c, d, e, f, g, h, i] = H;
  const A = e * i - f * h, B = -(d * i - f * g), C = d * h - e * g;
  const det = a * A + b * B + c * C; if (Math.abs(det) < 1e-14) return null;
  const inv = [A, -(b * i - c * h), b * f - c * e, B, a * i - c * g, -(a * f - c * d), C, -(a * h - b * g), a * e - b * d].map(v => v / det);
  return inv.map(v => v / inv[8]);
}
const cross = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
// 4 corners that form a convex quad in a consistent order (any winding).
export function quadValid(q) {
  if (!Array.isArray(q) || q.length !== 4 || q.some(p => !Array.isArray(p) || p.length !== 2 || !p.every(Number.isFinite))) return false;
  const s = [0, 1, 2, 3].map(i => cross(q[i], q[(i + 1) % 4], q[(i + 2) % 4]));
  return s.every(v => v > 1e-12) || s.every(v => v < -1e-12);
}

// corners: 4 image points (any consistent unit). Returns {H, Hinv, toCourt, toImage, kind} or null when the corners are unusable.
export function makeCourt(corners, kind = 'doubles') {
  if (!quadValid(corners)) return null;
  const { w, l } = courtRect(kind);
  const H = solveHomography([[0, 0], [w, 0], [w, l], [0, l]], corners); if (!H) return null;
  const Hinv = invertH(H); if (!Hinv) return null;
  return { H, Hinv, kind, toImage: p => applyH(H, p), toCourt: p => applyH(Hinv, p) };
}

// Court lines in court metres. boundary = the outer lines of the calibrated kind (what In/Out is judged against).
export function courtLines(kind = 'doubles') {
  const { w, l } = courtRect(kind), net = l / 2, s = COURT.serviceFromNet;
  const L = (name, a, b, boundary = false) => ({ name, a, b, boundary });
  const doubles = kind !== 'singles', al = doubles ? COURT.alley : 0;
  const lines = [
    L('near baseline', [0, 0], [w, 0], true), L('far baseline', [0, l], [w, l], true),
    L(doubles ? 'left doubles sideline' : 'left sideline', [0, 0], [0, l], true), L(doubles ? 'right doubles sideline' : 'right sideline', [w, 0], [w, l], true),
    L('near service line', [al, net - s], [w - al, net - s]), L('far service line', [al, net + s], [w - al, net + s]),
    L('centre line', [w / 2, net - s], [w / 2, net + s]), L('net', [0, net], [w, net]),
  ];
  if (doubles) lines.splice(4, 0, L('left singles sideline', [al, 0], [al, l]), L('right singles sideline', [w - al, 0], [w - al, l]));
  return lines;
}
export function distToSegment(p, a, b) {
  const dx = b[0] - a[0], dy = b[1] - a[1], len2 = dx * dx + dy * dy;
  const t = len2 ? Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / len2)) : 0;
  return Math.hypot(p[0] - (a[0] + t * dx), p[1] - (a[1] + t * dy));
}
