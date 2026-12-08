import { test } from 'node:test';
import assert from 'node:assert/strict';
import { silentWavBytes } from '../app/audio.js';

function samples(buf) {
  const v = new DataView(buf);
  assert.equal(v.getUint16(34, true), 16, '16-bit PCM');
  const n = v.getUint32(40, true) / 2;
  return Array.from({ length: n }, (_, i) => v.getInt16(44 + i * 2, true));
}

test('keep-alive loop is inaudible: at most 1 LSB of 16-bit (-90 dBFS)', () => {
  const s = samples(silentWavBytes());
  assert.ok(s.length >= 8000);
  assert.ok(Math.max(...s.map(Math.abs)) <= 1);
});

test('keep-alive loop is not digital zero and has no steady tone', () => {
  const s = samples(silentWavBytes());
  assert.ok(s.some(x => x !== 0), 'not all zero');
  // a steady beep alternates sign every sample or repeats a short period; noise does neither
  let flips = 0; for (let i = 1; i < s.length; i++) if (s[i] !== s[i - 1]) flips++;
  assert.ok(flips / s.length < 0.75, 'not an alternating tone');
  for (const period of [2, 4, 8, 16, 100]) {
    let same = 0; for (let i = period; i < s.length; i++) if (s[i] === s[i - period]) same++;
    assert.ok(same / (s.length - period) < 0.9, `no period-${period} repetition`);
  }
});
