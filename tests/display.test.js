import { test } from 'node:test';
import assert from 'node:assert/strict';
import { newMatch, scorePoint, defaultSettings } from '../app/engine.js';
import { displayModel } from '../app/display.js';

const play = (m, sides) => sides.reduce((acc, s) => scorePoint(acc, s), m);

test('fresh match shows 0-0 and the server', () => {
  const d = displayModel(newMatch());
  assert.deepEqual(d.points, ['0', '0']);
  assert.equal(d.server, 0);
});
test('points map to sides when side 1 serves', () => {
  const d = displayModel(play(newMatch({ ...defaultSettings, firstServer: 1 }), [1]));
  assert.deepEqual(d.points, ['0', '15']);
});
test('deuce and advantage', () => {
  const deuce = play(newMatch(), [0, 1, 0, 1, 0, 1]);
  assert.deepEqual(displayModel(deuce).points, ['40', '40']);
  assert.deepEqual(displayModel(scorePoint(deuce, 1)).points, ['40', 'AD']);
});
test('winner banner', () => {
  let m = newMatch({ ...defaultSettings, sets: 1 });
  m = play(m, Array(24).fill(1));
  assert.equal(displayModel(m).banner, 'Player 2 wins');
});
test('serve side alternates right then left by points played', () => {
  assert.equal(displayModel(newMatch()).serveSide, 'right');
  assert.equal(displayModel(play(newMatch(), [0])).serveSide, 'left');
});
test('model carries player names and who is serving', () => {
  const d = displayModel(newMatch({ ...defaultSettings, names: ['wilson', 'yonex'], firstServer: 1 }));
  assert.deepEqual(d.names, ['Wilson', 'Yonex']);
  assert.equal(d.serving, 'Yonex');
});
test('banner uses player names', () => {
  let m = newMatch({ ...defaultSettings, sets: 1, names: ['artengo', 'decathlon'] });
  m = play(m, Array(24).fill(0));
  assert.equal(displayModel(m).banner, 'Artengo wins');
});
test('after the match is won, games and points are blank so the final set is not shown twice', () => {
  let m = newMatch({ ...defaultSettings, sets: 1 });
  m = play(m, Array(24).fill(0));
  const d = displayModel(m);
  assert.deepEqual(d.games, ['', '']);
  assert.deepEqual(d.points, ['', '']);
  assert.deepEqual(d.sets, [[6, 0]]);
});
