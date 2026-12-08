import { test } from 'node:test';
import assert from 'node:assert/strict';
import { newMatch, scorePoint, defaultSettings } from '../app/engine.js';
import { formatDuration, makeEntry, addEntry, loadHistory, deleteEntry, summaryText } from '../app/history.js';

const fake = () => { const d = {}; return { getItem: k => (k in d ? d[k] : null), setItem: (k, v) => { d[k] = v; }, removeItem: k => { delete d[k]; } }; };
const won = (names = ['wilson', 'yonex'], winnerSide = 0) => {
  let m = newMatch({ ...defaultSettings, sets: 1, names });
  for (let i = 0; i < 24; i++) m = scorePoint(m, winnerSide);
  return { ...m, startedAt: 1000 };
};

test('formatDuration', () => {
  assert.equal(formatDuration(5), '0:05');
  assert.equal(formatDuration(605), '10:05');
  assert.equal(formatDuration(3725), '1:02:05');
  assert.equal(formatDuration(-3), '0:00');
});
test('makeEntry captures names, sets, winner and duration', () => {
  const e = makeEntry(won(), 1000 + 90_000);
  assert.deepEqual(e.names, ['Wilson', 'Yonex']);
  assert.deepEqual(e.sets, [[6, 0]]);
  assert.equal(e.winner, 0);
  assert.equal(e.durationSec, 90);
  assert.ok(e.id);
});
test('addEntry stores newest first and loadHistory returns it', () => {
  const s = fake();
  addEntry(s, { ...makeEntry(won(), 2000), id: 'a' });
  addEntry(s, { ...makeEntry(won(), 3000), id: 'b' });
  assert.deepEqual(loadHistory(s).map(e => e.id), ['b', 'a']);
});
test('history is capped at 50', () => {
  const s = fake();
  for (let i = 0; i < 55; i++) addEntry(s, { ...makeEntry(won(), 2000), id: String(i) });
  const h = loadHistory(s);
  assert.equal(h.length, 50);
  assert.equal(h[0].id, '54');
});
test('deleteEntry removes one', () => {
  const s = fake();
  addEntry(s, { ...makeEntry(won(), 2000), id: 'a' });
  addEntry(s, { ...makeEntry(won(), 3000), id: 'b' });
  deleteEntry(s, 'a');
  assert.deepEqual(loadHistory(s).map(e => e.id), ['b']);
});
test('corrupt history loads as empty', () => {
  const s = fake(); s.setItem('tennis-history-v1', '{oops');
  assert.deepEqual(loadHistory(s), []);
});
test('summaryText puts the winner first with winner-first set scores', () => {
  const e = makeEntry(won(['wilson', 'yonex'], 1), 1000 + 3725_000);
  assert.equal(summaryText(e), 'Yonex d. Wilson 6-0 (1:02:05)');
});

// ---------- export / import ----------
import { exportHistory, importHistory } from '../app/history.js';

const entry = (id, date) => ({ id, date, names: ['Wilson', 'Yonex'], sets: [[6, 4]], winner: 0, durationSec: 90, format: 'singles' });

test('export then import round-trips into an empty store', () => {
  const a = fake(); addEntry(a, entry('1', '2026-12-01T10:00:00.000Z')); addEntry(a, entry('2', '2026-12-02T10:00:00.000Z'));
  const b = fake();
  assert.deepEqual(importHistory(b, exportHistory(a)), { added: 2, skipped: 0 });
  assert.deepEqual(loadHistory(b).map(e => e.id), ['2', '1']);
});

test('import merges, skips duplicates, keeps newest first', () => {
  const a = fake(); addEntry(a, entry('1', '2026-12-01T10:00:00.000Z'));
  const b = fake(); addEntry(b, entry('1', '2026-12-01T10:00:00.000Z')); addEntry(b, entry('3', '2026-12-03T10:00:00.000Z'));
  assert.deepEqual(importHistory(a, exportHistory(b)), { added: 1, skipped: 1 });
  assert.deepEqual(loadHistory(a).map(e => e.id), ['3', '1']);
});

test('import rejects garbage and leaves history alone', () => {
  const a = fake(); addEntry(a, entry('1', '2026-12-01T10:00:00.000Z'));
  for (const bad of ['', 'nope', '{}', '{"app":"other","entries":[]}', '[1,2]']) assert.equal(importHistory(a, bad), null);
  assert.equal(loadHistory(a).length, 1);
});

test('import skips malformed entries but takes the good ones', () => {
  const a = fake();
  const text = JSON.stringify({ app: 'tennis-score', version: 1, entries: [entry('1', '2026-12-01T10:00:00.000Z'), { id: 'x' }, { ...entry('2', '2026-12-02T10:00:00.000Z'), winner: 5 }, { ...entry('3', 'not a date') }] });
  assert.deepEqual(importHistory(a, text), { added: 1, skipped: 3 });
  assert.deepEqual(loadHistory(a).map(e => e.id), ['1']);
});

test('import keeps only the 50 newest', () => {
  const a = fake();
  const entries = Array.from({ length: 60 }, (_, i) => entry(String(i), new Date(Date.UTC(2026, 0, 1 + i)).toISOString()));
  importHistory(a, JSON.stringify({ app: 'tennis-score', version: 1, entries }));
  const h = loadHistory(a);
  assert.equal(h.length, 50);
  assert.equal(h[0].id, '59');
});
