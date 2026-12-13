// Point-by-point clip viewer: one <video> over the single recording, seek to each clip's padded window.
// DOM ids live in index.html (#dClips and children). Recording metas come from the caller as
// {id, entries, durationMs, size, stars, trims, createdAt, blob?}; `blob` is set for a live snapshot.
import { diagLabel, captureWarning } from './capture-info.js';
import { clipsFor, clipTime, playWindow, filterClips } from './recording-timeline.js';
import { clipShareText, clipFileName } from './video-policy.js';
import { cutMp4, blobSource } from './mp4-cut.js';
import { makeCourt } from './court-homography.js';
import { normalizeCalib, makeCalib } from './calibration.js';
import { createOverlay } from './court-ui.js';
import { openCalibration } from './calibrate-ui.js';
import { openReview } from './review.js';
import { scanClip } from './ball-scan.js';
import { traceFromScan, packTrack } from './ball-trail.js';
import { createTrailLayer } from './ball-trail-ui.js';
import { isDone } from './video-store.js';
import { angleOf, angleWindow, stepNudge, withNudge, withBase, resetNudge, fmtOffset, metaBytes, HOW } from './angles.js';
import { inspectFile, describeAngle, checkSpace, clapIn, AngleError, looksLikeVideo } from './angle-import.js';
import { analyseClip, AiError, aiErrorMessage, compareWinner, trimFromSuggestion, fitsInline, MAX_INLINE_BYTES } from './ai-assist.js';

const $ = id => document.getElementById(id);
const SPEEDS = [1, 0.5];
const FILTERS = [['all', 'All'], ['starred', '★ Starred'], ['bp', 'Break points']];

