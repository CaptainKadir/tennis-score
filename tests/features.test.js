import { test } from 'node:test';
import assert from 'node:assert/strict';
import { newMatch, scorePoint, undoPoint, defaultSettings, pointStatus, editMatch } from '../app/engine.js';
import { callFor, CLIP_TEXT } from '../app/calls.js';
import { displayModel } from '../app/display.js';
import { elapsedMs, pauseClock, resumeClock } from '../app/clock.js';
import { makeEntry } from '../app/history.js';
import { parseSets, pointsFromLabels, pointLabels } from '../app/editor.js';
import { rematchSettings } from '../app/rematch.js';

const play = (m, sides) => sides.reduce((acc, s) => scorePoint(acc, s), m);
const S = (o = {}) => ({ ...defaultSettings, ...o });
// P1 wins n games to love
const games = (m, side, n) => { for (let i = 0; i < n; i++) m = play(m, [side, side, side, side]); return m; };

// ---------- deciding / set / match point ----------
test('no status at the start', () => assert.equal(pointStatus(newMatch()), null));

test('set point at 5-3 40-0', () => {
  let m = newMatch(S({ sets: 3 }));
  m = games(m, 0, 5); m = games(m, 1, 3); // 5-3
  m = play(m, [0, 0, 0]); // 40-0 for P1
  assert.equal(pointStatus(m), 'set-point');
  assert.deepEqual(callFor(m).at(-1), 'set-point');
});

test('set point also for the player who is behind in points of the game (either side)', () => {
  let m = newMatch(S({ sets: 3 }));
  m = games(m, 0, 5); m = games(m, 1, 3);
  m = play(m, [1, 1, 1]); // P2 40-0 but P2 has 3 games, not a set point; P1 at 0
  assert.equal(pointStatus(m), null);
});

test('match point in best of 1', () => {
  let m = newMatch(S({ sets: 1 }));
  m = games(m, 0, 5); m = games(m, 1, 3);
  m = play(m, [0, 0, 0]);
  assert.equal(pointStatus(m), 'match-point');
  assert.equal(callFor(m).at(-1), 'match-point');
});

test('match point beats set point in best of 3 second set', () => {
  let m = newMatch(S({ sets: 3 }));
  m = games(m, 0, 6); // P1 takes set 1
  m = games(m, 0, 5); m = games(m, 1, 2);
  m = play(m, [0, 0, 0]);
  assert.equal(pointStatus(m), 'match-point');
});

test('no-ad deciding point at 40-40, and not in a tiebreak', () => {
  let m = play(newMatch(S({ noAd: true, sets: 1 })), [0, 1, 0, 1, 0, 1]);
  assert.equal(pointStatus(m), 'deciding-point');
  assert.deepEqual(callFor(m).slice(-1), ['deciding-point']);
});

test('advantage scoring never has a deciding point', () => {
  const m = play(newMatch(), [0, 1, 0, 1, 0, 1]);
  assert.equal(pointStatus(m), null);
});

test('deuce in advantage scoring on set point reads set point after the advantage', () => {
  let m = newMatch(S({ sets: 3 }));
  m = games(m, 0, 5); m = games(m, 1, 3);
  m = play(m, [0, 1, 0, 1, 0, 1, 0]);
  assert.equal(pointStatus(m), 'set-point');
  assert.deepEqual(callFor(m).slice(0, 1), ['advantage']);
  assert.equal(callFor(m).at(-1), 'set-point');
});

test('tiebreak set point and match point', () => {
  let m = newMatch(S({ sets: 1 }));
  for (let i = 0; i < 5; i++) { m = games(m, 0, 1); m = games(m, 1, 1); }
  m = games(m, 0, 1); m = games(m, 1, 1); // 6-6 -> tiebreak
  assert.equal(m.tiebreak, true);
  m = play(m, [0, 0, 0, 0, 0, 0]); // 6-0
  assert.equal(pointStatus(m), 'match-point');
});

test('no status calls on game, set, match or undo events', () => {
  let m = games(newMatch(S({ sets: 1 })), 0, 5);
  m = games(m, 1, 3); m = play(m, [0, 0, 0]);
  const done = scorePoint(m, 0);
  assert.equal(done.lastEvent.type, 'match');
  assert.ok(!callFor(done).includes('match-point'));
});

test('new clips exist in CLIP_TEXT', () => {
  for (const id of ['deciding-point', 'set-point', 'match-point']) assert.ok(id in CLIP_TEXT);
});

