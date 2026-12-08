// Helpers for the edit-score dialog.
export function parseSets(text) {
  const t = text.trim();
  if (!t) return [];
  const out = [];
  for (const part of t.split(',')) {
    const m = /^\s*(\d{1,2})\s*-\s*(\d{1,2})\s*$/.exec(part);
    if (!m) return null;
    out.push([Number(m[1]), Number(m[2])]);
  }
  return out;
}

const LABELS = ['0', '15', '30', '40'];
export const POINT_LABELS = [...LABELS, 'Ad'];

export function pointsFromLabels(l0, l1) {
  const a = POINT_LABELS.indexOf(l0), b = POINT_LABELS.indexOf(l1);
  if (a < 0 || b < 0) return null;
  if (a === 4 && b !== 3) return null;
  if (b === 4 && a !== 3) return null;
  return [a, b];
}

export function pointLabels(points) {
  return points.map(p => POINT_LABELS[Math.min(p, 4)]);
}
