import { test } from 'node:test';
import assert from 'node:assert/strict';
import { NAME_OPTIONS, DEFAULT_NAMES, nameId, nameLabel, validNames } from '../app/names.js';
import { newMatch, defaultSettings } from '../app/engine.js';

test('six name options with unique ids and labels', () => {
  assert.deepEqual(NAME_OPTIONS.map(o => o.id), ['player-one', 'player-two', 'wilson', 'yonex', 'artengo', 'decathlon']);
  assert.equal(new Set(NAME_OPTIONS.map(o => o.label)).size, 6);
});
test('defaults are player one and two', () => assert.deepEqual(DEFAULT_NAMES, ['player-one', 'player-two']));
test('nameId and nameLabel read match settings, falling back to defaults', () => {
  const m = newMatch({ ...defaultSettings, names: ['wilson', 'yonex'] });
  assert.equal(nameId(m, 0), 'wilson');
  assert.equal(nameLabel(m, 1), 'Yonex');
  const old = { settings: { } };
  assert.equal(nameId(old, 1), 'player-two');
  assert.equal(nameLabel(old, 0), 'Player 1');
});
test('validNames rejects duplicates and unknown ids', () => {
  assert.equal(validNames('wilson', 'yonex'), true);
  assert.equal(validNames('wilson', 'wilson'), false);
  assert.equal(validNames('wilson', 'nope'), false);
});