export function createClipViewer({ videos, toast, formatBytes, settings = {}, onStorageChanged }) {
  const player = $('clipPlayer');
  const player2 = $('clipPlayer2'); // second angle (only ever loaded when the recording has one)
  const ovl = createOverlay(player);
  const trailLayer = createTrailLayer(player);
  let trail = { on: false, ctl: null }; // experimental ball trail: off per clip until asked, one scan at a time
  ovl.setVisible(false); // watching clips: no court lines by default; the 'Court lines' button turns them on, Review line shows them
  let st = { metas: [], filter: 'all', cur: null, url: null, rec: null, live: false, names: ['', ''], title: '', historyId: null, load: null, speed: 0, mode: 'near', farKey: null, farUrl: null, farBlob: null, run: null, mainRef: 0, alignOpen: false };
  let ovlWanted = false, clapPending = null;
  let exportFiles = null;
  let aiUndo = null, aiBusy = false; // aiUndo: {rec, pid, prev} the trim before 'Trim to suggested'
  let needTap = false, clipFile = null; // {key, file} prepared single-point file, kept so a second tap can share it inside a fresh gesture

  const stars = meta => new Set(meta.stars ?? []);
  const visible = () => st.metas.flatMap(meta =>
    filterClips(clipsFor(meta.entries, meta.id, meta.durationMs), st.filter, stars(meta)).map(clip => ({ meta, clip })));

  function unloadFar() {
    player2.pause(); player2.removeAttribute('src'); player2.load(); player2.hidden = true; player2.ontimeupdate = null;
    if (st.farUrl) URL.revokeObjectURL(st.farUrl);
    st.farUrl = null; st.farKey = null; st.farBlob = null; st.run = null; st.alignOpen = false; clapPending = null;
    player.onplay = player.onpause = player.onseeked = null;
    $('playerWrap').classList.remove('both', 'one', 'pv');
    for (const id of ['angleBar', 'angleNote', 'angleAlign', 'angleAdd']) $(id).hidden = true;
  }
  function release() {
    unloadFar();
    player.pause(); player.removeAttribute('src'); player.load(); player.hidden = true; player.ontimeupdate = null;
    if (st.url) URL.revokeObjectURL(st.url);
    st = { ...st, url: null, rec: null, cur: null };
    exportFiles = null; clipFile = null; needTap = false; player.classList.remove('portrait');
    for (const id of ['clipTools', 'clipTrim', 'clipNow', 'clipCap', 'cShare', 'clipLine', 'clipAi', 'clipTrail']) $(id).hidden = true;
    aiUndo = null;
    ovl.setCourt(null); trailReset();
  }

  async function blobFor(meta) { return meta.blob ?? await videos.getBlob(meta.id); }

  async function play(item) {
    const { meta, clip } = item;
    try {
      if (st.rec !== meta.id) {
        player.pause(); if (st.url) URL.revokeObjectURL(st.url);
        const blob = await blobFor(meta);
        if (!blob) { toast('Video not found'); return; }
        st = { ...st, url: URL.createObjectURL(blob), rec: meta.id, blob };
        player.muted = true; player.src = st.url; player.hidden = false;
        await new Promise((res, rej) => { player.onloadedmetadata = res; player.onerror = () => rej(new Error('decode')); });
        player.classList.toggle('portrait', player.videoHeight > player.videoWidth);
        $('playerWrap').classList.toggle('pv', player.videoHeight > player.videoWidth);
        ovl.layout();
      }
      const prevKey = st.cur ? `${st.cur.meta.id}|${st.cur.clip.pid}` : '';
      st.cur = item; paintCourt();
      const dur = Math.min(meta.durationMs, (player.duration || Infinity) * 1000);
      const w = playWindow(clip, dur, meta.trims?.[clip.pid]);
      if (prevKey !== `${meta.id}|${clip.pid}` || !trailFor(meta, clip.pid, w)) trailReset();
      else if (trail.on) paintTrail();
      player.muted = true; // in-app viewing is silent; the saved or shared file keeps its sound (it is cut from the blob, not the element)
      player.playbackRate = SPEEDS[st.speed];
      const angle = angleOf(meta), mode = angle ? st.mode : 'near';
      if (mode === 'near') {
        if (st.run) stopFar();
        player.ontimeupdate = () => { if (player.currentTime >= w.endMs / 1000 - 0.05) { player.pause(); player.ontimeupdate = null; } };
        player.currentTime = w.startMs / 1000;
        await player.play().catch(() => {}); // controls stay visible if the browser wants a tap
      } else await playAngles(meta, angle, mode, w);
      paintNow(w);
      for (const b of $('clipList').querySelectorAll('button[data-pid]')) b.classList.toggle('on', b.dataset.pid === clip.pid && b.dataset.rec === meta.id);
    } catch (_) { toast('Could not play this video'); }
  }

  function paintNow(w) {
    const { meta, clip } = st.cur;
    $('clipNow').hidden = $('clipTools').hidden = false;
    { const cap = $('clipCap'), warn = captureWarning(meta); cap.hidden = false; cap.textContent = [diagLabel(meta, { width: player.videoWidth, height: player.videoHeight }), warn].filter(Boolean).join('. '); cap.classList.toggle('warn', !!warn); }
    $('clipTrim').hidden = false; $('cShare').hidden = false; $('clipLine').hidden = false; $('clipTrail').hidden = false;
    if (clipFile && !clipFile.key.startsWith(`${meta.id}|${clip.pid}|`)) clipFile = null, needTap = false;
    const farSel = !!angleOf(meta) && st.mode === 'far';
    $('cShare').textContent = needTap ? 'Tap again to save' : farSel ? 'Save Far clip' : 'Save clip';
    $('clipNow').textContent = `${clip.n}. ${clip.label}`;
    if (!(farSel ? angleOf(meta).hasAudio : meta.hasAudio)) { const s = document.createElement('span'); s.className = 'nosound'; s.textContent = 'No sound (recorded without the microphone)'; $('clipNow').append(' ', s); }
    $('trimLead').textContent = `${Math.round((clip.startMs - w.startMs) / 1000)}s`;
    $('trimTail').textContent = `${Math.round((w.endMs - clip.endMs) / 1000)}s`;
    const starred = stars(meta).has(clip.pid);
    $('cStar').textContent = starred ? '★' : '☆'; $('cStar').setAttribute('aria-pressed', String(starred));
    $('cStar').setAttribute('aria-label', starred ? 'Remove star from this point' : 'Star this point');
    $('cSpeed').textContent = `${SPEEDS[st.speed]}×`;
    paintAi();
    const idx = visible().findIndex(x => x.clip.pid === clip.pid && x.meta.id === meta.id);
    $('cPrev').disabled = idx <= 0; $('cNext').disabled = idx < 0 || idx >= visible().length - 1;
    paintAngles();
  }

  function step(d) {
    const v = visible(); if (!st.cur) { if (v[0]) play(v[0]); return; }
    const i = v.findIndex(x => x.clip.pid === st.cur.clip.pid && x.meta.id === st.cur.meta.id);
    if (v[i + d]) play(v[i + d]);
  }

  function renderList() {
    const list = $('clipList'); list.replaceChildren();
    const metas = st.metas;
    const doneMetas = metas.filter(isDone);
    const all = metas.length > 1;
    metas.forEach((meta, mi) => {
      const items = filterClips(clipsFor(meta.entries, meta.id, meta.durationMs), st.filter, stars(meta));
      if (all && items.length) { const h = document.createElement('h3'); h.textContent = `Part ${mi + 1}`; list.append(h); }
      for (const c of items) {
        const b = document.createElement('button'); b.dataset.pid = c.pid; b.dataset.rec = meta.id;
        const l = document.createElement('span');
        l.textContent = `${c.n}. ${c.label}${c.brk ? ' · Break' : c.bp ? ' · BP' : ''}${stars(meta).has(c.pid) ? ' ★' : ''}`;
        const t = document.createElement('span'); t.className = 't'; t.textContent = `${clipTime(c.startMs)}–${clipTime(c.endMs)}`;
        b.append(l, t);
        b.onclick = () => play({ meta, clip: c });
        list.append(b);
      }
    });
    if (!list.children.length) { const p = document.createElement('p'); p.className = 'hint'; p.textContent = st.filter === 'all' ? 'No clips yet. Record, then score points.' : 'No clips match this filter.'; list.append(p); }
    const total = metas.reduce((s, x) => s + metaBytes(x), 0), n = metas.reduce((s, x) => s + x.entries.length, 0);
    $('clipSize').textContent = st.live ? `${n} point${n === 1 ? '' : 's'} so far. Refresh for new ones.` : `${formatBytes(total)} on this phone. Not included in Backup.`;
    $('cExport').hidden = st.live || !doneMetas.length;
    $('cExport').textContent = 'Export video';
    exportFiles = null;
    paintAngles();
  }

  function renderFilters() {
    const f = $('clipFilters'); f.replaceChildren();
    const opts = [...FILTERS, ['srv0', `${st.names[0]} serving`], ['srv1', `${st.names[1]} serving`]];
    for (const [id, label] of opts) {
      const b = document.createElement('button'); b.textContent = label; b.setAttribute('aria-pressed', String(id === st.filter)); b.className = 'chipbtn' + (id === st.filter ? ' on' : '');
      b.onclick = () => { st.filter = id; renderFilters(); renderList(); };
      f.append(b);
    }
  }

  async function patchMeta(meta, fields) {
    Object.assign(meta, fields);
    try { await videos.patch(meta.id, fields); } catch (_) { toast('Could not save that change'); }
  }

  async function toggleStar() {
    if (!st.cur) return; const { meta, clip } = st.cur;
    const s = stars(meta); if (s.has(clip.pid)) s.delete(clip.pid); else s.add(clip.pid);
    await patchMeta(meta, { stars: [...s] });
    const w = playWindow(clip, meta.durationMs, meta.trims?.[clip.pid]); paintNow(w); renderList(); highlight();
  }
  const highlight = () => { if (!st.cur) return; for (const b of $('clipList').querySelectorAll('button[data-pid]')) b.classList.toggle('on', b.dataset.pid === st.cur.clip.pid && b.dataset.rec === st.cur.meta.id); };

  // lead/tail in seconds: positive widens. Stored per point and remembered with the recording.
  async function trim(which, deltaMs) {
    if (!st.cur) return; const { meta, clip } = st.cur;
    const t = { s: 0, e: 0, ...(meta.trims?.[clip.pid] ?? {}) };
    if (which === 'lead') t.s -= deltaMs; else t.e += deltaMs;
    await patchMeta(meta, { trims: { ...(meta.trims ?? {}), [clip.pid]: t } });
    play(st.cur);
  }

  const fileName = (meta, i) => `${st.title.replace(/[^\w ]+/g, '').trim() || 'Tennis match'} part ${i + 1}.${(meta.mime || '').includes('webm') ? 'webm' : 'mp4'}`;
  async function shareFiles(files, text) {
    if (navigator.canShare && navigator.canShare({ files })) {
      try { await navigator.share({ files, text }); return true; } catch (e) { if (e && e.name === 'AbortError') return true; throw e; }
    }
    for (const f of files) { const a = document.createElement('a'); a.href = URL.createObjectURL(f); a.download = f.name; document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 4000); }
    return true;
  }
  // Does the browser decode this cut file? Resolves with its duration in ms, or 0.
  function probe(blob) {
    return new Promise(res => {
      const v = document.createElement('video'), url = URL.createObjectURL(blob);
      const end = ms => { clearTimeout(t); v.removeAttribute('src'); v.load(); URL.revokeObjectURL(url); res(ms); };
      const t = setTimeout(() => end(0), 5000);
      v.muted = true; v.preload = 'metadata'; v.onloadedmetadata = () => end(Math.round((v.duration || 0) * 1000)); v.onerror = () => end(0);
      v.src = url;
    });
  }
  // One point as its own file: cut the fragmented MP4 on keyframe/fragment boundaries (no re-encode), check it
  // loads, and fall back to the whole recording (with a toast saying so) if it cannot be cut or does not decode.
  async function prepareClip() {
    const { meta, clip } = st.cur, i = st.metas.indexOf(meta), part = st.metas.length > 1 ? i + 1 : 0;
    const angle = angleOf(meta), far = !!angle && st.mode === 'far';
    const nearW = playWindow(clip, meta.durationMs, meta.trims?.[clip.pid]);
    // Far: the same point cut from the second angle's own blob, in its own time (the near window shifted by the offset).
    const w = far ? angleWindow(nearW, angle.offsetMs, farDur(angle)) : nearW;
    if (!w) throw Object.assign(new Error('no footage'), { nofootage: true });
    const blob0 = far ? st.farBlob : st.blob, hasAudio = far ? angle.hasAudio : meta.hasAudio;
    const key = `${meta.id}|${clip.pid}|${w.startMs}|${w.endMs}${far ? `|far|${angle.offsetMs}` : ''}`;
    if (clipFile?.key === key) return clipFile;
    const type = blob0.type || (far ? angle.mime : meta.mime) || '';
    const sfx = n => far ? n.replace(/(\.\w+)$/, '-far$1') : n;
    const whole = (why) => {
      if (why) toast(why);
      return { key, text: clipShareText(clip, st.title, { whole: true }), file: new File([blob0], sfx(fileName(meta, i)), { type }) };
    };
    if (!type.includes('mp4') && !(far && type.includes('quicktime'))) return (clipFile = whole(type.includes('webm') ? 'This browser records WebM, which cannot be cut: sharing the whole recording' : ''));
    try {
      const cut = await cutMp4(blobSource(blob0), w.startMs, w.endMs);
      if (!cut) return (clipFile = whole('Could not cut this clip: sharing the whole recording'));
      if (hasAudio && !cut.audioFragments) return (clipFile = whole('Could not keep the sound in this cut: sharing the whole recording'));
      const blob = new Blob(cut.parts, { type: 'video/mp4' });
      const dur = await probe(blob);
      if (!dur || dur < cut.durationMs * 0.5) return (clipFile = whole('The cut clip would not play: sharing the whole recording'));
      return (clipFile = { key, text: clipShareText(clip, st.title, { whole: false, offsetMs: cut.offsetMs }), file: new File([blob], sfx(clipFileName(st.names, clip.n, 'mp4', part)), { type: 'video/mp4' }) });
    } catch (_) { return (clipFile = whole('Could not cut this clip: sharing the whole recording')); }
  }
  async function shareClip() {
    const btn = $('cShare');
    if (!st.cur || !st.blob) { toast('Play a clip first'); return; }
    try {
      if (!clipFile || clipFile.key.split('|')[1] !== st.cur.clip.pid) { btn.textContent = 'Preparing…'; btn.disabled = true; }
      const prepared = await prepareClip();
      btn.disabled = false;
      await shareFiles([prepared.file], prepared.text);
      needTap = false; btn.textContent = 'Save clip';
    } catch (e) {
      btn.disabled = false;
      if (e?.nofootage) { btn.textContent = 'Save Far clip'; toast('Second angle has no footage for this point'); return; }
      // The share sheet wants a fresh tap once preparing took a while: the file is kept, so the next tap shares at once.
      if (clipFile) { needTap = true; btn.textContent = 'Tap again to save'; } else { btn.textContent = 'Save clip'; toast('Could not save the clip'); }
    }
  }
  async function exportAll() {
    const btn = $('cExport');
    try {
      if (!exportFiles) {
        btn.textContent = 'Preparing…';
        const done = st.metas.filter(isDone);
        exportFiles = [];
        for (const [i, m] of done.entries()) { const b = await blobFor(m); if (b) exportFiles.push(new File([b], fileName(m, i), { type: b.type || m.mime })); }
      }
      if (!exportFiles.length) { toast('Video not found'); btn.textContent = 'Export video'; exportFiles = null; return; }
      await shareFiles(exportFiles, `${st.title}. Video from Loxford Tennis Score.`);
      btn.textContent = 'Export video'; exportFiles = null;
    } catch (e) {
      // The share sheet wants a fresh tap once loading took a while: keep the files and ask again.
      if (exportFiles?.length) btn.textContent = 'Tap again to share'; else btn.textContent = 'Export video';
      if (!exportFiles?.length) toast('Could not export the video');
    }
  }

  // ---- second angle (everything here is inert unless the recording has meta.angles) ----
  const farOn = () => !!st.cur && !!angleOf(st.cur.meta) && st.mode !== 'near';
  const farDur = a => (a.durationMs > 0 ? a.durationMs : Number.isFinite(player2.duration) ? player2.duration * 1000 : null);
  function stopFar() {
    player2.pause(); player2.hidden = true; player2.ontimeupdate = null;
    player.onplay = player.onpause = player.onseeked = null; st.run = null; $('angleNote').hidden = true;
    $('playerWrap').classList.remove('both', 'one'); player.hidden = false;
    ovl.setVisible(ovlWanted);
  }
  async function loadFar(meta, angle) {
    const key = `${meta.id}~${angle.id}`;
    if (st.farKey === key && st.farUrl) return true;
    player2.pause(); if (st.farUrl) URL.revokeObjectURL(st.farUrl); st.farUrl = st.farKey = st.farBlob = null;
    const blob = await videos.getAngleBlob(meta.id, angle.id); if (!blob) return false;
    st.farBlob = blob; st.farUrl = URL.createObjectURL(blob); st.farKey = key;
    player2.src = st.farUrl; // muted comes from the element in index.html, like the near player
    try { await new Promise((res, rej) => { player2.onloadedmetadata = res; player2.onerror = () => rej(new Error('decode')); }); }
    catch (_) { URL.revokeObjectURL(st.farUrl); st.farUrl = st.farKey = st.farBlob = null; return false; }
    player2.classList.toggle('portrait', player2.videoHeight > player2.videoWidth);
    return true;
  }
  // Which parts of the two-video stage show, and the one-line notes. Near-only tools are hidden while Far is on screen.
  function applyLayout() {
    const r = st.run, far = r?.mode === 'far', both = r?.mode === 'both';
    player.hidden = far || !st.rec; player2.hidden = !(r && r.fw && (far || both));
    player2.controls = far;
    $('playerWrap').classList.toggle('both', both); $('playerWrap').classList.toggle('one', both && !r.fw);
    ovl.setVisible(r ? false : ovlWanted);
    const notes = [];
    if (r && !r.fw) notes.push('Second angle has no footage for this point.');
    if (r) notes.push('Court lines, ball trail, AI and Review line work on the Near angle only.');
    $('angleNote').hidden = !notes.length; $('angleNote').textContent = notes.join('\n');
    for (const id of ['clipLine', 'clipTrail', 'clipAi']) if (r) $(id).hidden = true;
  }
  // The far video follows the near one (master): same play state and speed, re-seeked when it drifts more than 0.3 s.
  function syncFar() {
    const r = st.run; if (!r || r.mode !== 'both' || !r.fw) return;
    const dur = farDur(r.angle), t = player.currentTime * 1000 - r.angle.offsetMs;
    if (t < 0 || (dur != null && t > dur)) { // outside the far footage: hold on its first or last frame, never a stale frame of another moment
      if (!player2.paused) player2.pause();
      const edge = t < 0 ? 0 : dur / 1000; if (Math.abs(player2.currentTime - edge) > 0.05) player2.currentTime = edge;
      return;
    }
    if (Math.abs(player2.currentTime * 1000 - t) > (player.paused ? 40 : 300)) player2.currentTime = t / 1000;
    player2.playbackRate = player.playbackRate;
    if (!player.paused && player2.paused) player2.play().catch(() => {});
    else if (player.paused && !player2.paused) player2.pause();
  }
  async function playAngles(meta, angle, mode, w) {
    if (!(await loadFar(meta, angle))) { st.mode = 'near'; toast('Could not play the second angle'); stopFar(); paintAngles(); player.currentTime = w.startMs / 1000; await player.play().catch(() => {}); return; }
    trailReset();
    const run = st.run = { w, angle, mode, fw: angleWindow(w, angle.offsetMs, farDur(angle)) };
    const rate = SPEEDS[st.speed]; player.playbackRate = player2.playbackRate = rate;
    player.onplay = player.onpause = player.onseeked = syncFar;
    if (mode === 'both') {
      player.ontimeupdate = () => { if (player.currentTime >= w.endMs / 1000 - 0.05) { player.pause(); player.ontimeupdate = null; } syncFar(); };
      player2.ontimeupdate = null;
      player.currentTime = w.startMs / 1000;
      applyLayout();
      await player.play().catch(() => {}); syncFar();
    } else {
      player.pause(); player.ontimeupdate = null; player.onplay = player.onpause = player.onseeked = null;
      st.mainRef = w.startMs;
      applyLayout();
      if (!run.fw) return;
      player2.ontimeupdate = () => {
        st.mainRef = player2.currentTime * 1000 + run.angle.offsetMs;
        if (run.fw && player2.currentTime >= run.fw.endMs / 1000 - 0.05) { player2.pause(); player2.ontimeupdate = null; }
      };
      player2.currentTime = run.fw.startMs / 1000;
      await player2.play().catch(() => {});
    }
  }
  // The offset changed (slider, buttons, clap): the far video jumps so the same main moment shows with the new offset.
  function retarget() {
    const r = st.run; if (!r) return;
    r.fw = angleWindow(r.w, r.angle.offsetMs, farDur(r.angle));
    if (r.mode === 'both') { applyLayout(); syncFar(); return; }
    applyLayout(); if (!r.fw) { player2.pause(); return; }
    const dur = farDur(r.angle), t = Math.max(0, Math.min(dur ?? Infinity, st.mainRef - r.angle.offsetMs));
    player2.currentTime = t / 1000;
    player2.ontimeupdate = () => { st.mainRef = player2.currentTime * 1000 + r.angle.offsetMs; if (r.fw && player2.currentTime >= r.fw.endMs / 1000 - 0.05) { player2.pause(); player2.ontimeupdate = null; } };
  }
  function setMode(mode) { if (st.mode === mode) return; st.mode = mode; clipFile = null; needTap = false; if (st.cur) play(st.cur); else paintAngles(); }

  // The angle of the recording on screen, or of the first part when no clip has been opened yet.
  const targetMeta = () => st.cur?.meta ?? st.metas.find(isDone);
  function paintAngles() {
    const meta = targetMeta(), a = meta && angleOf(meta);
    const anyAngle = st.metas.some(m => angleOf(m));
    $('angleBar').hidden = !anyAngle;
    $('angleAdd').hidden = st.live || !st.metas.some(isDone);
    $('aAdd').textContent = a ? 'Replace second angle' : 'Add second angle';
    $('aAddHint').hidden = !!a;
    if (!anyAngle) { $('angleAlign').hidden = true; return; }
    const seg = $('angleSeg'); seg.replaceChildren();
    for (const [id, label] of [['near', 'Near'], ['far', 'Far'], ['both', 'Both']]) {
      const b = document.createElement('button'); b.className = 'chipbtn' + (st.mode === id ? ' on' : ''); b.textContent = label; b.setAttribute('aria-pressed', String(st.mode === id));
      b.onclick = () => setMode(id); seg.append(b);
    }
    $('aAlignBtn').hidden = !a; $('aAlignBtn').setAttribute('aria-expanded', String(st.alignOpen && !!a));
    $('angleAlign').hidden = !(st.alignOpen && a);
    if (a) paintAlign(a);
    if (st.run) for (const id of ['clipLine', 'clipTrail', 'clipAi']) $(id).hidden = true; // Far/Both: the near-only tools stay off
  }
  function paintAlign(a) {
    $('aOffset').textContent = fmtOffset(a.offsetMs);
    const sl = $('aSlider'); sl.min = (a.baseMs - 30000) / 1000; sl.max = (a.baseMs + 30000) / 1000; sl.value = a.offsetMs / 1000;
    $('aStatus').textContent = HOW[a.how ?? 'none'] ?? HOW.none;
    $('aReset').disabled = a.nudgeMs === 0;
  }
  async function changeAngle(next, persist = true) {
    const meta = targetMeta(); if (!meta) return;
    meta.angles = meta.angles.map(x => x.id === next.id ? next : x);
    if (st.run && st.run.angle.id === next.id) { st.run.angle = next; retarget(); }
    paintAlign(next);
    if (persist) { try { await videos.patchAngle(meta.id, next.id, { baseMs: next.baseMs, nudgeMs: next.nudgeMs, offsetMs: next.offsetMs, how: next.how }); } catch (_) { toast('Could not save that change'); } }
  }
  const curAngle = () => { const m = targetMeta(); return m && angleOf(m); };
  function nudge(deltaMs) { const a = curAngle(); if (a) { clipFile = null; changeAngle(stepNudge(a, deltaMs)); } }

  async function importAngle(file) {
    const meta = targetMeta(); if (!meta || !file) return;
    const btn = $('aAdd'), old = angleOf(meta);
    if (old && !confirm('Replace the second angle of this recording?')) return;
    btn.disabled = true; btn.textContent = 'Importing…';
    try {
      await checkSpace(file.size);
      const info = await inspectFile(file);
      const angle = describeAngle(file, info, meta, `a${Date.now().toString(36)}`);
      if (old) { try { await videos.removeAngle(meta.id, old.id); } catch (_) { /* replaced below */ } }
      try { await videos.addAngle(meta.id, angle, file); }
      catch (e) { throw new AngleError('nospace', e?.name === 'QuotaExceededError' ? 'Not enough free storage for that video.' : 'Could not store that video.'); }
      meta.angles = [angle];
      unloadFarKeepUi(); st.mode = 'both'; st.alignOpen = true; clipFile = null; needTap = false;
      toast(angle.how ? 'Second angle added' : 'Second angle added, not aligned yet');
      onStorageChanged?.();
      const first = st.cur && st.cur.meta === meta ? st.cur : visible().find(x => x.meta === meta);
      if (first) await play(first); else paintAngles();
      $('angleAlign').scrollIntoView?.({ block: 'nearest' });
    } catch (e) { toast(e instanceof AngleError ? e.message : 'Could not add that video'); }
    finally { btn.disabled = false; paintAngles(); $('aFile').value = ''; }
  }
  function unloadFarKeepUi() { player2.pause(); if (st.farUrl) URL.revokeObjectURL(st.farUrl); st.farUrl = st.farKey = st.farBlob = null; st.run = null; clapPending = null; $('aClapOut').hidden = true; }
  async function removeAngle() {
    const meta = targetMeta(), a = meta && angleOf(meta); if (!a) return;
    if (!confirm('Remove the second angle from this recording? The main video and score stay.')) return;
    try { await videos.removeAngle(meta.id, a.id); } catch (_) { toast('Could not remove it'); return; }
    meta.angles = []; unloadFarKeepUi(); st.mode = 'near'; st.alignOpen = false; clipFile = null; needTap = false;
    onStorageChanged?.(); toast('Second angle removed');
    if (st.cur) await play(st.cur); else paintAngles();
  }

  async function syncByClap() {
    const meta = targetMeta(), a = meta && angleOf(meta); if (!meta || !a) return;
    const btn = $('aClap'); btn.disabled = true; btn.textContent = 'Listening…'; $('aClapOut').hidden = true; clapPending = null;
    const say = t => { $('aClapText').textContent = t; $('aClapOut').hidden = false; $('aClapUse').hidden = $('aClapKeep').hidden = true; };
    const clock = ms => clipTime(ms) + '.' + String(Math.floor(ms % 1000 / 100));
    try {
      const nearBlob = meta.blob ?? await videos.getBlob(meta.id), farBlob = await videos.getAngleBlob(meta.id, a.id);
      if (!nearBlob || !farBlob) throw new AngleError('decode', 'Video not found');
      if (meta.hasAudio === false) { say('The Near video has no sound, so it cannot be synced by clap. Keeping the current alignment.'); return; }
      if (a.hasAudio === false) { say('The Far video has no sound, so it cannot be synced by clap. Keeping the current alignment.'); return; }
      const near = await clapIn(nearBlob).catch(e => { if (e instanceof AngleError) throw Object.assign(e, { side: 'Near' }); throw e; });
      if (!near) { say('No clear clap found in the first minute of the Near video. Keeping the current alignment.'); return; }
      // With a start-time estimate, only look near where the clap should be in Far (ball hits are sharp too); otherwise the whole minute.
      const guess = a.how ? { aroundMs: near.tMs - a.baseMs, radiusMs: 3000 } : {};
      const far = await clapIn(farBlob, {}, guess).catch(e => { if (e instanceof AngleError) throw Object.assign(e, { side: 'Far' }); throw e; });
      if (!far) { say(`No clear clap found in the Far video${a.how ? ' near where the start times say it should be' : ' in its first minute'}, or it has no sound. Keeping the current alignment.`); return; }
      const offset = Math.round(near.tMs - far.tMs);
      clapPending = offset;
      const diff = Math.abs(offset - a.offsetMs);
      $('aClapText').textContent = `Clap at ${clock(near.tMs)} in Near and ${clock(far.tMs)} in Far gives ${fmtOffset(offset)} (now ${fmtOffset(a.offsetMs)}${diff >= 100 ? `, ${(diff / 1000).toFixed(1)} s apart` : ''}).${a.how ? '' : ' No start time to cross-check, so make sure both heard the same clap.'}`;
      $('aClapOut').hidden = false; $('aClapUse').hidden = $('aClapKeep').hidden = false;
    } catch (e) { say(`${e.side ? `${e.side}: ` : ''}${e instanceof AngleError ? e.message : 'Could not read the sound.'} Keeping the current alignment.`); }
    finally { btn.disabled = false; btn.textContent = 'Sync by clap'; }
  }
  function useClap(accept) {
    $('aClapOut').hidden = true;
    const a = curAngle(), off = clapPending; clapPending = null;
    if (!accept || !a || off == null) return;
    clipFile = null; changeAngle(withBase(a, off, 'clap')); toast('Aligned by clap');
  }

  // ---- court lines + line review ----
  const calibOf = meta => normalizeCalib(meta.calib);
  function paintCourt() {
    if (!st.cur) { ovl.setCourt(null); return; }
    const c = calibOf(st.cur.meta);
    ovl.setCourt(c ? makeCourt(c.corners, c.kind) : null);
    $('cOverlay').disabled = !c; $('cOverlay').setAttribute('aria-pressed', String(!!c && ovl.visible));
    $('cCalib').textContent = c ? 'Edit court' : 'Mark court';
  }
  // Mark/edit the court on a still of this recording; `done(calib)` runs after saving.
  function editCourt(done) {
    if (!st.cur || !st.url) { toast('Play a clip first'); return; }
    const { meta, clip } = st.cur, old = calibOf(meta), url = st.url;
    openCalibration({
      kind: old?.kind ?? 'doubles', corners: old?.corners ?? [],
      async prepare(v) {
        v.src = url;
        await new Promise((res, rej) => { v.onloadedmetadata = res; v.onerror = () => rej(new Error('decode')); });
        await new Promise(res => { v.onseeked = res; v.currentTime = Math.max(0, clip.startMs / 1000); });
      },
      onSave: async ({ kind, corners }) => {
        const vid = { orientation: player.videoHeight > player.videoWidth ? 'portrait' : 'landscape', lens: meta.video?.lens ?? settings.lens?.() ?? 'wide' };
        const calib = makeCalib(kind, corners, vid);
        await patchMeta(meta, { calib }); settings.remember?.(calib); paintCourt(); done?.(calib);
        toast('Court saved. Keep the camera still: the lines only match while it does not move.');
      },
      onError: () => toast('Could not open this video'),
    });
  }
  function review() {
    if (!st.cur || !st.blob) { toast('Play a clip first'); return; }
    const { meta, clip } = st.cur; player.pause();
    openReview({
      blob: st.blob, meta, clip, win: playWindow(clip, meta.durationMs, meta.trims?.[clip.pid]), title: st.title,
      calib: calibOf(meta), lineSuggest: !!settings.lineSuggest?.(), toast,
      onBounce: (pid, b) => patchMeta(meta, { bounces: { ...(meta.bounces ?? {}), [pid]: b ? { t: b.t, ...(b.x != null ? { x: b.x, y: b.y } : {}) } : undefined } }),
      editCourt,
      onClose: () => paintCourt(),
    });
  }

  // ---- ball trail (experimental; on demand, per clip; draws nothing when the track is not trustworthy) ----
  const TRACE_MAX_SEC = 10;
  const calibSig = meta => { const c = calibOf(meta); return c ? `${c.kind}:${c.corners.map(p => p.map(v => Math.round(v * 1000)).join(',')).join(';')}` : ''; };
  // Cached trace for this clip, only valid for the same play window and calibration.
  const trailFor = (meta, pid, w) => { const c = meta.trail?.[pid]; return c && c.v === 1 && c.s === w.startMs && c.e === w.endMs && c.sig === calibSig(meta) ? c : null; };
  // Same window play() uses: the end is clamped to what the player really has (a live snapshot or the last clip can be shorter than meta.durationMs).
  const curWin = () => playWindow(st.cur.clip, Math.min(st.cur.meta.durationMs, (player.duration || Infinity) * 1000), st.cur.meta.trims?.[st.cur.clip.pid]);
  function trailReset() { trail.ctl?.abort(); trail = { on: false, ctl: null }; trailLayer.clear(); paintTrailUi(); }
  function paintTrailUi(note = '') {
    const b = $('cTrail'), n = $('trailNote'), busy = !!trail.ctl;
    b.setAttribute('aria-pressed', String(trail.on && !busy));
    b.textContent = busy ? 'Cancel' : 'Ball trail (experimental)';
    n.hidden = !note; n.textContent = note;
  }
  function paintTrail() {
    if (!st.cur) return;
    const c = trailFor(st.cur.meta, st.cur.clip.pid, curWin());
    if (c?.ok) { trailLayer.set(c.pts, true); paintTrailUi(); }
    else { trailLayer.clear(); paintTrailUi(c ? 'Could not follow the ball in this clip' : ''); }
  }
  async function toggleTrail() {
    if (!st.cur || !st.blob) { toast('Play a clip first'); return; }
    if (trail.ctl) { trail.ctl.abort(); return; }            // Cancel
    if (trail.on) { trail.on = false; trailLayer.clear(); paintTrailUi(); return; }
    const { meta, clip } = st.cur, w = curWin();
    trail.on = true;
    if (!trailFor(meta, clip.pid, w)) {
      const ctl = new AbortController(), mine = trail; trail.ctl = ctl; player.pause();
      paintTrailUi('Tracing ball… 0%');
      try {
        const cal = calibOf(meta), court = cal ? makeCourt(cal.corners, cal.kind) : null;
        const from = Math.max(w.startMs, w.endMs - TRACE_MAX_SEC * 1000) / 1000;
        const scan = await scanClip({ blob: st.blob, from, to: w.endMs / 1000, fps: 30, signal: ctl.signal, onProgress: f => { if (trail.ctl === ctl) $('trailNote').textContent = `Tracing ball… ${Math.round(f * 100)}%`; } });
        const r = traceFromScan(scan, court);
        const rec = { v: 1, s: w.startMs, e: w.endMs, sig: calibSig(meta), ok: r.ok, cov: Math.round(r.coverage * 100) / 100, pts: r.ok ? packTrack(r.track) : [] };
        meta.trail = { ...(meta.trail ?? {}), [clip.pid]: rec };
        try { await videos.patch(meta.id, { trail: meta.trail }); } catch (_) { /* cache is only a convenience */ }
      } catch (e) {
        if (trail !== mine) return; // the user moved to another clip: trailReset() already cleaned up, say nothing
        trail.ctl = null;
        if (e?.name === 'AbortError') { trail.on = false; trailLayer.clear(); paintTrailUi('Cancelled'); } else { trail.on = false; paintTrailUi('Could not trace this clip'); }
        return;
      }
      trail.ctl = null;
      if (st.cur?.clip.pid !== clip.pid || st.cur?.meta.id !== meta.id) return;
      paintTrail(); play(st.cur); return;
    }
    paintTrail();
  }

  // ---- AI assist (optional, suggestions only: never touches the score, never speaks) ----
  const blobBase64 = blob => new Promise((res, rej) => {
    const r = new FileReader(); r.onload = () => res(String(r.result).split(',')[1] ?? ''); r.onerror = () => rej(r.error); r.readAsDataURL(blob);
  });
  function paintAi() {
    const cfg = settings.ai?.() ?? {}, on = !!(cfg.enabled && cfg.key);
    $('clipAi').hidden = !on || !st.cur;
    if (!on || !st.cur) return;
    const { meta, clip } = st.cur, r = meta.ai?.[clip.pid];
    $('cAnalyse').disabled = aiBusy; $('cAnalyse').textContent = aiBusy ? 'Analysing…' : r ? 'Analyse again' : 'Analyse with AI';
    $('aiOut').hidden = !r; if (!r) return;
    const cmp = compareWinner(r, clip), name = i => st.names[i] || `Player ${i + 1}`;
    const w = $('aiWinner'); w.replaceChildren(); w.classList.remove('warn');
    if (cmp.status === 'unknown') w.textContent = 'Winner guess: unclear';
    else {
      w.textContent = `Winner guess: ${name(cmp.predicted)}`;
      if (cmp.status === 'disagree') { w.classList.add('warn'); w.textContent += ` ⚠ differs from your score (${name(clip.winner)}). Score unchanged.`; }
    }
    $('aiNote').textContent = r.note || 'No note.';
    $('aiShots').textContent = `${r.shots != null ? `About ${r.shots} shots. ` : ''}AI suggestion, can be wrong.`;
    const can = !!trimFromSuggestion(r, clip);
    $('aiTrim').hidden = !can; $('aiUndo').hidden = !(aiUndo && aiUndo.rec === meta.id && aiUndo.pid === clip.pid);
  }
  async function analyse() {
    if (!st.cur || !st.blob || aiBusy) return;
    const cfg = settings.ai?.() ?? {}; if (!cfg.enabled || !cfg.key) return;
    const { meta, clip } = st.cur, blob0 = st.blob, w = playWindow(clip, meta.durationMs, meta.trims?.[clip.pid]);
    aiBusy = true; paintAi();
    try {
      const type = blob0.type || meta.mime || '';
      if (!type.includes('mp4')) throw new AiError('nocut');
      let cut; try { cut = await cutMp4(blobSource(blob0), w.startMs, w.endMs); } catch (_) { cut = null; }
      if (!cut) throw new AiError('nocut');
      const file = new Blob(cut.parts, { type: 'video/mp4' });
      if (!fitsInline(file.size)) { toast(`${aiErrorMessage('toobig')} (${formatBytes(file.size)}, limit ${formatBytes(MAX_INLINE_BYTES)})`); return; }
      const base64 = await blobBase64(file);
      const res = await analyseClip({ fetchImpl: (u, i) => fetch(u, i), key: cfg.key, model: cfg.model, base64, bytes: file.size, mime: 'video/mp4', clipSec: cut.durationMs / 1000, online: navigator.onLine !== false });
      const saved = { ...res, absStartMs: res.startSec != null ? Math.round(cut.startMs + res.startSec * 1000) : null, absEndMs: res.endSec != null ? Math.round(cut.startMs + res.endSec * 1000) : null, model: cfg.model, at: Date.now() };
      await patchMeta(meta, { ai: { ...(meta.ai ?? {}), [clip.pid]: saved } });
      toast('AI suggestion ready');
    } catch (e) { toast(e instanceof AiError ? e.message : aiErrorMessage('rejected')); }
    finally { aiBusy = false; if (st.cur) paintAi(); }
  }
  async function applyAiTrim() {
    if (!st.cur) return; const { meta, clip } = st.cur, r = meta.ai?.[clip.pid], t = trimFromSuggestion(r, clip);
    if (!t) return;
    aiUndo = { rec: meta.id, pid: clip.pid, prev: meta.trims?.[clip.pid] ?? null };
    await patchMeta(meta, { trims: { ...(meta.trims ?? {}), [clip.pid]: t } });
    toast('Trimmed to the suggestion. Undo trim puts it back.'); play(st.cur);
  }
  async function undoAiTrim() {
    if (!st.cur || !aiUndo || aiUndo.rec !== st.cur.meta.id || aiUndo.pid !== st.cur.clip.pid) return;
    const { meta } = st.cur, { pid, prev } = aiUndo, trims = { ...(meta.trims ?? {}) };
    if (prev) trims[pid] = prev; else delete trims[pid];
    aiUndo = null; await patchMeta(meta, { trims }); play(st.cur);
  }

  // ---- wiring (once) ----
  $('cAnalyse').onclick = analyse; $('aiTrim').onclick = applyAiTrim; $('aiUndo').onclick = undoAiTrim;
  $('cTrail').onclick = toggleTrail;
  $('cReview').onclick = review; $('cCalib').onclick = () => editCourt();
  $('cOverlay').onclick = () => { ovlWanted = !ovl.visible; ovl.setVisible(ovlWanted); $('cOverlay').setAttribute('aria-pressed', String(ovl.visible)); };
  $('cPrev').onclick = () => step(-1); $('cNext').onclick = () => step(1);
  $('cSpeed').onclick = () => { st.speed = (st.speed + 1) % SPEEDS.length; player.playbackRate = player2.playbackRate = SPEEDS[st.speed]; $('cSpeed').textContent = `${SPEEDS[st.speed]}×`; };
  $('cStar').onclick = toggleStar;
  $('trimLeadMinus').onclick = () => trim('lead', -1000); $('trimLeadPlus').onclick = () => trim('lead', 1000);
  $('trimTailMinus').onclick = () => trim('tail', -1000); $('trimTailPlus').onclick = () => trim('tail', 1000);
  $('cShare').onclick = shareClip; $('cExport').onclick = exportAll;
  $('aAdd').onclick = () => $('aFile').click();
  $('aFile').onchange = () => importAngle($('aFile').files[0]);
  $('aAlignBtn').onclick = () => { st.alignOpen = !st.alignOpen; paintAngles(); };
  $('aMinus').onclick = () => nudge(-100); $('aPlus').onclick = () => nudge(100);
  $('aReset').onclick = () => { const a = curAngle(); if (a) { clipFile = null; changeAngle(resetNudge(a)); } };
  $('aSlider').oninput = () => { const a = curAngle(); if (a) changeAngle(withNudge(a, Math.round($('aSlider').value * 1000) - a.baseMs), false); };
  $('aSlider').onchange = () => { const a = curAngle(); if (a) { clipFile = null; changeAngle(a); } };
  $('aClap').onclick = syncByClap; $('aClapUse').onclick = () => useClap(true); $('aClapKeep').onclick = () => useClap(false);
  $('aRemove').onclick = removeAngle;
  let sx = 0, sy = 0;
  const wrap = $('playerWrap');
  wrap.addEventListener('touchstart', e => { sx = e.changedTouches[0].clientX; sy = e.changedTouches[0].clientY; }, { passive: true });
  wrap.addEventListener('touchend', e => {
    const dx = e.changedTouches[0].clientX - sx, dy = e.changedTouches[0].clientY - sy;
    if (Math.abs(dx) > 60 && Math.abs(dy) < 50) step(dx < 0 ? 1 : -1); // swipe left = next point
  }, { passive: true });

  return {
    release,
    // load(): Promise<meta[]>. live: reading an unfinished match (no delete, Refresh instead).
    async show({ load, live, names, title, historyId, onDeleted }) {
      const tokenLoad = load;
      release();
      st = { ...st, live, names, title, historyId, load, filter: 'all' };
      $('dClips').hidden = true;
      let metas;
      try { metas = await load(); } catch (_) { return; }
      if (st.load !== tokenLoad) return;
      metas.sort((a, b) => a.createdAt - b.createdAt);
      st.metas = metas;
      if (!live && !metas.length) return;
      renderFilters(); renderList();
      const b = $('dDelVideo');
      if (live) { b.textContent = 'Refresh'; b.onclick = () => this.show({ load, live, names, title, historyId, onDeleted }); }
      else {
        const total = metas.reduce((s, x) => s + metaBytes(x), 0);
        b.textContent = 'Delete video';
        b.onclick = async () => {
          if (!confirm(`Delete the video of this match (${formatBytes(total)})? The score stays.`)) return;
          release(); try { await videos.removeByHistory(historyId); } catch (_) { /* gone anyway */ } $('dClips').hidden = true; onDeleted?.(); toast('Video deleted');
        };
      }
      $('dClips').hidden = false;
    },
  };
}
