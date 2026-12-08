import { test } from 'node:test';
import assert from 'node:assert/strict';
import { statSync } from 'node:fs';
import { CLIP_TEXT } from '../app/calls.js';
import { VOICE_OPTIONS } from '../app/voices.js';

test('every clip id has a generated m4a file for every voice', () => {
  for (const v of VOICE_OPTIONS) for (const id of Object.keys(CLIP_TEXT)) {
    const size = statSync(new URL(`../app/clips/${v.id}/${id}.m4a`, import.meta.url)).size;
    assert.ok(size > 1000, `${v.id}/${id}.m4a too small (${size})`);
  }
});