// ---------- doubles server rotation ----------
test('doubles partner rotates every service game', () => {
  let m = newMatch(S({ format: 'doubles', firstServer: 0 }));
  assert.deepEqual(displayModel(m).serverPartner, 1);
  m = games(m, 0, 1); // game 1 done: team 1 served partner 1; now team 2 serves, partner 1
  assert.equal(m.server, 1);
  assert.equal(displayModel(m).serverPartner, 1);
  m = games(m, 0, 1); // team 1 serves again: partner 2
  assert.equal(m.server, 0);
  assert.equal(displayModel(m).serverPartner, 2);
  m = games(m, 0, 1); // team 2: partner 2
  assert.equal(displayModel(m).serverPartner, 2);
  m = games(m, 0, 1); // team 1: partner 1 again
  assert.equal(displayModel(m).serverPartner, 1);
});

test('doubles partner survives undo', () => {
  let m = newMatch(S({ format: 'doubles' }));
  const before = games(m, 0, 2);
  const after = games(before, 0, 1);
  assert.deepEqual(undoPoint(play(before, [0])).partner, before.partner);
  assert.notDeepEqual(after.partner, before.partner);
});

test('singles has no partner on the display', () => {
  assert.equal(displayModel(newMatch()).serverPartner, null);
});

test('matches saved before partners existed still score', () => {
  const m = newMatch(); delete m.partner;
  assert.doesNotThrow(() => scorePoint(m, 0));
  assert.equal(displayModel(m).serverPartner, null);
});

test('doubles tiebreak: partner rotates when serve changes', () => {
  let m = newMatch(S({ format: 'doubles', sets: 1 }));
  for (let i = 0; i < 5; i++) { m = games(m, 0, 1); m = games(m, 1, 1); }
  m = games(m, 0, 1); m = games(m, 1, 1);
  assert.equal(m.tiebreak, true);
  const startSrv = m.server, p0 = m.partner[startSrv];
  m = play(m, [0]); // first point: serve changes to other team
  assert.notEqual(m.server, startSrv);
  m = play(m, [0, 0]); // two points: back to first team, other partner
  assert.equal(m.server, startSrv);
  assert.notEqual(m.partner[startSrv], p0);
});

// ---------- edit score ----------
test('edit score replaces games and points and can be undone', () => {
  const m = play(newMatch(), [0, 1]);
  const e = editMatch(m, { games: [3, 2], points: [2, 1], server: 1 });
  assert.deepEqual(e.games, [3, 2]);
  assert.deepEqual(e.points, [2, 1]);
  assert.equal(e.server, 1);
  assert.equal(e.lastEvent, null);
  const u = undoPoint(e);
  assert.deepEqual(u.games, m.games);
  assert.deepEqual(u.points, m.points);
  assert.equal(u.server, m.server);
});

test('edit score can set earlier sets', () => {
  const e = editMatch(newMatch(S({ sets: 3 })), { sets: [[6, 4]], games: [1, 0] });
  assert.deepEqual(e.sets, [[6, 4]]);
  assert.equal(scorePoint(e, 0).points[0], 1);
});

test('edit score rejects impossible scores', () => {
  const m = newMatch(S({ sets: 3 }));
  assert.equal(editMatch(m, { games: [9, 0] }), null);
  assert.equal(editMatch(m, { games: [-1, 0] }), null);
  assert.equal(editMatch(m, { games: [1.5, 0] }), null);
  assert.equal(editMatch(m, { points: [4, 0] }), null);      // game already won
  assert.equal(editMatch(m, { points: [5, 3] }), null);      // not a legal deuce score
  assert.equal(editMatch(m, { sets: [[6, 6]] }), null);      // undecided set
  assert.equal(editMatch(m, { sets: [[6, 4], [6, 3]] }), null); // match already over
  assert.equal(editMatch(m, { server: 2 }), null);
  assert.equal(editMatch(m, { games: [6, 4] }), null);       // set already won
});

test('edit score allows advantage points and deuce', () => {
  const m = newMatch();
  assert.deepEqual(editMatch(m, { points: [4, 3] }).points, [4, 3]);
  assert.deepEqual(editMatch(m, { points: [3, 3] }).points, [3, 3]);
  assert.equal(editMatch(newMatch(S({ noAd: true })), { points: [4, 3] }), null);
});

test('editing games to 6-6 starts a tiebreak, and tiebreak points are free numbers', () => {
  const t = editMatch(newMatch(S({ sets: 3 })), { games: [6, 6] });
  assert.equal(t.tiebreak, true);
  const t2 = editMatch(t, { points: [5, 4] });
  assert.deepEqual(t2.points, [5, 4]);
  assert.equal(editMatch(t, { points: [7, 2] }), null); // tiebreak already won
});

