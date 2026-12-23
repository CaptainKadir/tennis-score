// Temporary test page (mictest.html): does closing the mic for each score call bring the Bluetooth speaker back,
// while the camera keeps recording? Not part of the tennis app.

// One score call: close mic, wait, play, reopen. Every step is reported with its time; none can throw or hang.
export function createCaller({ closeMic, wait, play, openMic, report, now = () => performance.now(), limitMs = 8000 }) {
  let busy = false;
  async function step(name, fn) {
    const t = now(); let timer;
    try {
      await Promise.race([fn(), new Promise((_, no) => { timer = setTimeout(() => no(new Error('timed out')), limitMs); })]);
      report(`${name} ok (${Math.round(now() - t)} ms)`);
    } catch (e) { report(`${name} FAILED: ${e?.message || e}`); }
    finally { clearTimeout(timer); }
  }
  return async function call(delayMs) {
    if (busy) return false;
    busy = true;
    await step('close mic', closeMic);
    await wait(delayMs);
    await step('play call', play);
    await step('reopen mic', openMic);
    busy = false;
    return true;
  };
}

async function main() {
  const $ = id => document.getElementById(id);
  const { startAudio } = await import('./audio.js'); // same keep-alive loop and remote buttons as the app
  const t0 = performance.now();
  const report = m => { $('log').textContent += `${((performance.now() - t0) / 1000).toFixed(1)}s  ${m}\n`; };
  let cam, mic, source, ctx, dest, recorder, chunks = [];
  const voice = new Audio();

  async function openMic() {
    mic = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false } });
    source = ctx.createMediaStreamSource(mic); source.connect(dest);
    if (ctx.state !== 'running') { report('audio mixer was ' + ctx.state); await ctx.resume(); }
  }
  async function closeMic() {
    source?.disconnect(); source = null;
    mic?.getTracks().forEach(t => t.stop()); mic = null;
  }
  const playOne = id => new Promise((ok, no) => {
    voice.onended = ok; voice.onerror = () => no(new Error('could not load ' + id));
    voice.src = `clips/bf_emma/${id}.m4a`; voice.play().catch(no);
  });
  const call = createCaller({
    closeMic, openMic, report,
    wait: ms => new Promise(r => setTimeout(r, ms)),
    play: async () => { for (const id of ['thirty', 'fifteen']) await playOne(id); },
  });
  const point = from => { if (!recorder) return; report(`point (${from})`); call(Number($('delay').value)); };

  async function start() {
    $('start').disabled = true; $('log').textContent = '';
    try {
      // Unlock the call player and the mixer while still inside the tap.
      ctx = new AudioContext(); dest = ctx.createMediaStreamDestination(); ctx.resume();
      voice.src = 'clips/bf_emma/ready.m4a'; voice.muted = true;
      voice.play().then(() => { voice.pause(); voice.muted = false; }).catch(() => { voice.muted = false; });
      startAudio({ p1: () => point('remote'), p2: () => point('remote'), undo: () => report('remote pause pressed') });
      cam = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment', width: { ideal: 1080 }, height: { ideal: 1920 } } });
      const track = cam.getVideoTracks()[0];
      for (const e of ['mute', 'unmute', 'ended']) track.addEventListener(e, () => report('camera ' + e));
      $('view').srcObject = cam; $('view').play().catch(() => {});
      await openMic();
      const type = ['video/mp4', 'video/webm'].find(t => MediaRecorder.isTypeSupported(t));
      recorder = new MediaRecorder(new MediaStream([track, ...dest.stream.getAudioTracks()]), type ? { mimeType: type } : {});
      chunks = [];
      recorder.ondataavailable = e => { if (e.data.size) chunks.push(e.data); };
      recorder.onerror = e => report('recorder error ' + (e.error?.message || ''));
      recorder.onstop = finish;
      recorder.start(1000);
      report('recording'); $('point').disabled = $('stop').disabled = false; $('clip').hidden = $('save').hidden = true;
    } catch (e) { report('start FAILED: ' + (e?.message || e)); $('start').disabled = false; }
  }
  async function finish() {
    const blob = new Blob(chunks, { type: recorder.mimeType || 'video/mp4' });
    recorder = null; await closeMic(); cam.getTracks().forEach(t => t.stop()); ctx.close();
    report(`stopped, clip ${(blob.size / 1e6).toFixed(1)} MB`);
    $('clip').src = URL.createObjectURL(blob); $('clip').hidden = false;
    const file = new File([blob], blob.type.includes('mp4') ? 'mictest.mp4' : 'mictest.webm', { type: blob.type });
    $('save').hidden = !navigator.canShare?.({ files: [file] });
    $('save').onclick = () => navigator.share({ files: [file] }).catch(() => {});
    $('start').disabled = false; $('point').disabled = $('stop').disabled = true;
  }
  $('start').onclick = start;
  $('point').onclick = () => point('screen');
  $('stop').onclick = () => recorder?.stop();
  $('copy').onclick = () => navigator.clipboard.writeText($('log').textContent).catch(() => {});
}

if (typeof document !== 'undefined') main();
