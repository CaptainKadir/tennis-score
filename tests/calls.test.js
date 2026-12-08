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
test('tiebreak 6th point has no change-ends call', () => {
  const m = play(toTiebreak(), [0, 1, 0, 1, 0, 1]);
  assert.deepEqual(callFor(m), ['n3', 'n3']);
});
test('game won, player one games first', () => {
  const m = games(newMatch(), [0, 1, 0, 0]); // 3-1, total 4 so no change of ends
  assert.deepEqual(callFor(m), ['player-one', 'wins', 'score-is', 'n3', 'n1']);
});
test('game won on odd total has no change-ends call', () => {
  const m = game(newMatch(), 1);
  assert.deepEqual(callFor(m), ['player-two', 'wins', 'score-is', 'n0', 'n1']);
});
test('set won, player one sets first', () => {
  const m = games(newMatch(), Array(6).fill(0));
  assert.deepEqual(callFor(m), ['set', 'player-one', 'n1', 'n0']);
});
test('match won', () => {
  const m = games(newMatch({ ...defaultSettings, sets: 1 }), Array(6).fill(1));
  assert.deepEqual(callFor(m), ['game-set-match', 'player-two', 'n0', 'n6']);
});
test('match end reads each set score numbers only, player one first', () => {
  const m = games(newMatch(), [0, 0, 0, 0, 1, 1, 1, 1, 0, 0,   0, 0, 0, 1, 1, 1, 1, 1, 1,   0, 0, 0, 0, 0, 0]);
  assert.equal(m.winner, 0);
  assert.deepEqual(callFor(m), ['game-set-match', 'player-one', 'n6', 'n4', 'n3', 'n6', 'n6', 'n0']);
});
test('super tiebreak final set is read as its point score, player one first', () => {
  let m = games(newMatch({ ...defaultSettings, finalSet: 'super' }), [...Array(6).fill(0), ...Array(6).fill(1)]);
  m = play(m, [...Array.from({ length: 18 }, (_, i) => i % 2), 0, 0]);
  assert.deepEqual(callFor(m), ['game-set-match', 'player-one', 'n6', 'n0', 'n0', 'n6', 'n11', 'n9']);
});
test('undo call says undo then the restored score', () => {
  const m = scorePoint(newMatch(), 0);
  const undone = undoPoint(scorePoint(m, 0));
  assert.deepEqual(undoCallFor(undone), ['undo', 'fifteen', 'love']);
});
test('score is read server first when player two serves', () => {
  const m = scorePoint(newMatch({ ...defaultSettings, firstServer: 1 }), 0);
  assert.deepEqual(callFor(m), ['love', 'fifteen']);
});
test('games are read player one first even when player two leads', () => {
  const m = games(newMatch(), [1, 1, 1]); // P2 leads 3-0; after 3 games P2 serves
  assert.deepEqual(callFor(m), ['player-two', 'wins', 'score-is', 'n0', 'n3']);
});
test('games are read player one first after player one holds serve', () => {
  const m = game(newMatch(), 0);
  assert.deepEqual(callFor(m), ['player-one', 'wins', 'score-is', 'n1', 'n0']);
});
test('tiebreak point call has no server announcement when serve changes', () => {
  const m = scorePoint(toTiebreak(), 0);
  assert.deepEqual(callFor(m), ['n0', 'n1']);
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

const named = { ...defaultSettings, names: ['wilson', 'yonex'] };
test('names replace player one and two in game wins', () => {
  assert.deepEqual(callFor(game(newMatch(named), 0)), ['wilson', 'wins', 'score-is', 'n1', 'n0']);
});
test('names are used for advantage', () => {
  assert.deepEqual(callFor(play(newMatch(named), [0, 1, 0, 1, 0, 1, 1])), ['advantage', 'yonex']);
});
test('names are used for set and match', () => {
  const m = games(newMatch({ ...named, sets: 1 }), Array(6).fill(1));
  assert.deepEqual(callFor(m), ['game-set-match', 'yonex', 'n0', 'n6']);
  const two = games(newMatch(named), Array(6).fill(0));
  assert.deepEqual(callFor(two), ['set', 'wilson', 'n1', 'n0']);
});
