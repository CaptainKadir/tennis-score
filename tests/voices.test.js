import { test } from 'node:test';
import assert from 'node:assert/strict';
import { VOICE_OPTIONS, DEFAULT_VOICE, validVoice } from '../app/voices.js';

test('six voices, bf_emma first and default', () => {
  assert.deepEqual(VOICE_OPTIONS.map(v => v.id), ['bf_emma', 'bm_george', 'bf_isabella', 'af_nicole', 'bm_daniel', 'bm_lewis']);
  assert.equal(DEFAULT_VOICE, 'bf_emma');
});
test('validVoice', () => { assert.equal(validVoice('bm_george'), true); assert.equal(validVoice('samantha'), false); });
