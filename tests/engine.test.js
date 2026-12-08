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
