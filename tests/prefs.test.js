import { test } from 'node:test';
import assert from 'node:assert/strict';
import { defaultPrefs, loadPrefs, savePrefs } from '../app/prefs.js';

const fake = () => { const d = {}; return { getItem: k => (k in d ? d[k] : null), setItem: (k, v) => { d[k] = v; } }; };

test('defaults: voice on, bf_emma, dark, two-press headset undo, not yet onboarded', () => assert.deepEqual(defaultPrefs, { voice: true, announcer: 'bf_emma', theme: 'dark', headsetUndo: true, onboarded: false }));
test('round trip', () => {
  const s = fake(); const p = { voice: false, announcer: 'af_nicole', theme: 'light', headsetUndo: false, onboarded: true };
  savePrefs(s, p);
  assert.deepEqual(loadPrefs(s), p);
});
test('missing or corrupt falls back to defaults, bad values are repaired', () => {
  const s = fake();
  assert.deepEqual(loadPrefs(s), defaultPrefs);
  s.setItem('tennis-prefs-v1', '{x');
  assert.deepEqual(loadPrefs(s), defaultPrefs);
  s.setItem('tennis-prefs-v1', JSON.stringify({ voice: 'yes', theme: 'pink', announcer: 'samantha', headsetUndo: 'x', onboarded: 1 }));
  assert.deepEqual(loadPrefs(s), defaultPrefs);
});
test('older saved prefs without an announcer keep their other values', () => {
  const s = fake(); s.setItem('tennis-prefs-v1', JSON.stringify({ voice: false, theme: 'light' }));
  assert.deepEqual(loadPrefs(s), { ...defaultPrefs, voice: false, theme: 'light' });
});
