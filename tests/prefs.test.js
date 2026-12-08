import { test } from 'node:test';
import assert from 'node:assert/strict';
import { defaultPrefs, loadPrefs, savePrefs } from '../app/prefs.js';

const fake = () => { const d = {}; return { getItem: k => (k in d ? d[k] : null), setItem: (k, v) => { d[k] = v; } }; };

test('defaults: voice on, theme dark', () => assert.deepEqual(defaultPrefs, { voice: true, theme: 'dark' }));
test('round trip', () => {
  const s = fake(); savePrefs(s, { voice: false, theme: 'dark' });
  assert.deepEqual(loadPrefs(s), { voice: false, theme: 'dark' });
});
test('missing or corrupt falls back to defaults, bad values are repaired', () => {
  const s = fake();
  assert.deepEqual(loadPrefs(s), defaultPrefs);
  s.setItem('tennis-prefs-v1', '{x');
  assert.deepEqual(loadPrefs(s), defaultPrefs);
  s.setItem('tennis-prefs-v1', JSON.stringify({ voice: 'yes', theme: 'pink' }));
  assert.deepEqual(loadPrefs(s), defaultPrefs);
});
