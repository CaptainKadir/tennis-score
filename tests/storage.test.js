import { test } from 'node:test';
import assert from 'node:assert/strict';
import { newMatch, scorePoint } from '../app/engine.js';
import { saveMatch, loadMatch } from '../app/storage.js';

const fake = () => { const d = {}; return { getItem: k => (k in d ? d[k] : null), setItem: (k, v) => { d[k] = v; }, removeItem: k => { delete d[k]; }, d }; };

test('round trip equals the saved match', () => {
  const s = fake();
  const m = scorePoint(scorePoint(newMatch(), 0), 1);
  saveMatch(s, m);
  assert.deepEqual(loadMatch(s), m);
});
test('missing key returns null', () => assert.equal(loadMatch(fake()), null));
test('corrupt JSON returns null', () => {
  const s = fake(); s.setItem('tennis-match-v1', '{nope');
  assert.equal(loadMatch(s), null);
});
test('wrong shape returns null', () => {
  const s = fake(); s.setItem('tennis-match-v1', '{"a":1}');
  assert.equal(loadMatch(s), null);
});
