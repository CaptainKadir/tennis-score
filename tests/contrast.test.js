import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const css = readFileSync(new URL('../app/style.css', import.meta.url), 'utf8');
const vars = block => Object.fromEntries([...block.matchAll(/--([a-z0-9-]+):\s*(#[0-9a-fA-F]{6})/g)].map(m => [m[1], m[2]]));
const light = vars(css.match(/:root\s*\{([^}]*)\}/)[1]);
const dark = { ...light, ...vars(css.match(/:root\[data-theme="dark"\]\s*\{([^}]*)\}/)[1]) };
const autoDark = { ...light, ...vars(css.match(/\[data-theme="auto"\]\s*\{([^}]*)\}/)[1]) };

const lum = h => {
  const [r, g, b] = [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16) / 255).map(c => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const ratio = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };

// text pairs that must reach WCAG AA (4.5:1)
const PAIRS = [
  ['text', 'bg'], ['text', 'card'], ['muted', 'card'], ['muted', 'bg'],
  ['accent-text', 'card'], ['accent-text', 'bg'], ['p1-text', 'card'], ['p2-text', 'card'], ['danger', 'card'],
  ['#ffffff', 'p1'], ['#ffffff', 'p2'], ['#ffffff', 'accent'],
];
for (const [name, theme] of [['light', light], ['dark', dark], ['auto-dark', autoDark]]) {
  test(`${name} theme: text colours meet 4.5:1`, () => {
    for (const [fg, bg] of PAIRS) {
      const f = fg.startsWith('#') ? fg : theme[fg], b = theme[bg];
      assert.ok(f && b, `${name}: missing ${fg} or ${bg}`);
      assert.ok(ratio(f, b) >= 4.5, `${name}: ${fg} ${f} on ${bg} ${b} is ${ratio(f, b).toFixed(2)}:1`);
    }
  });
}
