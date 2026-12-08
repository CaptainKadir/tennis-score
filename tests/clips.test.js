import { test } from 'node:test';
import assert from 'node:assert/strict';
import { statSync } from 'node:fs';
import { CLIP_TEXT } from '../app/calls.js';

test('every clip id has a generated m4a file', () => {
  for (const id of Object.keys(CLIP_TEXT)) {
    const size = statSync(new URL(`../app/clips/${id}.m4a`, import.meta.url)).size;
    assert.ok(size > 1000, `${id}.m4a too small (${size})`);
  }
});
