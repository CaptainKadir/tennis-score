import { createPreviewZoom } from './preview-zoom.js';
import { newMatch, scorePoint, undoPoint, editMatch, defaultSettings } from './engine.js';
import { callFor, undoCallFor, repeatCallFor } from './calls.js';
import { saveMatch, loadMatch, clearMatch, resumeKind } from './storage.js';
import { displayModel } from './display.js';
import { nowPlaying } from './nowplaying.js';
import { pickTarget, locate, addStar, routePress, starredNowPlaying } from './press-action.js';
import { startAudio, playClips, onStatus, setVoice, setCallGate } from './audio.js';
import { VOICE_OPTIONS } from './voices.js';
import { NAME_OPTIONS, DEFAULT_NAMES, nameLabel, validNames } from './names.js';
import { loadPrefs, savePrefs } from './prefs.js';
import { MODELS, loadAiKey, saveAiKey, clearAiKey } from './ai-assist.js';
import { elapsedMs, pauseClock, resumeClock, reopenClock } from './clock.js';
import { rematchSettings } from './rematch.js';
import { createPressGuard } from './guard.js';
import { computeStats, detailModel } from './stats.js';
import { bumpBackup, resetBackup, shouldRemind, loadBackup } from './backup.js';
import { parseSets, pointsFromLabels, pointLabels, POINT_LABELS } from './editor.js';
import { VERSION } from './version.js';
import { captureFields, captureWarning } from './capture-info.js';
import { createRecorder, MESSAGES } from './recorder.js';
import { liveDetail } from './live.js';
import { createVideoStore } from './video-store.js';
import { addPoint, trimToHistory, clipTime, formatBytes, scoreLabel } from './recording-timeline.js';
import { pointTags } from './tags.js';
import { storageStatus, oldestPlan } from './video-policy.js';
import { bitrateFor, gbPerHour, fpsHint } from './video-config.js';
import { createClipViewer } from './clip-viewer.js';
import { createCameraOnly } from './camera-only.js';
import { metaBytes } from './angles.js';
import { calibFor, makeCalib } from './calibration.js';
import { makeCourt } from './court-homography.js';
import { createOverlay } from './court-ui.js';
import { openCalibration } from './calibrate-ui.js';
import { isDone } from './video-store.js';
import { makeEntry, addEntry, loadHistory, deleteEntry, exportHistory, importHistory, formatDuration, summaryText } from './history.js';

const $ = id => document.getElementById(id);
const previewZoom = createPreviewZoom($('recPreview'));
let match = null;
let prefs = loadPrefs(localStorage);
let lastPts = ['', ''];
const recorder = createRecorder();
recorder.configure(prefs.video);
const videos = createVideoStore();
let matchHasVideo = false;     // this match has (or had) a recording: shows Review clips
let timeline = [];            // clips for the recording(s) of the running match
let saving = Promise.resolve(); // video saves and patches run one at a time
const quiet = p => p.catch(() => {});

// ---------- helpers ----------
function toast(msg) {
  const t = $('toast'); t.textContent = msg; t.classList.add('show');
  clearTimeout(toast.t); toast.t = setTimeout(() => t.classList.remove('show'), 1800);
}
async function share(text) {
  if (navigator.share) { try { await navigator.share({ text }); } catch (_) { /* cancelled */ } return; }
  try { await navigator.clipboard.writeText(text); toast('Copied to clipboard'); } catch (_) { toast(text); }
}
// While recording, close the mic for each score call so a Bluetooth speaker plays it. The pause gives iOS
// time to hand the audio back to the speaker.
const SPEAKER_SWITCH_MS = 1000;
setCallGate({
  before: () => (recorder.pauseMic() ? new Promise(r => setTimeout(r, SPEAKER_SWITCH_MS)) : null),
  after: () => { if (recorder.active) recorder.resumeMic().then(ok => { if (!ok && recorder.active) toast('Microphone did not come back. Stop and start recording to get sound again'); }, () => {}); },
});
const speak = ids => { if (prefs.voice) playClips(ids); };
function applyTheme() {
  document.documentElement.dataset.theme = prefs.theme;
  const dark = prefs.theme === 'dark' || (prefs.theme === 'auto' && matchMedia('(prefers-color-scheme: dark)').matches);
  document.querySelector('meta[name="theme-color"]').content = dark ? '#0d1210' : '#f3f5f2';
}

// ---------- match screen ----------
function render() {
  const d = displayModel(match);
  for (const i of [0, 1]) {
    const row = $('row' + i);
    row.className = `row side${i}${d.server === i && !d.banner ? ' serving' : ''}`;
    row.querySelector('.name').textContent = d.names[i];
    const setsEl = row.querySelector('.sets');
    setsEl.textContent = d.sets.map(s => s[i]).join(' ');
    setsEl.dataset.n = String(d.sets.length);
    row.querySelector('.games').textContent = d.games[i];
    const pts = row.querySelector('.pts');
    pts.textContent = d.points[i];
    if (lastPts[i] !== d.points[i]) { pts.classList.remove('pop'); void pts.offsetWidth; pts.classList.add('pop'); }
  }
  lastPts = [...d.points];
  $('tbBadge').hidden = !d.tiebreak;
  $('banner').textContent = d.banner;
  const who = d.serverPartner ? `${d.serving}, partner ${d.serverPartner}` : d.serving;
  $('serve').textContent = d.banner ? '' : `${who} serves from the ${d.serveSide}`;
  $('p1').querySelector('span').textContent = d.names[0];
  $('p2').querySelector('span').textContent = d.names[1];
  $('pointButtons').hidden = match.winner !== null;
  $('endActions').hidden = match.winner === null;
  $('editScore').hidden = match.winner !== null;
  tickClock();
  updateRecUI();
  updateNowPlaying();
}

