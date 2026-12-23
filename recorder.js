// Camera recorder (portrait 1080x1920 or landscape 1920x1080, 30 fps ≈ 4.5 Mbps ≈ 2 GB/hour, 60 fps ≈ 9 Mbps ≈ 4 GB/hour, held in memory until stop; see docs/video-clips-spec.md): getUserMedia (video + mic) + MediaRecorder + Wake Lock. Browser APIs are injected so it can be tested.
// Sound is always recorded (clips play muted in the app, with sound when saved or shared).
// The mic is always opened too (echo cancellation, noise suppression and auto gain off); if it is refused
// the recording carries on without sound and info.micNotice says so.
import { pickMime } from './recording-timeline.js';
import { DEFAULT_VIDEO, AUDIO_BITRATE, normalizeVideo, buildConstraints, pickUltraWide, assess, bitrateFor, thresholds } from './video-config.js';

// Free-space limits (stop mid-recording / refuse to start) come from thresholds(bitrate): 60 MB / 150 MB at 4.5 Mbps, doubled at 9 Mbps.
const START_TIMEOUT = 6000;   // a camera that never delivers frames must not leave the UI stuck on "recording"

export function errorCode(e) {
  const n = e && e.name;
  if (n === 'NotAllowedError' || n === 'SecurityError') return 'denied';
  if (n === 'NotFoundError' || n === 'OverconstrainedError' || n === 'DevicesNotFoundError') return 'nocamera';
  if (n === 'NotReadableError' || n === 'AbortError') return 'busy';
  return 'failed';
}
export const MESSAGES = {
  denied: 'Camera blocked. Allow it in Settings > Safari (or the app) and try again',
  nocamera: 'No camera found',
  busy: 'Camera is in use by another app',
  unsupported: 'This browser cannot record video',
  lowstorage: 'Not enough free storage to record',
  failed: 'Could not start the camera',
};

const SLICE_MS = 1000;        // MediaRecorder timeslice
const FLUSH_MS = 10_000;      // chunks are handed to the app (to persist) in ~10 s batches, so a page kill loses about that much

