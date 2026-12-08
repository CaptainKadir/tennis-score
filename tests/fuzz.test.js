import { test } from 'node:test';
import assert from 'node:assert/strict';
import { newMatch, scorePoint, undoPoint, editMatch, pointStatus, defaultSettings } from '../app/engine.js';
import { callFor, undoCallFor, repeatCallFor, CLIP_TEXT } from '../app/calls.js';
import { displayModel } from '../app/display.js';

function rng(seed) { let s = seed >>> 0; return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 2 ** 32); }
// tbFirstServer is only meaningful during a tiebreak; the engine leaves a stale value behind afterwards
const strip = ({ history, lastEvent, ...r }) => (r.tiebreak || r.superTiebreak ? r : { ...r, tbFirstServer: null });
const settingsFor = r => ({
  ...defaultSettings, format: r() < .5 ? 'singles' : 'doubles', noAd: r() < .4,
  sets: [1, 3, 5][Math.floor(r() * 3)], finalSet: ['tiebreak', 'super', 'advantage'][Math.floor(r() * 3)],
  firstServer: r() < .5 ? 0 : 1,
});

test('fuzz: 400 random matches keep every invariant', () => {
  for (let seed = 1; seed <= 400; seed++) {
    const r = rng(seed), settings = settingsFor(r);
    const bias = 0.3 + r() * 0.4; // how often side 0 wins a point
    let m = newMatch(settings);
    const initial = strip(m);
    let steps = 0;
    const ctx = () => `seed ${seed} step ${steps} ${JSON.stringify(settings)}`;
    while (m.winner === null) {
      assert.ok(++steps < 3000, `no termination: ${ctx()}`);
      // every call id must have a clip
      for (const id of [...callFor(m), ...repeatCallFor(m), ...undoCallFor(m)]) assert.ok(id in CLIP_TEXT, `${id} ${ctx()}`);
      displayModel(m); // must not throw
      // json round trip is lossless and continues identically
      const rt = JSON.parse(JSON.stringify(m));
      assert.deepEqual(rt, m, ctx());
      // edit with no changes reproduces the state (checks tiebreak / super / tbFirstServer derivation)
      if (m.lastEvent !== null || steps > 1) {
        const e = editMatch(m, {});
        assert.ok(e, `editMatch(no-op) rejected a legal state: ${ctx()} ${JSON.stringify(strip(m))}`);
        assert.deepEqual(strip(e), strip(m), `no-op edit changed state: ${ctx()}`);
        assert.deepEqual(undoPoint(e).points, m.points);
      }
      // pointStatus agrees with simulation
      const st = pointStatus(m);
      const ev = [0, 1].map(s => scorePoint(m, s).lastEvent.type);
      if (ev.includes('match')) assert.equal(st, 'match-point', ctx());
      else if (ev.includes('set')) assert.equal(st, 'set-point', ctx());
      else assert.ok(st === null || st === 'deciding-point', ctx());
      m = scorePoint(m, r() < bias ? 0 : 1);
      // a server swap never leaves partner values outside 0/1
      assert.ok(m.partner.every(p => p === 0 || p === 1), ctx());
    }
    // finished-match checks
    const needed = Math.ceil(settings.sets / 2);
    const wins = [0, 0]; for (const [a, b] of m.sets) wins[a > b ? 0 : 1] += 1;
    assert.equal(wins[m.winner], needed, `winner set count ${seed}`);
    assert.ok(wins[1 - m.winner] < needed);
    assert.equal(scorePoint(m, 0), m, 'scoring after the end is a no-op');
    assert.equal(editMatch(m, {}), null);
    // undo all the way back
    let u = m, n = 0;
    while (u.history.length) { u = undoPoint(u); n++; }
    assert.deepEqual(strip(u), initial, `undo-all seed ${seed}`);
    assert.equal(n, steps);
  }
});