// Live score as the Now Playing title (Apple Watch, lock screen). audio.js owns the controls; this only sets the text.
let lastNowPlaying = '';
let flashUntil = 0;       // while set, the Now Playing artist line shows a short confirmation (e.g. "★ Point 4 starred")
function updateNowPlaying() {
  if (!('mediaSession' in navigator) || typeof MediaMetadata === 'undefined' || !match || Date.now() < flashUntil) return;
  const r = nowPlaying(displayModel(match)), key = r.title + '|' + r.artist;
  if (key === lastNowPlaying) return;
  lastNowPlaying = key;
  try { navigator.mediaSession.metadata = new MediaMetadata({ title: r.title, artist: r.artist }); } catch (_) { /* unsupported */ }
}

function tickClock() {
  const c = $('clock');
  if (!match || match.startedAt == null) { c.hidden = true; return; }
  c.hidden = false;
  const paused = match.pausedAt != null && match.finishedAt == null;
  c.textContent = (paused ? 'Paused ' : '') + formatDuration(elapsedMs(match, Date.now()) / 1000);
  c.classList.toggle('paused', paused);
  c.disabled = match.finishedAt != null;
  c.setAttribute('aria-label', paused ? 'Match time, paused. Tap to resume' : 'Match time, tap to pause');
}
$('clock').onclick = () => {
  if (!match || match.finishedAt != null) return;
  match = match.pausedAt != null ? resumeClock(match, Date.now()) : pauseClock(match, Date.now());
  saveMatch(localStorage, match);
  tickClock();
};
setInterval(tickClock, 1000);

function point(side) {
  if (!match || match.winner !== null || ed.open) return; // a point mid-edit would be overwritten by Save
  if (match.pausedAt != null) match = resumeClock(match, Date.now()); // scoring a point restarts the clock
  const before = match;
  match = scorePoint(match, side);
  if (recorder.active) {
    timeline = addPoint(timeline, { rec: recorder.id, h: match.history.length, endMs: recorder.elapsedMs(), winner: side, label: scoreLabel(displayModel(match), side), pid: `${recorder.id}-${match.history.length}-${Date.now().toString(36)}`, ...pointTags(before, side) });
    persistEntries();
  }
  if (match.winner !== null) {
    const finishedAt = Date.now();
    match = { ...match, finishedAt };
    const entry = makeEntry(match, finishedAt);
    addEntry(localStorage, entry);
    bumpBackup(localStorage, 1);
    match.historyId = entry.id;
    finishVideo(entry.id);
  }
  saveMatch(localStorage, match);
  speak(callFor(match));
  render();
}

function undo() {
  if (!match || match.history.length === 0) return;
  if (match.historyId) { deleteEntry(localStorage, match.historyId); bumpBackup(localStorage, -1); }
  const finishedAt = match.finishedAt;
  match = reopenClock(undoPoint(match), finishedAt, Date.now());
  trimVideo(match);
  saveMatch(localStorage, match);
  speak(undoCallFor(match));
  render();
}

// Headset / Watch Play/Pause (Apple Watch Double Tap). Twice within 2 s undoes (if enabled).
// A single press stars the last point's clip (prefs.pressAction 'star', default) or repeats the score ('repeat').
// The star waits out the double-press window so a double press that undoes never stars the point it removes;
// with no clip to star the score is repeated at once, so the button is never dead.
const pressGuard = createPressGuard(2000);
let starTimer = null;
async function starTarget() {
  let metas = []; try { metas = await videos.listMeta(); } catch (_) { /* no IndexedDB */ }
  return { metas, target: pickTarget({ timeline, metas, matchKey: match.startedAt }) };
}
function flashNowPlaying(text) {
  toast(text);
  if (!('mediaSession' in navigator) || typeof MediaMetadata === 'undefined' || !match) return;
  const r = starredNowPlaying(nowPlaying(displayModel(match)), Number(text.match(/\d+/)?.[0]));
  flashUntil = Date.now() + 3000;
  try { navigator.mediaSession.metadata = new MediaMetadata({ title: r.title, artist: text }); } catch (_) { /* unsupported */ }
  setTimeout(() => { flashUntil = 0; lastNowPlaying = ''; updateNowPlaying(); }, 3100);
}
async function starPoint(pid) {
  const { metas } = await starTarget();
  const loc = locate(timeline, metas, pid);
  if (!loc) return;   // undone while waiting
  queue(async () => { const cur = (await videos.listMeta()).find(x => x.id === loc.rec); await videos.patch(loc.rec, { stars: addStar(cur?.stars, pid) }); }, () => toast('Could not star the point'));
  flashNowPlaying(`★ Point ${loc.n} starred`);
}
async function headsetPress() {
  if (!match) return;
  if (prefs.headsetUndo && pressGuard.press(Date.now())) { clearTimeout(starTimer); starTimer = null; undo(); return; }
  if (prefs.pressAction !== 'star') { speak(repeatCallFor(match)); return; }
  const { target } = await starTarget();
  if (routePress('star', target) !== 'star') { speak(repeatCallFor(match)); return; }
  const pid = target.pid;
  clearTimeout(starTimer);
  starTimer = setTimeout(() => { starTimer = null; starPoint(pid); }, prefs.headsetUndo ? 2000 : 0);
}

function begin(m, fresh) {
  match = fresh ? { ...m, startedAt: Date.now() } : m;
  timeline = []; matchHasVideo = false; recNotice = ''; if (fresh) flag.clear();
  quiet(videos.listMeta().then(all => { matchHasVideo = all.some(x => x.matchKey === match.startedAt); updateRecUI(); }));
  // must run inside the tap. audio.js sets its static title once the loop starts, so re-apply the live score after.
  Promise.resolve(startAudio({ p1: () => point(0), p2: () => point(1), undo: headsetPress })).then(() => { lastNowPlaying = ''; updateNowPlaying(); }, () => {});
  $('setup').hidden = true; $('match').hidden = false;
  lastPts = ['', ''];
  render();
  speak(['ready']);
}

