import { test } from 'node:test';
import assert from 'node:assert/strict';
import { newMatch, scorePoint, defaultSettings } from '../app/engine.js';
import { callFor, repeatCallFor, CLIP_TEXT } from '../app/calls.js';
import { resumeKind } from '../app/storage.js';
import { createPressGuard } from '../app/guard.js';
import { computeStats, detailModel } from '../app/stats.js';
import { loadBackup, bumpBackup, resetBackup, shouldRemind, REMIND_EVERY } from '../app/backup.js';

const fake = () => { const d = {}; return { getItem: k => (k in d ? d[k] : null), setItem: (k, v) => { d[k] = v; }, removeItem: k => { delete d[k]; } }; };
const play = (m, sides) => sides.reduce((a, s) => scorePoint(a, s), m);

// ---------- reopen a finished match ----------
test('resumeKind: unfinished matches resume, recently finished ones can be reopened', () => {
  const live = newMatch();
  assert.equal(resumeKind(null, 0), null);
  assert.equal(resumeKind(live, 0), 'resume');
  const done = { ...newMatch(), winner: 0, finishedAt: 1_000_000 };
  assert.equal(resumeKind(done, 1_000_000 + 9 * 60_000), 'reopen');
  assert.equal(resumeKind(done, 1_000_000 + 11 * 60_000), null);
  assert.equal(resumeKind({ ...newMatch(), winner: 0 }, 5), null); // no finish time recorded
});

// ---------- headset undo guard ----------
test('press guard: first press arms, second within the window fires, then resets', () => {
  const g = createPressGuard(2000);
  assert.equal(g.press(1000), false);
  assert.equal(g.press(2500), true);
  assert.equal(g.press(2600), false); // reset after firing
});

test('press guard: a slow second press only re-arms', () => {
  const g = createPressGuard(2000);
  assert.equal(g.press(0), false);
  assert.equal(g.press(2500), false);
  assert.equal(g.press(3000), true);
});

// ---------- repeat the score ----------
test('repeatCallFor reads the current score without any event', () => {
  const m = play(newMatch(), [0, 0]); // 30-love
  assert.deepEqual(repeatCallFor(m), ['thirty', 'love']);
  for (const id of repeatCallFor(m)) assert.ok(id in CLIP_TEXT);
});

test('repeatCallFor includes set point and reads the result after the match', () => {
  let m = newMatch({ ...defaultSettings, sets: 1 });
  for (let i = 0; i < 24; i++) m = scorePoint(m, 0);
  assert.deepEqual(repeatCallFor(m), callFor(m));
});

// ---------- stats ----------
const e = (id, a, b, w, date = '2026-12-01T10:00:00.000Z') => ({ id, date, names: [a, b], sets: [[6, 4]], winner: w, durationSec: 60, format: 'singles' });

test('computeStats: per-player record and head-to-head regardless of order', () => {
  const s = computeStats([e('1', 'Wilson', 'Yonex', 0), e('2', 'Yonex', 'Wilson', 0), e('3', 'Wilson', 'Artengo', 1)]);
  const rec = n => s.players.find(p => p.name === n);
  assert.deepEqual([rec('Wilson').wins, rec('Wilson').losses], [1, 2]);
  assert.deepEqual([rec('Yonex').wins, rec('Yonex').losses], [1, 1]);
  assert.deepEqual([rec('Artengo').wins, rec('Artengo').losses], [1, 0]);
  const wy = s.pairs.find(p => p.key === 'Wilson|Yonex');
  assert.deepEqual([wy.a, wy.b, wy.aWins, wy.bWins, wy.matches], ['Wilson', 'Yonex', 1, 1, 2]);
  assert.equal(s.pairs.length, 2);
  assert.equal(s.total, 3);
});

test('computeStats: sorted by wins then matches; empty is fine', () => {
  const s = computeStats([e('1', 'A', 'B', 0), e('2', 'A', 'B', 0), e('3', 'C', 'B', 0)]);
  assert.equal(s.players[0].name, 'A');
  assert.deepEqual(computeStats([]), { total: 0, players: [], pairs: [] });
});

test('detailModel builds a set table, winner first line and facts', () => {
  const d = detailModel({ ...e('1', 'Wilson', 'Yonex', 1), sets: [[4, 6], [7, 6]], durationSec: 3725 });
  assert.equal(d.title, 'Yonex d. Wilson');
  assert.deepEqual(d.headers, ['Set 1', 'Set 2']);
  assert.deepEqual(d.rows, [['Wilson', 4, 7], ['Yonex', 6, 6]]);
  assert.equal(d.duration, '1:02:05');
  assert.equal(d.winner, 1);
  assert.equal(d.format, 'Singles');
});

// ---------- backup reminder ----------
test('backup counter: bump, remind at the threshold, reset', () => {
  const s = fake();
  assert.equal(shouldRemind(s), false);
  for (let i = 0; i < REMIND_EVERY - 1; i++) bumpBackup(s, 1);
  assert.equal(shouldRemind(s), false);
  bumpBackup(s, 1);
  assert.equal(shouldRemind(s), true);
  assert.equal(loadBackup(s).since, REMIND_EVERY);
  resetBackup(s);
  assert.equal(shouldRemind(s), false);
});

test('backup counter never goes below zero and survives garbage', () => {
  const s = fake();
  bumpBackup(s, -1);
  assert.equal(loadBackup(s).since, 0);
  s.setItem('tennis-backup-v1', 'garbage');
  assert.equal(loadBackup(s).since, 0);
  assert.equal(REMIND_EVERY, 10);
});

// ---------- review fixes ----------
import { reopenClock } from '../app/clock.js';
import { saveMatch } from '../app/storage.js';
import { addEntry, loadHistory } from '../app/history.js';
import { savePrefs } from '../app/prefs.js';
import { editMatch } from '../app/engine.js';

const broken = { getItem: () => { throw new Error('denied'); }, setItem: () => { throw new Error('quota'); }, removeItem: () => { throw new Error('denied'); } };

test('storage failures (quota, private mode) never throw', () => {
  assert.doesNotThrow(() => saveMatch(broken, newMatch()));
  assert.doesNotThrow(() => addEntry(broken, { id: 'x' }));
  assert.doesNotThrow(() => bumpBackup(broken, 1));
  assert.doesNotThrow(() => resetBackup(broken));
  assert.doesNotThrow(() => savePrefs(broken, {}));
  assert.deepEqual(loadHistory(broken), []);
  assert.equal(shouldRemind(broken), false);
});

test('reopening a finished match does not count the idle time', () => {
  const prev = { startedAt: 1000, pausedMs: 500 };
  const m = reopenClock(prev, 61_000, 361_000); // finished at 61 s, undone 5 min later
  assert.equal(m.pausedMs, 500 + 300_000);
  assert.equal(elapsedMsFor(m, 361_000), 60_000 - 500);
  assert.equal(reopenClock(prev, undefined, 361_000), prev); // never finished: untouched
});
import { elapsedMs as elapsedMsFor } from '../app/clock.js';

test('scores past 20 are read in full (super tiebreaks can run long)', () => {
  const m = newMatch({ ...defaultSettings, sets: 3, finalSet: 'super' });
  const e = editMatch(m, { sets: [[6, 4], [3, 6]], games: [0, 0], points: [24, 23] });
  assert.ok(e);
  const ids = repeatCallFor(e);
  assert.deepEqual(ids.slice(0, 2).sort(), ['n23', 'n24']);
  for (const id of ids) assert.ok(id in CLIP_TEXT);
});