test('editing into the final set of a super-tiebreak match makes it a super tiebreak', () => {
  const m = newMatch(S({ sets: 3, finalSet: 'super' }));
  const e = editMatch(m, { sets: [[6, 4], [3, 6]], games: [0, 0], points: [4, 3] });
  assert.equal(e.superTiebreak, true);
  assert.deepEqual(e.points, [4, 3]);
});

test('edit score changes doubles partner', () => {
  const m = newMatch(S({ format: 'doubles' }));
  const e = editMatch(m, { partner: [1, 0] });
  assert.equal(displayModel(e).serverPartner, 2);
});

test('edit score does nothing on a finished match', () => {
  let m = newMatch(S({ sets: 1 }));
  m = games(m, 0, 6);
  assert.notEqual(m.winner, null);
  assert.equal(editMatch(m, { games: [0, 0] }), null);
});

// ---------- editor helpers ----------
test('parseSets parses comma-separated scores', () => {
  assert.deepEqual(parseSets('6-4, 3-6'), [[6, 4], [3, 6]]);
  assert.deepEqual(parseSets(' 7 - 6 '), [[7, 6]]);
  assert.deepEqual(parseSets(''), []);
  assert.equal(parseSets('6-4, nonsense'), null);
  assert.equal(parseSets('6-'), null);
});

test('point labels map to counts and back', () => {
  assert.deepEqual(pointsFromLabels('15', '40'), [1, 3]);
  assert.deepEqual(pointsFromLabels('40', '40'), [3, 3]);
  assert.deepEqual(pointsFromLabels('Ad', '40'), [4, 3]);
  assert.deepEqual(pointsFromLabels('40', 'Ad'), [3, 4]);
  assert.equal(pointsFromLabels('Ad', '30'), null);
  assert.equal(pointsFromLabels('Ad', 'Ad'), null);
  assert.deepEqual(pointLabels([4, 3]), ['Ad', '40']);
  assert.deepEqual(pointLabels([0, 2]), ['0', '30']);
});

// ---------- clock ----------
test('elapsed time ignores paused time', () => {
  let m = { startedAt: 1000 };
  assert.equal(elapsedMs(m, 5000), 4000);
  m = pauseClock(m, 3000);
  assert.equal(elapsedMs(m, 9000), 2000);
  m = resumeClock(m, 10000);
  assert.equal(elapsedMs(m, 12000), 4000);
});

test('pause and resume are idempotent', () => {
  let m = pauseClock({ startedAt: 0 }, 100);
  assert.equal(pauseClock(m, 500).pausedAt, 100);
  m = resumeClock(m, 600);
  assert.equal(resumeClock(m, 900).pausedMs, 500);
});

test('a finished match stops its clock', () => {
  const m = { startedAt: 0, finishedAt: 3000 };
  assert.equal(elapsedMs(m, 99999), 3000);
  assert.equal(pauseClock(m, 4000), m);
});

test('history duration excludes paused time', () => {
  let m = { ...newMatch(S({ sets: 1 })), startedAt: 0 };
  m = pauseClock(m, 60000); m = resumeClock(m, 360000);
  m = { ...m, winner: 0, sets: [[6, 0]], finishedAt: 400000 };
  assert.equal(makeEntry(m, 400000).durationSec, 100);
});

// ---------- rematch ----------
test('rematch keeps settings and alternates first server', () => {
  const s = S({ format: 'doubles', noAd: true, sets: 5, finalSet: 'super', firstServer: 0, names: ['yonex', 'wilson'] });
  const r = rematchSettings({ settings: s });
  assert.deepEqual(r, { ...s, firstServer: 1 });
  assert.equal(rematchSettings({ settings: r }).firstServer, 0);
  assert.equal(s.firstServer, 0); // input untouched
});

test('long deuce scores (4-4, 5-4) are legal to edit and label as 40-40 / Ad', () => {
  assert.ok(editMatch(newMatch(), { points: [4, 4] }));
  assert.ok(editMatch(newMatch(), { points: [6, 5] }));
  assert.equal(editMatch(newMatch(), { points: [6, 4] }), null);
  assert.equal(editMatch(newMatch(), { points: [5, 2] }), null);
  assert.deepEqual(pointLabels([4, 4]), ['40', '40']);
  assert.deepEqual(pointLabels([6, 5]), ['Ad', '40']);
  assert.deepEqual(pointLabels([5, 6]), ['40', 'Ad']);
});