// ---------- setup screen ----------
for (const id of ['name0', 'name1']) {
  for (const o of NAME_OPTIONS) $(id).add(new Option(o.label, o.id));
}
$('name0').value = DEFAULT_NAMES[0]; $('name1').value = DEFAULT_NAMES[1];
function syncServerChoices() {
  const keep = $('firstServer').value || '0';
  $('firstServer').replaceChildren(
    new Option($('name0').selectedOptions[0].text, '0'), new Option($('name1').selectedOptions[0].text, '1'));
  $('firstServer').value = keep;
}
function onNameChange(changed, other) {
  if ($(changed).value === $(other).value) {
    $(other).value = NAME_OPTIONS.find(o => o.id !== $(changed).value).id;
  }
  syncServerChoices();
}
$('name0').onchange = () => onNameChange('name0', 'name1');
$('name1').onchange = () => onNameChange('name1', 'name0');
syncServerChoices();

function readSettings() {
  return {
    ...defaultSettings,
    format: $('format').value, noAd: $('noAd').value === 'true', sets: Number($('sets').value),
    finalSet: $('finalSet').value, firstServer: Number($('firstServer').value),
    names: [$('name0').value, $('name1').value],
  };
}
$('start').onclick = () => {
  const s = readSettings();
  if (!validNames(s.names[0], s.names[1])) { toast('Pick two different players'); return; }
  begin(newMatch(s), true);
};
const saved = loadMatch(localStorage);
const kind = resumeKind(saved, Date.now());
$('resume').hidden = kind !== 'resume';
$('reopen').hidden = kind !== 'reopen';
$('resume').onclick = () => { begin(saved, false); offerRecordingResume(); };
$('reopen').onclick = () => begin(saved, false);
// Camera only: this phone is the second angle. Its own recorder (the match recorder's handlers assume a running match).
const camOnly = createCameraOnly({ recorder: createRecorder(), videos, getVideo: () => prefs.video, toast, formatBytes });
$('camOnlyBtn').hidden = !camOnly.supported();
$('camOnlyBtn').onclick = () => camOnly.open();

$('p1').onclick = () => point(0);
$('p2').onclick = () => point(1);
$('undo').onclick = undo;
async function endMatch() {
  const early = match && match.winner === null;
  if (early && !confirm('End this match without finishing? Any video of it is deleted.')) return;
  if (early) {
    flag.clear();
    await quiet(recorder.cancel());
    await quiet(saving); await quiet(videos.removeByMatch(match.startedAt));
  }
  clearMatch(localStorage); location.reload();
}
$('rematch').onclick = () => begin(newMatch(rematchSettings(match)), true);
$('newMatch').onclick = endMatch;
$('again').onclick = endMatch;
$('share').onclick = () => { const e = loadHistory(localStorage).find(x => x.id === match.historyId); if (e) share(summaryText(e)); };
// ---------- video recording ----------
const REC_FLAG = 'tennis-recording-v1'; // match key while a recording is open; survives a killed page
let lowResNote = '';                     // stays on screen while recording when the camera gave less than 1080p
let recNotice = '';                      // visible state after an unexpected stop
const flag = { set: k => { try { localStorage.setItem(REC_FLAG, String(k)); } catch (_) { /* private mode */ } }, get: () => { try { return localStorage.getItem(REC_FLAG); } catch (_) { return null; } }, clear: () => { try { localStorage.removeItem(REC_FLAG); } catch (_) { /* ignore */ } } };
const queue = (fn, onErr) => { saving = saving.then(fn).catch(e => { onErr?.(e); }); return saving; };
async function storageNow() {
  try { return storageStatus(await navigator.storage?.estimate?.(), recorder.bitrate); } catch (_) { return storageStatus(null); }
}
const freeText = st => st.free == null ? '' : `${formatBytes(st.free)} free${st.level === 'ok' ? '' : st.level === 'critical' ? '. Too little to record: free up space in Settings' : '. Low: free up space in Settings'}`;

