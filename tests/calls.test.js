import { test } from 'node:test';
import assert from 'node:assert/strict';
import { newMatch, scorePoint, undoPoint, defaultSettings } from '../app/engine.js';
import { callFor, undoCallFor, CLIP_TEXT } from '../app/calls.js';

const play = (m, sides) => sides.reduce((acc, s) => scorePoint(acc, s), m);
const game = (m, side) => play(m, [side, side, side, side]);
const games = (m, sides) => sides.reduce((acc, s) => game(acc, s), m);
const toTiebreak = () => games(newMatch(), Array.from({ length: 12 }, (_, i) => i % 2));

test('server 15-love', () => {
  assert.deepEqual(callFor(scorePoint(newMatch(), 0)), ['fifteen', 'love']);
});
test('server love-30', () => {
  assert.deepEqual(callFor(play(newMatch(), [1, 1])), ['love', 'thirty']);
});
test('deuce', () => {
  assert.deepEqual(callFor(play(newMatch(), [0, 1, 0, 1, 0, 1])), ['deuce']);
});
test('advantage player one', () => {
  assert.deepEqual(callFor(play(newMatch(), [0, 1, 0, 1, 0, 1, 0])), ['advantage', 'player-one']);
});
test('tiebreak 5-3 server first', () => {
  const m = play(toTiebreak(), [0, 0, 0, 0, 0, 1, 1, 1]);
  assert.deepEqual(callFor(m), ['n5', 'n3']);
});
test('tiebreak 6th point adds change ends', () => {
  const m = play(toTiebreak(), [0, 1, 0, 1, 0, 1]);
  assert.deepEqual(callFor(m), ['n3', 'n3', 'change-ends']);
});
test('game won, winner games first', () => {
  const m = games(newMatch(), [0, 1, 0, 0]); // 3-1, total 4 so no change of ends
  assert.deepEqual(callFor(m), ['game', 'player-one', 'games', 'n3', 'n1']);
});
test('game won on odd total adds change ends', () => {
  const m = game(newMatch(), 1);
  assert.deepEqual(callFor(m), ['game', 'player-two', 'games', 'n1', 'n0', 'change-ends']);
});
test('set won, sets winner first', () => {
  const m = games(newMatch(), Array(6).fill(0));
  assert.deepEqual(callFor(m), ['set', 'player-one', 'sets', 'n1', 'n0']);
});
test('match won', () => {
  const m = games(newMatch({ ...defaultSettings, sets: 1 }), Array(6).fill(1));
  assert.deepEqual(callFor(m), ['game-set-match', 'player-two']);
});
test('undo call says undo then the restored score', () => {
  const m = scorePoint(newMatch(), 0);
  const undone = undoPoint(scorePoint(m, 0));
  assert.deepEqual(undoCallFor(undone), ['undo', 'fifteen', 'love']);
});
test('every id in a random 500-point match exists in CLIP_TEXT', () => {
  let seed = 12345;
  const rnd = () => { seed = (seed * 1664525 + 1013904223) % 4294967296; return seed / 4294967296; };
  for (const settings of [defaultSettings, { ...defaultSettings, noAd: true, finalSet: 'super' }, { ...defaultSettings, sets: 5, finalSet: 'advantage' }]) {
    let m = newMatch(settings);
    for (let i = 0; i < 500 && m.winner === null; i++) {
      m = scorePoint(m, rnd() < 0.5 ? 0 : 1);
      for (const id of callFor(m)) assert.ok(id in CLIP_TEXT, `missing ${id}`);
    }
    for (const id of undoCallFor(undoPoint(m))) assert.ok(id in CLIP_TEXT, `missing ${id}`);
  }
});
