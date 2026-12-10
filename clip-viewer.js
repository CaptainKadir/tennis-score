// Point-by-point clip viewer: one <video> over the single recording, seek to each clip's padded window.
// DOM ids live in index.html (#dClips and children). Recording metas come from the caller as
// {id, entries, durationMs, size, stars, trims, createdAt, blob?}; `blob` is set for a live snapshot.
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
import { analyseClip, AiError, aiErrorMessage, compareWinner, trimFromSuggestion, fitsInline, MAX_INLINE_BYTES } from './ai-assist.js';

const $ = id => document.getElementById(id);
const SPEEDS = [1, 0.5];
const FILTERS = [['all', 'All'], ['starred', '★ Starred'], ['bp', 'Break points']];

export function createClipViewer({ videos, toast, formatBytes, settings = {} }) {
  const player = $('clipPlayer');
  const ovl = createOverlay(player);
  const trailLayer = createTrailLayer(player);
  let trail = { on: false, ctl: null }; // experimental ball trail: off per clip until asked, one scan at a time
  ovl.setVisible(false); // watching clips: no court lines by default; the 'Court lines' button turns them on, Review line shows them
  let st = { metas: [], filter: 'all', cur: null, url: null, rec: null, live: false, names: ['', ''], title: '', historyId: null, load: null, speed: 0 };
  let exportFiles = null;
  let aiUndo = null, aiBusy = false; // aiUndo: {rec, pid, prev} the trim before 'Trim to suggested'
  let needTap = false, clipFile = null; // {key, file} prepared single-point file, kept so a second tap can share it inside a fresh gesture

  const stars = meta => new Set(meta.stars ?? []);
  const visible = () => st.metas.flatMap(meta =>
    filterClips(clipsFor(meta.entries, meta.id, meta.durationMs), st.filter, stars(meta)).map(clip => ({ meta, clip })));

  function release() {
    player.pause(); player.removeAttribute('src'); player.load(); player.hidden = true; player.ontimeupdate = null;
    if (st.url) URL.revokeObjectURL(st.url);
    st = { ...st, url: null, rec: null, cur: null };
    exportFiles = null; clipFile = null; needTap = false; player.classList.remove('portrait');
    for (const id of ['clipTools', 'clipTrim', 'clipNow', 'cShare', 'clipLine', 'clipAi', 'clipTrail']) $(id).hidden = true;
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
      player.ontimeupdate = () => { if (player.currentTime >= w.endMs / 1000 - 0.05) { player.pause(); player.ontimeupdate = null; } };
      player.currentTime = w.startMs / 1000;
      await player.play().catch(() => {}); // controls stay visible if the browser wants a tap
      paintNow(w);
      for (const b of $('clipList').querySelectorAll('button[data-pid]')) b.classList.toggle('on', b.dataset.pid === clip.pid && b.dataset.rec === meta.id);
    } catch (_) { toast('Could not play this video'); }
  }

  function paintNow(w) {
    const { meta, clip } = st.cur;
    $('clipNow').hidden = $('clipTools').hidden = false;
    $('clipTrim').hidden = false; $('cShare').hidden = false; $('clipLine').hidden = false; $('clipTrail').hidden = false;
    if (clipFile && !clipFile.key.startsWith(`${meta.id}|${clip.pid}|`)) clipFile = null, needTap = false;
    $('cShare').textContent = needTap ? 'Tap again to save' : 'Save clip';
    $('clipNow').textContent = `${clip.n}. ${clip.label}`;
    if (!meta.hasAudio) { const s = document.createElement('span'); s.className = 'nosound'; s.textContent = 'No sound (recorded without the microphone)'; $('clipNow').append(' ', s); }
    $('trimLead').textContent = `${Math.round((clip.startMs - w.startMs) / 1000)}s`;
    $('trimTail').textContent = `${Math.round((w.endMs - clip.endMs) / 1000)}s`;
    const starred = stars(meta).has(clip.pid);
    $('cStar').textContent = starred ? '★' : '☆'; $('cStar').setAttribute('aria-pressed', String(starred));
    $('cStar').setAttribute('aria-label', starred ? 'Remove star from this point' : 'Star this point');
    $('cSpeed').textContent = `${SPEEDS[st.speed]}×`;
    paintAi();
    const idx = visible().findIndex(x => x.clip.pid === clip.pid && x.meta.id === meta.id);
    $('cPrev').disabled = idx <= 0; $('cNext').disabled = idx < 0 || idx >= visible().length - 1;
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
    const total = metas.reduce((s, x) => s + x.size, 0), n = metas.reduce((s, x) => s + x.entries.length, 0);
    $('clipSize').textContent = st.live ? `${n} point${n === 1 ? '' : 's'} so far. Refresh for new ones.` : `${formatBytes(total)} on this phone. Not included in Backup.`;
    $('cExport').hidden = st.live || !doneMetas.length;
    $('cExport').textContent = 'Export video';
    exportFiles = null;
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
    const w = playWindow(clip, meta.durationMs, meta.trims?.[clip.pid]);
    const key = `${meta.id}|${clip.pid}|${w.startMs}|${w.endMs}`;
    if (clipFile?.key === key) return clipFile;
    const type = st.blob.type || meta.mime || '';
    const whole = (why) => {
      if (why) toast(why);
      return { key, text: clipShareText(clip, st.title, { whole: true }), file: new File([st.blob], fileName(meta, i), { type }) };
    };
    if (!type.includes('mp4')) return (clipFile = whole(type.includes('webm') ? 'This browser records WebM, which cannot be cut: sharing the whole recording' : ''));
    try {
      const cut = await cutMp4(blobSource(st.blob), w.startMs, w.endMs);
      if (!cut) return (clipFile = whole('Could not cut this clip: sharing the whole recording'));
      if (meta.hasAudio && !cut.audioFragments) return (clipFile = whole('Could not keep the sound in this cut: sharing the whole recording'));
      const blob = new Blob(cut.parts, { type: 'video/mp4' });
      const dur = await probe(blob);
      if (!dur || dur < cut.durationMs * 0.5) return (clipFile = whole('The cut clip would not play: sharing the whole recording'));
      return (clipFile = { key, text: clipShareText(clip, st.title, { whole: false, offsetMs: cut.offsetMs }), file: new File([blob], clipFileName(st.names, clip.n, 'mp4', part), { type: 'video/mp4' }) });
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
  $('cOverlay').onclick = () => { ovl.setVisible(!ovl.visible); $('cOverlay').setAttribute('aria-pressed', String(ovl.visible)); };
  $('cPrev').onclick = () => step(-1); $('cNext').onclick = () => step(1);
  $('cSpeed').onclick = () => { st.speed = (st.speed + 1) % SPEEDS.length; player.playbackRate = SPEEDS[st.speed]; $('cSpeed').textContent = `${SPEEDS[st.speed]}×`; };
  $('cStar').onclick = toggleStar;
  $('trimLeadMinus').onclick = () => trim('lead', -1000); $('trimLeadPlus').onclick = () => trim('lead', 1000);
  $('trimTailMinus').onclick = () => trim('tail', -1000); $('trimTailPlus').onclick = () => trim('tail', 1000);
  $('cShare').onclick = shareClip; $('cExport').onclick = exportAll;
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
        const total = metas.reduce((s, x) => s + x.size, 0);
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