function updateRecUI() {
  const row = $('recRow');
  row.hidden = !recorder.supported() || !match || (match.winner !== null && !recorder.active);
  row.classList.toggle('on', recorder.active);
  const t = clipTime(recorder.elapsedMs());
  $('recLabel').textContent = recorder.active ? `Recording ${t} · Stop` : recNotice ? 'Record again' : 'Record video';
  $('recBtn').setAttribute('aria-label', recorder.active ? 'Stop recording video' : 'Record video of this match');
  $('recPreview').hidden = !recorder.active;
  if (!recorder.active) previewZoom.close();
  const recShown = recorder.active ? lowResNote : recNotice;
  $('recNote').hidden = !recShown; $('recNote').textContent = recShown;
  $('reviewBtn').hidden = row.hidden || !(recorder.active || matchHasVideo);
  $('recBadge').hidden = !recorder.active; $('recBadge').textContent = t;
  paintVideoSettings();
}
// Settings > Video: applies to the next recording, so the controls are locked while one is running.
function paintVideoSettings() {
  const v = prefs.video, lock = recorder.active;
  for (const [id, val] of [['vOrient', v.orientation], ['vLens', v.lens], ['vFps', String(v.fps)]]) { $(id).value = val; $(id).disabled = lock; }
  const gb = gbPerHour(bitrateFor(v.fps)).toFixed(1).replace('.0', '');
  $('vHint').textContent = `${lock ? 'Locked while recording: stop the recording to change these. ' : 'Changes apply to the next recording. '}About ${gb} GB per hour.${v.fps === 60 ? ` ${fpsHint(60)}.` : ''}`;
  $('recPreview').classList.toggle('portrait', (recorder.info ? recorder.info.height > recorder.info.width : v.orientation === 'portrait'));
}
function setVideoPref(k, val) { prefs = { ...prefs, video: { ...prefs.video, [k]: val } }; savePrefs(localStorage, prefs); recorder.configure(prefs.video); paintVideoSettings(); }
$('vOrient').onchange = () => setVideoPref('orientation', $('vOrient').value);
$('vLens').onchange = () => setVideoPref('lens', $('vLens').value);
$('vSuggest').value = String(prefs.lineSuggest);
$('vSuggest').onchange = () => { prefs = { ...prefs, lineSuggest: $('vSuggest').value === 'true' }; savePrefs(localStorage, prefs); };
$('vFps').onchange = () => setVideoPref('fps', Number($('vFps').value));
$('reviewBtn').onclick = () => { if (match) openDetail(null, true); };
setInterval(() => { if (recorder.active) updateRecUI(); }, 1000);
recorder.on('change', on => {
  const p = $('recPreview');
  if (on) { p.srcObject = recorder.stream; p.play().catch(() => {}); } else p.srcObject = null;
  updateRecUI();
});
// Every ~10 s the recorder hands over a chunk: persist it so a killed page keeps almost everything.
recorder.on('chunk', ch => queue(() => videos.appendChunk(ch.id, ch.seq, ch.blob, { size: ch.size, durationMs: ch.durationMs }),
  () => { if (recorder.active) interrupted('lowstorage'); }));
const persistEntries = () => { const rec = recorder.id, es = timeline.filter(e => e.rec === rec); queue(() => videos.patch(rec, { entries: es })); };

// Stop the camera and keep the video if any point was scored on it. Never throws: scoring must carry on.
function stopAndSave(historyId = null, notice = '', keepFlag = false) {
  const matchKey = match.startedAt;
  const stopped = recorder.stop(); // stop now, not after earlier saves: iOS may suspend the page right after it goes to the background
  recNotice = notice; lowResNote = ''; if (!keepFlag) flag.clear();
  updateRecUI();
  // Queue after the recorder has finished: its last chunk is queued by dataavailable first, so it lands before finalize.
  return stopped.then(out => queue(async () => {
    if (!out) return;
    const entries = timeline.filter(e => e.rec === out.id);
    timeline = timeline.filter(e => e.rec !== out.id);
    if (!entries.length) { await videos.remove(out.id); toast('No points were scored, video discarded'); return; }
    try {
      await videos.finalize(out.id, out.blob, { historyId: historyId && match.historyId === historyId ? historyId : null, mime: out.mime, durationMs: out.durationMs, size: out.size, entries, matchKey });
      toast(`Video saved (${formatBytes(out.size)})`);
    } catch (_) { toast('Storage is full: video not saved yet. It is kept and recovered when space frees up'); }
  }), () => {});
}
// Match finished: stop recording, then tie every video of this match to its history entry.
function finishVideo(historyId) {
  const matchKey = match.startedAt;
  stopAndSave(historyId);
  queue(() => videos.patchWhere(m => m.matchKey === matchKey, () => ({ historyId })));
}
// Undo moved the history back: drop clips for points that no longer exist (in memory and in every saved part).
function trimVideo(m) {
  const len = m.history.length, matchKey = m.startedAt;
  timeline = trimToHistory(timeline, len);
  queue(() => videos.patchWhere(x => x.matchKey === matchKey, x => ({ entries: trimToHistory(x.entries, len), historyId: null })));
}
function interrupted(reason) {
  if (!recorder.active) return;
  const why = {
    background: 'Recording stopped when the app left the screen. Footage so far is saved.',
    lowstorage: 'Recording stopped: storage is full. Footage so far is kept. Free up space in Settings.',
    ended: 'Recording stopped: the camera was taken away. Footage so far is saved.',
    error: 'Recording stopped after an error. Footage so far is saved.',
  }[reason] ?? 'Recording stopped.';
  toast(why.split('.')[0]);
  stopAndSave(null, why, reason !== 'lowstorage');
}
recorder.on('interrupt', interrupted);

