import { test } from 'node:test';
import assert from 'node:assert/strict';

// Browser-like fake: changing src aborts a pending play(); failing clips reject play() AND fire onerror.
const elements = [];
const failSrc = new Set();
class FakeAudio {
  constructor() { this.played = []; this.paused = true; this.loop = false; this._src = ''; this.l = {}; this._rej = null; elements.push(this); }
  get src() { return this._src; }
  set src(v) {
    if (this._rej) { this._rej(Object.assign(new Error('aborted'), { name: 'AbortError' })); this._rej = null; }
    this._src = v;
  }
  addEventListener(n, f) { this.l[n] = f; }
  play() {
    this.played.push(this._src);
    const src = this._src;
    if (failSrc.has(src)) {
      queueMicrotask(() => this.onerror?.());
      return Promise.reject(Object.assign(new Error('unsupported'), { name: 'NotSupportedError' }));
    }
    return new Promise((res, rej) => {
      this._rej = rej;
      queueMicrotask(() => { if (this._rej === rej) { this._rej = null; this.paused = false; this.l.play?.(); res(); } });
    });
  }
  end() { this.paused = true; this.l.pause?.(); this.onended?.(); }
}
globalThis.Audio = FakeAudio;
globalThis.document = { addEventListener() {}, visibilityState: 'visible' };
const handlers = {};
Object.defineProperty(globalThis, 'navigator', { configurable: true, value: {
  wakeLock: { request: async () => ({ released: false, addEventListener() {} }) },
  mediaSession: { setActionHandler: (a, f) => { handlers[a] = f; }, set metadata(v) {}, set playbackState(v) {} },
} });
globalThis.MediaMetadata = class {};

const { startAudio, playClips, getStatus } = await import('../app/audio.js');
const calls = [];
await startAudio({ p1: () => calls.push('p1'), p2: () => calls.push('p2'), undo: () => calls.push('undo') });
const el = elements[0];
const tick = () => new Promise(r => setTimeout(r, 5));
const clipsPlayed = () => el.played.filter(s => s.startsWith('clips/'));

test('media session actions map to handlers', () => {
  handlers.previoustrack(); handlers.nexttrack(); handlers.pause(); handlers.play();
  assert.deepEqual(calls, ['p1', 'p2', 'undo', 'undo']);
});

test('clips play in order, then the silent loop resumes', async () => {
  el.played.length = 0;
  playClips(['fifteen', 'love']);
  assert.equal(el.src, 'clips/fifteen.m4a'); await tick(); el.end();
  assert.equal(el.src, 'clips/love.m4a'); await tick(); el.end();
  assert.equal(el.loop, true);
  assert.ok(!el.src.startsWith('clips/'));
});

test('rapid taps: a new call replaces the old one, never stacks', async () => {
  el.played.length = 0;
  playClips(['fifteen', 'love']);
  const staleEnd = el.onended;
  playClips(['thirty', 'love']);
  staleEnd();
  assert.equal(el.src, 'clips/thirty.m4a');
  await tick(); el.end();
  assert.equal(el.src, 'clips/love.m4a');
  await tick(); el.end(); await tick();
  assert.deepEqual(clipsPlayed(), ['clips/fifteen.m4a', 'clips/thirty.m4a', 'clips/love.m4a']);
});

test('a failed clip is skipped once and the rest of the call still plays', async () => {
  el.played.length = 0;
  failSrc.add('clips/game.m4a');
  playClips(['game', 'player-one', 'games']);
  await tick();
  assert.equal(el.src, 'clips/player-one.m4a');
  assert.deepEqual(clipsPlayed(), ['clips/game.m4a', 'clips/player-one.m4a']); // each started once
  el.end(); await tick();
  assert.equal(el.src, 'clips/games.m4a');
  el.end(); await tick();
});

test('the error stays visible until a fully clean call finishes', async () => {
  assert.match(getStatus().error, /game/);
  assert.ok(getStatus().error && !/Abort/.test(getStatus().error));
  failSrc.clear();
  playClips(['deuce']); await tick(); assert.match(getStatus().error ?? '', /game/); // still there mid-call
  el.end(); await tick();
  assert.equal(getStatus().error, null);
});

test('silent loop restarts if the OS pauses it while no clip is playing', async () => {
  await tick();
  const before = el.played.length;
  el.paused = true; el.l.pause();
  await tick();
  assert.ok(el.played.length > before);
});
