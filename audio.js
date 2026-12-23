// Browser audio layer: silent keep-alive loop, clip sequencing, Media Session, wake lock.
// Touches browser globals only inside functions so it can be unit-tested with fakes.

export const PLAYBACK_MODE = 'swap'; // 'swap' | 'separate' (see design doc)

const listeners = [];
let status = { audio: 'paused', wake: false, error: null };
let loopEl = null;     // silent loop; also plays clips in 'swap' mode
let voiceEl = null;    // clip element in 'separate' mode
let silentUrl = null;
let queue = [];
let token = 0;
let wake = null;
let started = false;
let voiceFolder = 'bf_emma';

export function setVoice(id) { voiceFolder = id; }

// While recording, the app closes the mic for each call so a Bluetooth speaker can play it (see recorder.pauseMic).
// before() may return a promise to wait on before the first clip; after() runs when the call has finished.
let gate = null;
export function setCallGate(g) { gate = g; }

function emit(patch) {
  status = { ...status, ...patch };
  for (const cb of listeners) cb(status);
}
export function onStatus(cb) { listeners.push(cb); cb(status); }
export function getStatus() { return status; }

// Keep-alive loop: 16-bit PCM of +-1 LSB noise (about -90 dBFS). Not digital zero, so the OS still sees a live
// stream, but far below hearing. (An 8-bit 128/129 pattern was a steady 4 kHz tone at -42 dBFS: an audible beep.)
export function silentWavBytes(seconds = 2, rate = 8000) {
  const n = seconds * rate, buf = new ArrayBuffer(44 + n * 2), v = new DataView(buf);
  const w = (o, s) => [...s].forEach((c, i) => v.setUint8(o + i, c.charCodeAt(0)));
  w(0, 'RIFF'); v.setUint32(4, 36 + n * 2, true); w(8, 'WAVE'); w(12, 'fmt ');
  v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
  v.setUint32(24, rate, true); v.setUint32(28, rate * 2, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true);
  w(36, 'data'); v.setUint32(40, n * 2, true);
  let seed = 12345;                                   // fixed seed: same file every time
  for (let i = 0; i < n; i++) {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    v.setInt16(44 + i * 2, (seed >>> 29) % 3 - 1, true); // -1, 0 or +1
  }
  return buf;
}

function makeSilentWav() {
  return URL.createObjectURL(new Blob([silentWavBytes()], { type: 'audio/wav' }));
}

function resumeSilence() {
  loopEl.loop = true;
  loopEl.src = silentUrl;
  loopEl.play().catch(e => emit({ audio: 'error', error: 'resume: ' + e }));
}

let playingClip = false;
let callError = false;

function finishCall() {
  playingClip = false;
  gate?.after();
  if (!callError && status.error) emit({ error: null }); // only a fully clean call clears an error
  if (PLAYBACK_MODE === 'swap') resumeSilence();
}

function next(t) {
  if (t !== token) return;
  const id = queue.shift();
  if (id === undefined) { finishCall(); return; }
  playingClip = true;
  const el = PLAYBACK_MODE === 'swap' ? loopEl : voiceEl;
  if (PLAYBACK_MODE === 'swap') el.loop = false;
  let handled = false;                       // advance at most once per clip
  const advance = () => { if (handled || t !== token) return; handled = true; next(t); };
  const fail = msg => { if (t !== token) return; callError = true; emit({ audio: 'error', error: msg }); advance(); };
  el.onended = advance;
  el.onerror = () => fail(`clip failed: ${id}`);
  el.src = `clips/${voiceFolder}/${id}.m4a`;
  el.play().catch(e => { if (e && e.name === 'AbortError') return; fail(`play ${id}: ${e}`); });
}

// Cancels whatever is playing or queued and plays these clips in order.
export function playClips(ids) {
  if (!started) return;
  token += 1;
  callError = false;
  queue = [...ids];
  const t = token, wait = gate?.before();
  if (wait) wait.then(() => next(t), () => next(t)); else next(t);
}

async function acquireWake() {
  try {
    wake = await navigator.wakeLock.request('screen');
    emit({ wake: true });
    wake.addEventListener('release', () => emit({ wake: false }));
  } catch (e) { emit({ wake: false }); }
}

export async function startAudio(handlers) {
  if (started) return;
  started = true;
  silentUrl = makeSilentWav();
  loopEl = new Audio();
  voiceEl = new Audio();
  loopEl.addEventListener('pause', () => {
    emit({ audio: 'paused' });
    if (!playingClip) loopEl.play().catch(e => emit({ error: 'restart loop: ' + e })); // OS paused the keep-alive loop
  });
  loopEl.addEventListener('play', () => emit({ audio: 'playing' }));
  loopEl.src = silentUrl;
  loopEl.loop = true;
  try { await loopEl.play(); emit({ audio: 'playing', error: null }); }
  catch (e) { if (e && e.name !== 'AbortError') emit({ audio: 'error', error: 'start: ' + e }); }
  await acquireWake();
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState !== 'visible') return;
    if (!wake || wake.released) acquireWake();
    if (loopEl.paused && !playingClip) loopEl.play().catch(() => {});
  });
  if ('mediaSession' in navigator) {
    const ms = navigator.mediaSession;
    ms.metadata = new MediaMetadata({ title: 'Prev = P1 | Next = P2 | Pause 2x = undo', artist: 'Tennis score' });
    const h = (action, fn) => { try { ms.setActionHandler(action, fn); } catch (_) { /* unsupported */ } };
    h('previoustrack', handlers.p1);
    h('seekbackward', handlers.p1);
    h('nexttrack', handlers.p2);
    h('seekforward', handlers.p2);
    const undo = () => { handlers.undo(); ms.playbackState = 'playing'; if (loopEl.paused) loopEl.play().catch(() => {}); };
    h('pause', undo);
    h('play', undo);
    ms.playbackState = 'playing';
  }
}