async function beginRecording() {
  try { await recorder.start(); if (recorder.hasAudio && !recorder.micGate) toast('Speaker fix not available on this phone. A Bluetooth speaker may stay quiet while recording'); }
  catch (e) { recNotice = MESSAGES[e.code] ?? MESSAGES.failed; toast(recNotice); updateRecUI(); return; }
  matchHasVideo = true; recNotice = '';
  const cap = captureFields(recorder.info, VERSION); lowResNote = captureWarning(cap);
  const note = [recorder.info?.lensNotice, recorder.info?.micNotice, ...(recorder.info?.warnings ?? [])].filter(Boolean).join('. '); if (note) toast(note);
  const id = recorder.id, matchKey = match.startedAt;
  flag.set(matchKey);
  queue(() => videos.create({ id, matchKey, historyId: null, mime: recorder.mime, durationMs: 0, size: 0, entries: [], stars: [], trims: {}, bounces: {}, fps: recorder.info?.fps ?? prefs.video.fps, width: cap.width, height: cap.height, appVersion: cap.appVersion, hasAudio: recorder.hasAudio, startedAt: recorder.startedAt, video: { ...prefs.video, orientation: recOrientation() }, calib: pendingCalib ?? calibFor(prefs.calib, { orientation: recOrientation(), lens: prefs.video.lens }), status: 'recording', createdAt: Date.now() }));
  navigator.storage?.persist?.().catch?.(() => {});
  updateRecUI();
  const st = await storageNow(); if (st.level === 'low') toast(`Low storage: ${freeText(st)}`);
}
// First recording of a match goes through a framing screen; later parts start straight away.
const fr = $('frame');
const frameOvl = createOverlay($('framePreview'));
let pendingCalib = null;  // court marked on the framing screen (or the remembered one), stored with the next recording
const recOrientation = () => { const i = recorder.info; return i && i.height ? (i.height > i.width ? 'portrait' : 'landscape') : prefs.video.orientation; };
function paintFrameCalib() {
  const c = pendingCalib ? makeCourt(pendingCalib.corners, pendingCalib.kind) : null;
  frameOvl.setCourt(c);
  $('frameCalState').textContent = c ? 'Court lines marked. Check they sit on the real lines. Do not move the phone after this.' : 'Court lines not marked (optional, for Review line)';
  $('frameCal').textContent = c ? 'Re-mark' : 'Mark court lines';
}
$('frameCal').onclick = () => {
  openCalibration({
    kind: pendingCalib?.kind ?? 'doubles', corners: pendingCalib?.corners ?? [],
    prepare: async v => { v.srcObject = recorder.stream; await v.play().catch(() => {}); await new Promise(res => (v.videoWidth ? res() : (v.onloadedmetadata = res))); },
    onSave: ({ kind, corners }) => {
      pendingCalib = makeCalib(kind, corners, { orientation: recOrientation(), lens: prefs.video.lens });
      prefs = { ...prefs, calib: pendingCalib }; savePrefs(localStorage, prefs); paintFrameCalib();
    },
    onError: () => toast('Could not open the camera preview'),
  });
};
let framingGo = false;
async function openFraming() {
  try { await recorder.preview(); }
  catch (e) { recNotice = MESSAGES[e.code] ?? MESSAGES.failed; toast(recNotice); updateRecUI(); return; }
  const v = $('framePreview'); v.srcObject = recorder.stream; v.play().catch(() => {});
  const inf = recorder.info, portrait = inf.height ? inf.height > inf.width : recorder.config.orientation === 'portrait';
  $('frameBox').classList.toggle('portrait', portrait);
  $('frameGot').textContent = `Recording ${inf.text}, ${recorder.config.lens === 'ultra' && !inf.lensNotice ? 'ultra wide' : 'wide'} lens. ${fpsHint(inf.fps)}`.trim();
  const warns = [inf.lensNotice, ...inf.warnings].filter(Boolean);
  $('frameWarn').hidden = !warns.length; $('frameWarn').textContent = warns.join('. ');
  $('frameTip').textContent = portrait
    ? 'Prop the phone upright on a fence or tripod, behind the baseline. Turn on rotation lock in Control Center so it does not flip. Line the net and baselines up with the grid.'
    : 'Prop the phone on a fence or tripod, behind the baseline. Hold it landscape and turn on rotation lock in Control Center so it does not flip. Line the net and baselines up with the grid.';
  $('frameFree').textContent = freeText(await storageNow());
  pendingCalib = calibFor(prefs.calib, { orientation: recOrientation(), lens: prefs.video.lens }); paintFrameCalib();
  $('frameStart').disabled = false; framingGo = false;
  fr.showModal();
}
$('frameStart').onclick = () => { framingGo = true; fr.close(); beginRecording(); };
$('frameCancel').onclick = () => fr.close();
fr.addEventListener('close', () => { $('framePreview').srcObject = null; if (!framingGo) recorder.discardPreview(); });
$('recBtn').onclick = () => {
  if (!match || match.winner !== null) return;
  if (recorder.active) { stopAndSave(); return; }
  if (!matchHasVideo) openFraming(); else beginRecording();
};
// After a reload mid-recording: offer to carry on as the next part (earlier footage stays as the previous part).
function offerRecordingResume() {
  const f = flag.get();
  if (f === null) return;
  if (f === String(match.startedAt) && match.winner === null && recorder.supported()
      && confirm('Video was recording when the app closed. Continue recording as a new part? Earlier footage is kept.')) beginRecording();
  else flag.clear();
}
// Anything the last session left half-written (page killed mid-recording) is rebuilt from its saved chunks.
queue(async () => {
  const open = (await videos.listMeta()).filter(m => !isDone(m));
  let n = 0;
  for (const m of open) { try { if (await videos.recover(m)) n++; } catch (_) { /* leave chunks for next time */ } }
  if (n) toast('Recovered video from your last session');
  await videos.cleanChunks();
});

// ---------- edit score ----------
const ed = $('editor');
for (const id of ['eP0', 'eP1']) for (const l of POINT_LABELS) $(id).add(new Option(l, l));
$('editScore').onclick = () => {
  if (!match || match.winner !== null) return;
  const tb = match.tiebreak || match.superTiebreak;
  const d = displayModel(match);
  $('eSets').value = match.sets.map(s => `${s[0]}-${s[1]}`).join(', ');
  const labels = pointLabels(match.points);
  for (const i of [0, 1]) {
    $('eN' + i).textContent = d.names[i];
    $('eG' + i).value = match.games[i];
    $('eP' + i).value = labels[i]; $('eP' + i).hidden = tb;
    $('eT' + i).value = match.points[i]; $('eT' + i).hidden = !tb;
  }
  $('ePtsHead').textContent = tb ? 'Tiebreak' : 'Points';
  $('eServer').replaceChildren(new Option(d.names[0], '0'), new Option(d.names[1], '1'));
  $('eServer').value = String(match.server);
  const dbl = match.settings.format === 'doubles';
  $('ePartnerRow').hidden = !dbl;
  $('ePartner').value = String((match.partner ?? [0, 0])[match.server]);
  ed.showModal();
};
$('eServer').onchange = () => { $('ePartner').value = String((match.partner ?? [0, 0])[Number($('eServer').value)]); };
$('eCancel').onclick = () => ed.close();
$('eSave').onclick = () => {
  const sets = parseSets($('eSets').value);
  if (!sets) { toast('Finished sets: use a format like 6-4, 3-6'); return; }
  const tb = match.tiebreak || match.superTiebreak;
  const points = tb ? [Number($('eT0').value), Number($('eT1').value)] : pointsFromLabels($('eP0').value, $('eP1').value);
  if (!points) { toast('Advantage needs the other player on 40'); return; }
  const server = Number($('eServer').value);
  const partner = [...(match.partner ?? [0, 0])];
  if (match.settings.format === 'doubles') partner[server] = Number($('ePartner').value);
  const e = editMatch(match, { sets, games: [Number($('eG0').value), Number($('eG1').value)], points, server, partner });
  if (!e) { toast("That score isn't possible"); return; }
  match = e; saveMatch(localStorage, match); render(); ed.close(); toast('Score updated');
};

