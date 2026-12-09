// Point-by-point clip viewer: one <video> over the single recording, seek to each clip's padded window.
// DOM ids live in index.html (#dClips and children). Recording metas come from the caller as
// {id, entries, durationMs, size, stars, trims, createdAt, blob?}; `blob` is set for a live snapshot.
import { clipsFor, clipTime, playWindow, filterClips } from './recording-timeline.js';
import { shareText } from './video-policy.js';
import { isDone } from './video-store.js';

const $ = id => document.getElementById(id);
const SPEEDS = [1, 0.5];
const FILTERS = [['all', 'All'], ['starred', '★ Starred'], ['bp', 'Break points']];

export function createClipViewer({ videos, toast, formatBytes }) {
  const player = $('clipPlayer');
  let st = { metas: [], filter: 'all', cur: null, url: null, rec: null, live: false, names: ['', ''], title: '', historyId: null, load: null, speed: 0 };
  let exportFiles = null;

  const stars = meta => new Set(meta.stars ?? []);
  const visible = () => st.metas.flatMap(meta =>
    filterClips(clipsFor(meta.entries, meta.id, meta.durationMs), st.filter, stars(meta)).map(clip => ({ meta, clip })));

  function release() {
    player.pause(); player.removeAttribute('src'); player.load(); player.hidden = true; player.ontimeupdate = null;
    if (st.url) URL.revokeObjectURL(st.url);
    st = { ...st, url: null, rec: null, cur: null };
    exportFiles = null;
    for (const id of ['clipTools', 'clipTrim', 'clipNow', 'cShare']) $(id).hidden = true;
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
        player.src = st.url; player.hidden = false;
        await new Promise((res, rej) => { player.onloadedmetadata = res; player.onerror = () => rej(new Error('decode')); });
      }
      st.cur = item;
      const dur = Math.min(meta.durationMs, (player.duration || Infinity) * 1000);
      const w = playWindow(clip, dur, meta.trims?.[clip.pid]);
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
    $('clipTrim').hidden = false; $('cShare').hidden = false;
    $('clipNow').textContent = `${clip.n}. ${clip.label}`;
    $('trimLead').textContent = `${Math.round((clip.startMs - w.startMs) / 1000)}s`;
    $('trimTail').textContent = `${Math.round((w.endMs - clip.endMs) / 1000)}s`;
    const starred = stars(meta).has(clip.pid);
    $('cStar').textContent = starred ? '★' : '☆'; $('cStar').setAttribute('aria-pressed', String(starred));
    $('cStar').setAttribute('aria-label', starred ? 'Remove star from this point' : 'Star this point');
    $('cSpeed').textContent = `${SPEEDS[st.speed]}×`;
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
  // iOS cannot cut a clip out of a MediaRecorder file without re-encoding, so Share clip sends the whole
  // recording with the start time in the message. The blob is already loaded for playback, so the share
  // call stays inside the tap.
  async function shareClip() {
    if (!st.cur || !st.blob) { toast('Play a clip first'); return; }
    const { meta, clip } = st.cur, i = st.metas.indexOf(meta);
    const file = new File([st.blob], fileName(meta, i), { type: st.blob.type || meta.mime });
    try { await shareFiles([file], shareText(clip, st.title)); } catch (_) { toast('Could not share the video'); }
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

  // ---- wiring (once) ----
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
