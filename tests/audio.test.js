import { test } from 'node:test';
import assert from 'node:assert/strict';

// minimal browser fakes
const elements = [];
class FakeAudio {
  constructor() { this.played = []; this.paused = true; this.loop = false; this.src = ''; this.fail = false; this.l = {}; elements.push(this); }
  addEventListener(n, f) { this.l[n] = f; }
  play() { this.played.push(this.src); if (this.fail && this.src.startsWith('clips/')) return Promise.reject(new Error('blocked')); this.paused = false; this.l.play?.(); return Promise.resolve(); }
  end() { this.onended?.(); }
}
globalThis.Audio = FakeAudio;
globalThis.document = { addEventListener() {}, visibilityState: 'visible' };
const handlers = {};
Object.defineProperty(globalThis, 'navigator', { configurable: true, value: {
  wakeLock: { request: async () => ({ released: false, addEventListener() {} }) },
  mediaSession: { setActionHandler: (a, f) => { handlers[a] = f; }, set metadata(v) {}, set playbackState(v) {} },
} });
globalThis.MediaMetadata = class {};

const { startAudio, playClips, onStatus, getStatus } = await import('../app/audio.js');
let calls = [];
await startAudio({ p1: () => calls.push('p1'), p2: () => calls.push('p2'), undo: () => calls.push('undo') });
const el = elements[0]; // loop element (swap mode)

test('media session actions map to handlers', () => {
  handlers.previoustrack(); handlers.nexttrack(); handlers.pause(); handlers.play();
  assert.deepEqual(calls, ['p1', 'p2', 'undo', 'undo']);
});

test('clips play in order, then silence loop resumes', () => {
  el.played.length = 0;
  playClips(['fifteen', 'love']);
  assert.equal(el.src, 'clips/fifteen.m4a'); el.end();
  assert.equal(el.src, 'clips/love.m4a'); el.end();
  assert.equal(el.loop, true);
  assert.ok(el.src.startsWith('blob:') || el.src.length > 0);
});

test('rapid taps: a new call replaces the old one, never stacks', () => {
  el.played.length = 0;
  playClips(['fifteen', 'love']);
  const staleEnd = el.onended;
  playClips(['thirty', 'love']);
  staleEnd();                       // stale 'ended' from the cancelled call must be ignored
  assert.equal(el.src, 'clips/thirty.m4a');
  el.end();
  assert.equal(el.src, 'clips/love.m4a');
  assert.deepEqual(el.played.filter(s => s.startsWith('clips/')), ['clips/fifteen.m4a', 'clips/thirty.m4a', 'clips/love.m4a']);
});

test('a blocked clip sets a visible error and does not throw', async () => {
  el.fail = true;
  playClips(['deuce']);
  await new Promise(r => setTimeout(r, 0));
  assert.match(getStatus().error, /deuce/);
  el.fail = false;
});