document.addEventListener('keydown', e => {
  if (e.repeat || ed.open || $('detail').open || wd.open || e.target.closest?.('input, select, textarea')) return;
  if (e.key === 'ArrowLeft') { e.preventDefault(); point(0); }
  else if (e.key === 'ArrowRight') { e.preventDefault(); point(1); }
  else if (e.key === 'Backspace') { e.preventDefault(); undo(); }
});

// ---------- history ----------
let filterKey = null;
const pairKey = e => [e.names[0], e.names[1]].sort().join('|');

function row(cls, left, right, tag = 'div') {
  const r = document.createElement(tag); r.className = cls;
  const l = document.createElement('span'); l.textContent = left;
  const v = document.createElement('span'); v.textContent = right; v.className = 'muted';
  r.append(l, v); return r;
}

function renderStats(all) {
  const st = computeStats(all);
  $('statsBox').hidden = all.length === 0;
  $('recordList').replaceChildren(...st.players.map(p => row('rec', p.name, `${p.wins}–${p.losses}`)));
  $('pairList').replaceChildren(...st.pairs.map(p => {
    const r = row('rec', `${p.a} vs ${p.b}`, `${p.aWins}–${p.bWins}`, 'button');
    r.onclick = () => { filterKey = p.key; renderHistory(); };
    return r;
  }));
}

function renderBackupBanner() {
  const show = shouldRemind(localStorage);
  $('backupBanner').hidden = !show;
  if (show) $('backupText').textContent = `${loadBackup(localStorage).since} matches since your last backup.`;
}

let liveView = false;
function openDetail(e, live = false) {
  liveView = live;
  const d = live ? liveDetail(match, Date.now()) : detailModel(e);
  $('dTitle').textContent = d.title;
  const t = $('dTable'); t.replaceChildren();
  const head = t.insertRow(); head.append(document.createElement('th'));
  for (const h of d.headers) { const th = document.createElement('th'); th.textContent = h; head.append(th); }
  d.rows.forEach((r, i) => {
    const tr = t.insertRow(); if (i === d.winner) tr.className = 'won';
    for (const c of r) { const td = tr.insertCell(); td.textContent = c; }
  });
  $('dActions').hidden = live;
  $('dFacts').textContent = `${new Date(live ? d.date : e.date).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })} · ${d.duration} · ${d.format}`;
  $('dShare').onclick = () => share(summaryText(e));
  $('dDelete').onclick = () => { if (!confirm('Delete this match and its video? This cannot be undone.')) return; deleteEntry(localStorage, e.id); quiet(videos.removeByHistory(e.id)); $('detail').close(); renderHistory(); };
  const names = live ? displayModel(match).names : e.names;
  viewer.show(live
    ? { live: true, names, title: d.title, load: liveMetas }
    : { live: false, names, title: d.title, historyId: e.id, load: async () => (await videos.listMeta()).filter(x => x.historyId === e.id && isDone(x)), onDeleted: () => { refreshVideoSize(); renderHistory(); } });
  $('detail').showModal();
}
$('dClose').onclick = () => $('detail').close();

