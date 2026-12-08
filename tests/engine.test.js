import { test } from 'node:test';
import assert from 'node:assert/strict';
import { newMatch, scorePoint, undoPoint, gameState, defaultSettings } from '../app/engine.js';

const play = (m, sides) => sides.reduce((acc, s) => scorePoint(acc, s), m);

test('love to fifteen', () => {
  const m = scorePoint(newMatch(), 0);
  assert.deepEqual(gameState(m), { type: 'score', server: 'fifteen', receiver: 'love' });
});

test("receiver's point shows server first", () => {
  const m = scorePoint(newMatch({ ...defaultSettings, firstServer: 0 }), 1);
  assert.deepEqual(gameState(m), { type: 'score', server: 'love', receiver: 'fifteen' });
});

test('forty-forty is deuce', () => {
  const m = play(newMatch(), [0, 1, 0, 1, 0, 1]);
  assert.deepEqual(gameState(m), { type: 'deuce' });
});

test('advantage then game', () => {
  let m = play(newMatch(), [0, 1, 0, 1, 0, 1]);
  m = scorePoint(m, 0);
  assert.deepEqual(gameState(m), { type: 'advantage', side: 0 });
  m = scorePoint(m, 0);
  assert.deepEqual(m.games, [1, 0]);
  assert.deepEqual(m.points, [0, 0]);
  assert.equal(m.lastEvent.type, 'game');
});

test('advantage lost returns to deuce', () => {
  let m = play(newMatch(), [0, 1, 0, 1, 0, 1, 0, 1]);
  assert.deepEqual(gameState(m), { type: 'deuce' });
});

test('no-ad: deciding point at deuce wins the game', () => {
  const s = { ...defaultSettings, noAd: true };
  let m = play(newMatch(s), [0, 1, 0, 1, 0, 1]);
  m = scorePoint(m, 1);
  assert.deepEqual(m.games, [0, 1]);
});

test('server alternates each game', () => {
  const m = play(newMatch(), [0, 0, 0, 0]);
  assert.equal(m.server, 1);
});

test('scorePoint after match winner returns the same object', () => {
  const m = { ...newMatch(), winner: 0 };
  assert.equal(scorePoint(m, 0), m);
});

// ---- Task 2: sets, tiebreaks, match end, undo ----
const game = (m, side) => play(m, [side, side, side, side]);
const games = (m, sides) => sides.reduce((acc, s) => game(acc, s), m);
const alt = n => Array.from({ length: n * 2 }, (_, i) => i % 2); // 0,1,0,1...
const toTiebreak = (settings = defaultSettings) => games(newMatch(settings), alt(6)); // 6-6

test('set won at 6-4', () => {
  const m = games(newMatch(), [0, 0, 0, 0, 1, 1, 1, 1, 0, 0]);
  assert.deepEqual(m.sets, [[6, 4]]);
  assert.deepEqual(m.games, [0, 0]);
});

test('6-5 continues', () => {
  const m = games(newMatch(), [0, 0, 0, 0, 0, 1, 1, 1, 1, 1, 0]);
  assert.deepEqual(m.games, [6, 5]);
  assert.deepEqual(m.sets, []);
});

test('7-5 wins set', () => {
  const m = games(newMatch(), [0, 0, 0, 0, 0, 1, 1, 1, 1, 1, 0, 0]);
  assert.deepEqual(m.sets, [[7, 5]]);
});

test('tiebreak starts at 6-6', () => {
  const m = toTiebreak();
  assert.equal(m.tiebreak, true);
  assert.deepEqual(m.games, [6, 6]);
});

test('tiebreak won at 7-5 and set score is 7-6', () => {
  const m = play(toTiebreak(), [1, 1, 1, 1, 1, 0, 0, 0, 0, 0, 0, 0]);
  assert.deepEqual(m.sets, [[7, 6]]);
  assert.equal(m.tiebreak, false);
});

test('tiebreak needs 2-point lead', () => {
  let m = play(toTiebreak(), alt(6)); // 6-6 in points
  m = scorePoint(m, 0);
  assert.equal(m.tiebreak, true);
  assert.deepEqual(m.sets, []);
  m = scorePoint(m, 0);
  assert.deepEqual(m.sets, [[7, 6]]);
});

test('tiebreak server: first server serves point 1, then alternate every two points', () => {
  let m = toTiebreak();
  const first = m.server;
  const seen = [];
  for (let i = 0; i < 6; i++) { m = scorePoint(m, i % 2); seen.push(m.server === first ? 0 : 1); }
  // after pt1 other serves, pt2 other, pt3 first, pt4 first, pt5 other, pt6 other
  assert.deepEqual(seen, [1, 1, 0, 0, 1, 1]);
});

test('server after a tiebreak set is the side that received first in the tiebreak', () => {
  const start = toTiebreak();
  const tbFirst = start.server;
  const m = play(start, [1, 1, 1, 1, 1, 0, 0, 0, 0, 0, 0, 0]);
  assert.equal(m.server, 1 - tbFirst);
});