export function createRecorder(env = {}) {
  const nav = env.navigator ?? globalThis.navigator;
  const MR = env.MediaRecorder ?? globalThis.MediaRecorder;
  const now = env.now ?? (() => performance.now());
  const wallNow = env.wallNow ?? (() => Date.now()); // epoch ms, for startedAt
  const doc = env.document ?? globalThis.document;
  const every = env.setInterval ?? globalThis.setInterval;
  const stopEvery = env.clearInterval ?? globalThis.clearInterval;
  const later = env.setTimeout ?? globalThis.setTimeout;
  const stopLater = env.clearTimeout ?? globalThis.clearTimeout;
  const listeners = { change: [], interrupt: [], chunk: [] };
  const win = env.window ?? globalThis.window;
  const AC = env.AudioContext ?? globalThis.AudioContext;
  const MS = env.MediaStream ?? globalThis.MediaStream;
  // Sound is recorded through a mixer, so the mic can be closed for a score call (iOS drops a Bluetooth speaker
  // while the mic is open) without stopping the recording. micGen discards a reopen that was overtaken.
  let ctx = null, mixer = null, source = null, sourceStream = null, micGen = 0;
  function closeSource() {
    micGen++;
    try { source?.disconnect(); } catch (_) { /* already gone */ }
    source = null;
    sourceStream?.getAudioTracks().forEach(t => t.stop());
    sourceStream = null;
  }
  // WebKit can leave resume() pending for ever, so never wait on it for long.
  async function resumeMixer() {
    let t;
    await Promise.race([Promise.resolve(ctx.resume()).catch(() => {}), new Promise(r => { t = later(r, 800); })]);
    stopLater(t);
  }
  function openSource(s) { sourceStream = s; source = ctx.createMediaStreamSource(s); source.connect(mixer); }
  function closeMixer() {
    if (!mixer) return;
    closeSource(); mixer = null;
    try { ctx?.close(); } catch (_) { /* closed */ }
    ctx = null;
  }
  // The stream to hand to MediaRecorder. Falls back to the camera stream (mic recorded directly, never paused).
  async function mixed(camera) {
    if (!ctx || !hasMic(camera)) return camera;
    try {
      await resumeMixer();
      if (ctx.state !== 'running') throw new Error('mixer ' + ctx.state);
      mixer = ctx.createMediaStreamDestination();
      openSource(new MS(camera.getAudioTracks()));
      // Constant silence keeps sound frames coming while the mic is closed; without it the sound track has a gap
      // and drifts out of step with the picture.
      const hush = ctx.createConstantSource?.();
      if (hush) { hush.offset.value = 0; hush.connect(mixer); hush.start(); }
      return new MS([...camera.getVideoTracks(), ...mixer.stream.getAudioTracks()]);
    } catch (_) { mixer = null; source = null; sourceStream = null; return camera; }
  }
  let startedAt = 0, seq = 0, previewing = false, pending = [], lastFlush = 0;
  function flush() {
    if (!pending.length) return;
    const blob = new Blob(pending, { type: mime });
    pending = []; lastFlush = now();
    emit('chunk', { id, seq: seq++, blob, size: bytes, durationMs: Math.max(0, now() - t0) });
  }
  let cfg = { ...DEFAULT_VIDEO }, info = null;
  let stream = null, mr = null, chunks = [], bytes = 0, t0 = 0, wake = null, mime = '', timer = null, id = null, finished = null, onDoneResolve = null;

  const emit = (k, v) => listeners[k].forEach(f => f(v));
  const supported = () => !!(nav?.mediaDevices?.getUserMedia && MR && pickMime(MR) !== null);

  async function lock() {
    try { wake = await nav.wakeLock?.request('screen'); } catch (_) { wake = null; }
  }
  const onVisible = () => {
    if (!mr) return;
    if (doc.visibilityState === 'visible') { if (!wake || wake.released) lock(); }
    else interrupt('background');
  };
  const onHide = () => { if (mr) interrupt('background'); };
  function interrupt(reason) { emit('interrupt', reason); }

  function release() {
    stopEvery(timer); timer = null;
    closeMixer();
    doc?.removeEventListener?.('visibilitychange', onVisible);
    win?.removeEventListener?.('pagehide', onHide);
    stream?.getTracks().forEach(t => t.stop());
    try { wake?.release?.(); } catch (_) { /* already released */ }
    stream = null; wake = null; mr = null; previewing = false;
  }

  const gum = c => nav.mediaDevices.getUserMedia(c);
  const hasMic = s => !!s?.getAudioTracks?.().some(t => t.readyState !== 'ended');
  let micNotice = '';
  // Open camera (and mic when asked). A refused or missing mic must never block recording: retry with video only.
  async function open(deviceId) {
    const supported = nav.mediaDevices.getSupportedConstraints?.();
    const c = buildConstraints(cfg, deviceId, supported);
    if (!c.audio) return gum(c);
    try { return await gum(c); }
    catch (_) { micNotice = 'Microphone not available, recording without sound'; return gum({ ...c, audio: false }); }
  }
  // Open the camera for the current settings. Ultra wide needs camera permission before enumerateDevices() shows
  // labels, so: open the default back camera, look for the ultra wide, and reopen with its deviceId if found.
  async function acquire() {
    const fail = code => Object.assign(new Error(MESSAGES[code]), { code });
    let s, lensNotice = ''; micNotice = '';
    try { s = await open(); } catch (e) { throw fail(errorCode(e)); }
    if (cfg.lens === 'ultra') {
      let devices = []; try { devices = await nav.mediaDevices.enumerateDevices(); } catch (_) { /* no labels */ }
      const u = pickUltraWide(devices);
      const cur = s.getVideoTracks()[0]?.getSettings?.().deviceId;
      if (!u) lensNotice = 'Ultra wide not available, using Wide';
      else if (u.deviceId !== cur) {
        s.getTracks().forEach(t => t.stop());
        try { s = await open(u.deviceId); }
        catch (_) {
          lensNotice = 'Ultra wide could not start, using Wide';
          try { s = await open(); } catch (e) { throw fail(errorCode(e)); }
        }
      }
    }
    const track = s.getVideoTracks()[0];
    if (cfg.fps === 60 && (track?.getSettings?.().frameRate ?? 60) < 58) {
      try { await track.applyConstraints({ frameRate: { exact: 60 } }); } catch (_) { /* stays at what the camera gave */ }
    }
    if (!hasMic(s) && !micNotice) micNotice = 'Microphone not available, recording without sound';
    info = { ...assess(cfg, track?.getSettings?.() ?? {}), lensNotice, micNotice };
    return s;
  }
  const limits = () => thresholds(bitrateFor(cfg.fps));

  async function freeBytes() {
    try { const e = await nav.storage?.estimate?.(); return e && e.quota ? e.quota - (e.usage ?? 0) : Infinity; } catch (_) { return Infinity; }
  }

  return {
    supported,
    get active() { return !!mr; },
    get stream() { return stream; },
    get mime() { return mime; },
    // True when the live stream carries a microphone track: what the recording actually contains.
    get hasAudio() { return !!mixer || hasMic(stream); },
    get previewing() { return previewing; },
    // Applies to the next recording (or preview). What was actually obtained is in `info` after preview()/start().
    configure(v) { cfg = normalizeVideo(v); },
    get config() { return cfg; },
    get info() { return info; },
    get bitrate() { return bitrateFor(info?.fps ?? cfg.fps); },
    // Camera on, not recording: for framing. Needs a tap. start() reuses this stream.
    async preview() {
      if (stream) return stream;
      const fail = code => Object.assign(new Error(MESSAGES[code]), { code });
      if (!supported()) throw fail('unsupported');
      if ((await freeBytes()) < limits().refuse) throw fail('lowstorage');
      stream = await acquire();
      previewing = true; return stream;
    },
    discardPreview() { if (previewing && !mr) { stream?.getTracks().forEach(t => t.stop()); stream = null; previewing = false; } },
    // Epoch ms (Date.now) of the moment recording began, the same instant as elapsedMs() = 0. 0 before the first start.
    get startedAt() { return startedAt; },
    get id() { return id; },
    get bytes() { return bytes; },
    elapsedMs: () => (mr ? Math.max(0, now() - t0) : 0),
    on(k, f) { listeners[k].push(f); },

    // Must be called from a tap. Throws an Error whose .code is a key of MESSAGES.
    async start() {
      if (mr) return id;
      const fail = code => Object.assign(new Error(MESSAGES[code]), { code });
      if (!supported()) throw fail('unsupported');
      // Made before the first await: iOS only lets audio start from inside the tap.
      closeMixer();
      try { ctx = AC ? new AC() : null; ctx?.resume?.()?.catch?.(() => {}); } catch (_) { ctx = null; }
      try {
        if ((await freeBytes()) < limits().refuse) throw fail('lowstorage');
        if (!stream) stream = await acquire();
      } catch (e) { try { ctx?.close(); } catch (_) { /* closed */ } ctx = null; throw e; }
      previewing = false;
      const audio = hasMic(stream);
      mime = pickMime(MR, audio);
      const opts = { videoBitsPerSecond: bitrateFor(info?.fps ?? cfg.fps) }; if (audio) opts.audioBitsPerSecond = AUDIO_BITRATE;
      const input = audio ? await mixed(stream) : stream;
      try { mr = mime ? new MR(input, { mimeType: mime, ...opts }) : new MR(input); }
      catch (_) { release(); throw fail('failed'); }
      chunks = []; pending = []; bytes = 0; seq = 0; lastFlush = now(); id = `rec-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
      finished = new Promise(r => { onDoneResolve = r; });
      mr.ondataavailable = ev => { if (ev.data && ev.data.size) { chunks.push(ev.data); pending.push(ev.data); bytes += ev.data.size; if (now() - lastFlush >= FLUSH_MS) flush(); } };
      mr.onerror = () => interrupt('error');
      mr.onstop = () => {
        flush();
        const durationMs = Math.max(0, now() - t0);
        const type = mr?.mimeType || mime || 'video/mp4';
        const blob = new Blob(chunks, { type });
        const result = { id, mime: type, blob, durationMs, size: blob.size };
        chunks = []; release(); emit('change', false); onDoneResolve(result);
      };
      stream.getVideoTracks()[0]?.addEventListener('ended', () => interrupt('ended'));
      t0 = now();
      let wait;
      try {
        await Promise.race([
          new Promise(res => { mr.onstart = res; mr.start(SLICE_MS); }),
          new Promise((_, rej) => { wait = later(() => rej(new Error('start timeout')), START_TIMEOUT); }),
        ]);
      } catch (_) { stopLater(wait); const m = mr; release(); try { if (m.state !== 'inactive') { m.onstop = null; m.stop(); } } catch (__) { /* gone */ } throw fail('failed'); }
      stopLater(wait);
      t0 = now(); startedAt = wallNow(); // same instant: the video's time 0 is this wall-clock time
      await lock();
      doc?.addEventListener?.('visibilitychange', onVisible);
      win?.addEventListener?.('pagehide', onHide);
      timer = every(async () => { if ((await freeBytes()) - bytes < limits().stop) interrupt('lowstorage'); }, 10_000);
      emit('change', true);
      return id;
    },

    get micGate() { return !!mixer; },
    // Close the mic for a score call. The camera and the recording carry on (that stretch is silent).
    // Returns false when there is nothing to pause: not recording, no sound, or no mixer.
    pauseMic() {
      if (!mr || !mixer) return false;
      closeSource();
      return true;
    },
    // Reopen the mic after the call. Resolves true when sound is being recorded again.
    async resumeMic() {
      if (!mr || !mixer) return false;
      if (source) return true;
      const gen = micGen;
      let s;
      try { s = await gum({ audio: buildConstraints(cfg, undefined, nav.mediaDevices.getSupportedConstraints?.()).audio, video: false }); }
      catch (_) { return false; }
      if (gen !== micGen || !mixer) { s.getTracks().forEach(t => t.stop()); return false; }
      openSource(s);
      try { if (ctx.state !== 'running') await resumeMixer(); } catch (_) { /* reported by the clip itself */ }
      return true;
    },

    // Resolves with {id, mime, blob, durationMs, size}, or null if nothing was recording.
    stop() {
      if (!mr) return Promise.resolve(null);
      if (mr.state !== 'inactive') mr.stop(); else mr.onstop();
      return finished;
    },
    // Video so far, for review while recording continues. requestData() flushes the pending chunk without
    // stopping the capture; chunks stay in memory and stop() still returns all of them.
    async snapshot() {
      const m = mr; if (!m) return null;
      if (m.state === 'recording') {
        await new Promise(res => {
          const prev = m.ondataavailable, to = later(res, 1500);
          m.ondataavailable = ev => { m.ondataavailable = prev; stopLater(to); prev(ev); res(); };
          try { m.requestData(); } catch (_) { m.ondataavailable = prev; stopLater(to); res(); }
        });
      }
      const type = m.mimeType || mime || 'video/mp4';
      return { id, mime: type, blob: new Blob(chunks, { type }), durationMs: Math.max(0, now() - t0), size: bytes };
    },
    // Stop and throw the video away.
    async cancel() { await this.stop(); },
  };
}