// ---------- clips (viewer lives in clip-viewer.js) ----------
const viewer = createClipViewer({ videos, toast, formatBytes, onStorageChanged: () => refreshVideoSize(), settings: { ai: () => ({ ...prefs.ai, key: loadAiKey(localStorage) }), lineSuggest: () => prefs.lineSuggest, lens: () => prefs.video.lens, remember: c => { prefs = { ...prefs, calib: c }; savePrefs(localStorage, prefs); } } });
$('detail').addEventListener('close', () => viewer.release());
// Clips of the running match: saved parts plus a snapshot of the one still recording.
// The snapshot flushes the pending chunk with requestData() and does not stop or alter the capture.
async function liveMetas() {
  await quiet(saving);
  let out = [], mine = null;
  try { const all = (await videos.listMeta()).filter(x => x.matchKey === match.startedAt); out = all.filter(isDone); mine = all.find(x => !isDone(x) && x.id === recorder.id); } catch (_) { /* no IndexedDB */ }
  const s = await recorder.snapshot();
  if (s) out.push({ stars: [], trims: {}, ...mine, id: s.id, entries: timeline.filter(x => x.rec === s.id), durationMs: s.durationMs, size: s.size, createdAt: mine?.createdAt ?? Date.now(), status: 'live', blob: s.blob });
  return out;
}
async function refreshVideoSize() {
  try {
    const all = await videos.listMeta();
    $('videoSize').textContent = all.length ? `${formatBytes(all.reduce((s, x) => s + metaBytes(x), 0))} · ${all.length} recording${all.length === 1 ? '' : 's'}` : 'None';
    for (const id of ['deleteVideos', 'deleteOldest']) { $(id).hidden = !all.length; $(id).closest('.field').hidden = !all.length; } // no label left behind without its button
  } catch (_) { $('videoSize').textContent = 'Unavailable'; }
  const st = await storageNow();
  $('videoFree').textContent = st.free == null ? 'Unknown' : `${formatBytes(st.free)} of ${formatBytes(st.quota)}`;
  $('videoFree').classList.toggle('err', st.level === 'low' || st.level === 'critical');
}
$('deleteOldest').onclick = async () => {
  const all = await videos.listMeta();
  const total = all.reduce((s, x) => s + metaBytes(x), 0);
  const plan = oldestPlan(all, Math.max(1, Math.min(500e6, total / 2)), match && match.winner === null ? match.startedAt : null);
  if (!plan.ids.length) { toast('Nothing old enough to delete'); return; }
  if (!confirm(`Delete the ${plan.ids.length} oldest recording${plan.ids.length === 1 ? '' : 's'} (${formatBytes(plan.bytes)})? Scores stay.`)) return;
  await quiet(saving); await quiet(videos.removeMany(plan.ids)); refreshVideoSize(); toast('Oldest videos deleted');
};
$('deleteVideos').onclick = async () => {
  if (!confirm('Delete all saved videos? Match scores stay.')) return;
  await quiet(saving); await quiet(videos.removeAll()); refreshVideoSize(); toast('Videos deleted');
};
// Matches fall off the end of history (50 max): their videos go with them.
async function sweepVideos(all) {
  try {
    const ids = new Set(all.map(e => e.id));
    const gone = (await videos.listMeta()).filter(m => m.historyId && !ids.has(m.historyId));
    for (const m of gone) await videos.remove(m.id);
  } catch (_) { /* no IndexedDB: nothing to sweep */ }
}

function liveCard() {
  const d = displayModel(match);
  const card = document.createElement('div'); card.className = 'card hist live';
  card.onclick = () => openDetail(null, true);
  const line = document.createElement('div'); line.className = 'line1';
  const t = document.createElement('span'); t.className = 'win'; t.textContent = 'Live match';
  const tag = document.createElement('span'); tag.className = 'meta'; tag.textContent = recorder.active ? '● Recording' : 'In progress';
  line.append(t, tag);
  const score = document.createElement('div'); score.className = 'score';
  score.textContent = `${d.names[0]} vs ${d.names[1]}: ` + [...d.sets, d.games].map(s => `${s[0]}-${s[1]}`).join('  ');
  const meta = document.createElement('div'); meta.className = 'meta'; meta.textContent = 'Tap to review clips so far';
  card.append(line, score, meta);
  return card;
}
function renderHistory() {
  const list = $('historyList'); list.replaceChildren();
  const all = loadHistory(localStorage);
  renderStats(all);
  renderBackupBanner();
  sweepVideos(all).then(() => markVideos());
  const items = filterKey ? all.filter(e => pairKey(e) === filterKey) : all;
  if (match && match.winner === null && match.startedAt != null && !filterKey) list.append(liveCard());
  $('filterChip').hidden = !filterKey;
  if (filterKey) $('filterText').textContent = filterKey.replace('|', ' vs ');
  if (!items.length && !list.children.length) { const p = document.createElement('div'); p.className = 'empty'; p.textContent = 'No finished matches yet.'; list.append(p); return; }
  for (const e of items) {
    const card = document.createElement('div'); card.className = 'card hist';
    card.onclick = () => openDetail(e);
    const line = document.createElement('div'); line.className = 'line1';
    const win = document.createElement('span'); win.className = 'win'; win.textContent = `${e.names[e.winner]} won`;
    const date = document.createElement('span'); date.className = 'meta';
    date.textContent = new Date(e.date).toLocaleDateString(undefined, { day: 'numeric', month: 'short' });
    line.append(win, date);
    const score = document.createElement('div'); score.className = 'score';
    score.textContent = `${e.names[0]} vs ${e.names[1]}: ` + e.sets.map(s => `${s[0]}-${s[1]}`).join('  ');
    const meta = document.createElement('div'); meta.className = 'meta';
    meta.textContent = `${formatDuration(e.durationSec)} · ${e.format}`;
    const actions = document.createElement('div'); actions.className = 'actions';
    const sh = document.createElement('button'); sh.textContent = 'Share'; sh.onclick = ev => { ev.stopPropagation(); share(summaryText(e)); };
    const del = document.createElement('button'); del.textContent = 'Delete'; del.className = 'del';
    del.onclick = ev => { ev.stopPropagation(); if (!confirm('Delete this match and its video? This cannot be undone.')) return; deleteEntry(localStorage, e.id); quiet(videos.removeByHistory(e.id)); renderHistory(); };
    actions.append(sh, del);
    card.append(line, score, meta, actions);
    list.append(card);
  }
}
async function markVideos() {
  try {
    const have = new Set((await videos.listMeta()).map(m => m.historyId));
    const cards = [...$('historyList').querySelectorAll('.card.hist:not(.live)')];
    const items = (filterKey ? loadHistory(localStorage).filter(e => pairKey(e) === filterKey) : loadHistory(localStorage));
    cards.forEach((c, i) => { if (items[i] && have.has(items[i].id) && !c.querySelector('.hasvid')) { const s = document.createElement('span'); s.className = 'hasvid'; s.textContent = ' · Video'; c.querySelector('div.meta').append(s); } });
  } catch (_) { /* no IndexedDB */ }
}
$('filterClear').onclick = () => { filterKey = null; renderHistory(); };
$('backupLater').onclick = () => { resetBackup(localStorage); renderBackupBanner(); };