test('best of 3 ends when a side has 2 sets', () => {
  const m = games(newMatch(), Array(12).fill(0));
  assert.equal(m.winner, 0);
  assert.equal(m.lastEvent.type, 'match');
  assert.deepEqual(m.sets, [[6, 0], [6, 0]]);
});

test('best of 1 ends after one set', () => {
  const m = games(newMatch({ ...defaultSettings, sets: 1 }), Array(6).fill(1));
  assert.equal(m.winner, 1);
});

test('points after match winner are ignored', () => {
  const m = games(newMatch({ ...defaultSettings, sets: 1 }), Array(6).fill(1));
  assert.equal(scorePoint(m, 0), m);
});

test('final set super tiebreak to 10 win by 2, recorded with its point score', () => {
  const s = { ...defaultSettings, finalSet: 'super' };
  let m = games(newMatch(s), [...Array(6).fill(0), ...Array(6).fill(1)]);
  assert.equal(m.superTiebreak, true);
  assert.deepEqual(m.games, [0, 0]);
  m = play(m, [...alt(9)]); // 9-9
  m = scorePoint(m, 0);     // 10-9 not over
  assert.equal(m.winner, null);
  m = scorePoint(m, 0);     // 11-9
  assert.equal(m.winner, 0);
  assert.deepEqual(m.sets[2], [11, 9]);
});

test('final set advantage: no tiebreak at 6-6, play on to 2-game lead', () => {
  const s = { ...defaultSettings, finalSet: 'advantage' };
  let m = games(newMatch(s), [...Array(6).fill(0), ...Array(6).fill(1)]);
  m = games(m, alt(6));
  assert.equal(m.tiebreak, false);
  assert.deepEqual(m.games, [6, 6]);
  m = games(m, [0]);
  assert.equal(m.winner, null);
  m = games(m, [0]);
  assert.equal(m.winner, 0);
  assert.deepEqual(m.sets[2], [8, 6]);
});

test('changeEnds true after games 1, 3 and 5, false after 2 and 4', () => {
  let m = newMatch();
  const flags = [];
  for (let i = 0; i < 5; i++) { m = game(m, i % 2); flags.push(m.lastEvent.changeEnds); }
  assert.deepEqual(flags, [true, false, true, false, true]);
});

test('changeEnds in a tiebreak after every 6th point', () => {
  let m = toTiebreak();
  const flags = [];
  for (let i = 0; i < 6; i++) { m = scorePoint(m, i % 2); flags.push(m.lastEvent.changeEnds); }
  assert.deepEqual(flags, [false, false, false, false, false, true]);
});

test('doubles setting scores the same as singles', () => {
  const seq = [0, 0, 0, 0, 1, 1, 1, 1, 0, 0];
  const a = games(newMatch(), seq);
  const b = games(newMatch({ ...defaultSettings, format: 'doubles' }), seq);
  assert.deepEqual(a.sets, b.sets);
});

test('undo with nothing to undo returns same match', () => {
  const m = newMatch();
  assert.equal(undoPoint(m), m);
});

test('undo after game-winning point restores points, games and server', () => {
  const before = play(newMatch(), [0, 0, 0]);
  const after = scorePoint(before, 0);
  const undone = undoPoint(after);
  assert.deepEqual(undone.points, before.points);
  assert.deepEqual(undone.games, before.games);
  assert.equal(undone.server, before.server);
});

test('undo after set-winning point restores sets and games', () => {
  const before = play(games(newMatch(), Array(5).fill(0)), [0, 0, 0]);
  const after = scorePoint(before, 0);
  assert.deepEqual(after.sets, [[6, 0]]);
  const undone = undoPoint(after);
  assert.deepEqual(undone.sets, []);
  assert.deepEqual(undone.games, [5, 0]);
});

test('undo after tiebreak-winning point restores tiebreak flag and server', () => {
  const before = play(toTiebreak(), [1, 1, 1, 1, 1, 0, 0, 0, 0, 0, 0]);
  const after = scorePoint(before, 0);
  assert.equal(after.tiebreak, false);
  const undone = undoPoint(after);
  assert.equal(undone.tiebreak, true);
  assert.equal(undone.server, before.server);
  assert.deepEqual(undone.points, before.points);
});

test('undo twice restores two points ago', () => {
  const m0 = newMatch();
  const m2 = play(m0, [0, 1]);
  const back = undoPoint(undoPoint(m2));
  assert.deepEqual(back.points, [0, 0]);
});

// ---- Final review fixes ----
test('best of 1 with super tiebreak final set plays a normal set first', () => {
  const m = newMatch({ ...defaultSettings, sets: 1, finalSet: 'super' });
  assert.equal(m.superTiebreak, false);
  const after = play(m, Array(10).fill(0));
  assert.equal(after.winner, null);
});
test('best of 1 still plays a tiebreak at 6-6 when final set is play-on', () => {
  const m = games(newMatch({ ...defaultSettings, sets: 1, finalSet: 'advantage' }), alt(6));
  assert.equal(m.tiebreak, true);
});