// ---------- first-run guide ----------
const wd = $('welcome');
if (navigator.standalone || matchMedia('(display-mode: standalone)').matches) $('stepInstall').hidden = true;
wd.onclose = () => { if (!prefs.onboarded) { prefs = { ...prefs, onboarded: true }; savePrefs(localStorage, prefs); } };
$('welcomeDone').onclick = () => wd.close();
$('showWelcome').onclick = () => wd.showModal();
if (!prefs.onboarded) wd.showModal();

// ---------- settings + tabs ----------
for (const v of VOICE_OPTIONS) $('announcer').add(new Option(v.label, v.id));
$('announcer').value = prefs.announcer; setVoice(prefs.announcer);
$('announcer').onchange = () => { prefs = { ...prefs, announcer: $('announcer').value }; savePrefs(localStorage, prefs); setVoice(prefs.announcer); };
$('previewVoice').onclick = () => { const a = new Audio(`clips/${prefs.announcer}/deuce.m4a`); a.play().catch(() => toast('Could not play sample')); };
$('voice').value = String(prefs.voice); $('theme').value = prefs.theme; applyTheme();
$('voice').onchange = () => { prefs = { ...prefs, voice: $('voice').value === 'true' }; savePrefs(localStorage, prefs); };
$('pressAction').value = prefs.pressAction;
$('pressAction').onchange = () => { prefs = { ...prefs, pressAction: $('pressAction').value }; savePrefs(localStorage, prefs); };
// AI assist: on/off and model live in prefs; the key has its own localStorage slot and is never rendered back into the field.
function paintAi() {
  const has = !!loadAiKey(localStorage);
  $('aiOn').value = String(prefs.ai.enabled); $('aiModel').value = prefs.ai.model;
  $('aiStatus').textContent = has ? 'Key saved on this phone.' : 'No key saved.';
  $('aiRemove').hidden = !has; $('aiKey').value = '';
  $('aiKey').placeholder = has ? 'Replace key' : 'Paste key';
}
for (const [id, label] of MODELS) $('aiModel').append(new Option(label, id));
$('aiOn').onchange = () => { prefs = { ...prefs, ai: { ...prefs.ai, enabled: $('aiOn').value === 'true' } }; savePrefs(localStorage, prefs); };
$('aiModel').onchange = () => { prefs = { ...prefs, ai: { ...prefs.ai, model: $('aiModel').value } }; savePrefs(localStorage, prefs); };
$('aiKey').onchange = () => { saveAiKey(localStorage, $('aiKey').value); paintAi(); toast(loadAiKey(localStorage) ? 'Key saved on this phone' : 'No key saved'); };
$('aiRemove').onclick = () => { clearAiKey(localStorage); paintAi(); toast('Key removed'); };
paintAi();
$('headsetUndo').value = String(prefs.headsetUndo);
$('headsetUndo').onchange = () => { prefs = { ...prefs, headsetUndo: $('headsetUndo').value === 'true' }; savePrefs(localStorage, prefs); };
paintVideoSettings();
$('theme').onchange = () => { prefs = { ...prefs, theme: $('theme').value }; savePrefs(localStorage, prefs); applyTheme(); };
async function doExport() {
  const name = `tennis-history-${new Date().toISOString().slice(0, 10)}.json`;
  const file = new File([exportHistory(localStorage)], name, { type: 'application/json' });
  if (navigator.canShare && navigator.canShare({ files: [file] })) {
    try { await navigator.share({ files: [file] }); } catch (_) { return; } // cancelled: not backed up
  } else {
    const a = document.createElement('a'); a.href = URL.createObjectURL(file); a.download = name;
    document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  }
  resetBackup(localStorage); renderBackupBanner();
}
$('exportHistory').onclick = doExport;
$('backupNow').onclick = doExport;
$('importHistory').onclick = () => $('importFile').click();
$('importFile').onchange = async () => {
  const f = $('importFile').files[0]; $('importFile').value = '';
  if (!f) return;
  const r = f.size > 1e6 ? null : importHistory(localStorage, await f.text());
  toast(r ? `Imported ${r.added} match${r.added === 1 ? '' : 'es'}${r.skipped ? `, skipped ${r.skipped}` : ''}` : 'Not a Tennis Score backup');
};
$('clearHistory').onclick = async () => { if (confirm('Delete all saved matches and videos?')) { localStorage.removeItem('tennis-history-v1'); await quiet(saving); await quiet(videos.removeAll()); refreshVideoSize(); toast('History cleared'); } };

for (const tab of document.querySelectorAll('.tab')) {
  tab.onclick = () => {
    for (const t of document.querySelectorAll('.tab')) {
      t.classList.toggle('active', t === tab);
      if (t === tab) t.setAttribute('aria-current', 'page'); else t.removeAttribute('aria-current');
    }
    document.body.dataset.tab = tab.dataset.tab;
    for (const v of ['play', 'history', 'settings']) $('view-' + v).hidden = v !== tab.dataset.tab;
    if (tab.dataset.tab === 'history') renderHistory();
    if (tab.dataset.tab === 'settings') refreshVideoSize();
  };
}

onStatus(s => {
  const el = $('status');
  el.textContent = `audio ${s.audio} · screen ${s.wake ? 'awake' : 'may sleep'}`;
  if (s.error) { const span = document.createElement('span'); span.className = 'err'; span.textContent = ` · ${s.error}`; el.append(span); }
});

if ('serviceWorker' in navigator) {
  const hadController = !!navigator.serviceWorker.controller;
  navigator.serviceWorker.register('sw.js');
  // A new version took over. Reload at once when no match is running; otherwise wait so a live match is never interrupted.
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (!hadController) return;
    if (!match) location.reload(); else toast('Update installed. It applies next time you open the app.');
  });
}
$('appVersion').textContent = VERSION;
