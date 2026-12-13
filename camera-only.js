// "Camera only": the second phone (opponent's side) records the whole match with no scoring. Reuses createRecorder and the
// video store. Each take keeps its absolute start time (recorder.startedAt) in its meta (cameraOnly:true, matchKey/historyId null,
// so it never shows up as a scored match) and, when shared, inside the mp4 itself (mp4-time.js) and in the file name.
import { isDone } from './video-store.js';
import { stampStart } from './mp4-time.js';
import { cameraFileName, metaBytes } from './angles.js';
import { clipTime } from './recording-timeline.js';
import { MESSAGES } from './recorder.js';
import { captureFields, captureWarning } from './capture-info.js';
import { VERSION } from './version.js';

const $ = id => document.getElementById(id);

export function createCameraOnly({ recorder, videos, getVideo, toast, formatBytes }) {
  const dlg = $('camonly');
  let saving = Promise.resolve(), timer = null, note = '', files = new Map(); // id -> prepared File (stamped), so a share tap can start at once
  const queue = fn => (saving = saving.then(fn).catch(() => {}));
  const ext = m => ((m || '').includes('webm') ? 'webm' : 'mp4');

  async function prepare(meta, blob) {
    const b = blob ?? await videos.getBlob(meta.id); if (!b) return null;
    const stamped = ext(meta.mime) === 'mp4' ? await stampStart(b, meta.startedAt ?? meta.createdAt) : b;
    const f = new File([stamped], cameraFileName(meta.startedAt ?? meta.createdAt, ext(meta.mime)), { type: stamped.type || meta.mime || 'video/mp4' });
    files.set(meta.id, f); return f;
  }
  async function shareFile(meta, btn) {
    try {
      const f = files.get(meta.id) ?? await prepare(meta);
      if (!f) { toast('Video not found'); return; }
      if (navigator.canShare && navigator.canShare({ files: [f] })) {
        try { await navigator.share({ files: [f], text: 'Second angle from Loxford Tennis Score' }); } catch (e) { if (!(e && e.name === 'AbortError')) throw e; }
      } else { const a = document.createElement('a'); a.href = URL.createObjectURL(f); a.download = f.name; document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 4000); }
      btn.textContent = 'Save to Files / Share';
    } catch (_) { btn.textContent = 'Tap again to save'; } // the share sheet wants a fresh tap if preparing took long: the file is kept
  }

  async function renderList() {
    const list = $('camList'); list.replaceChildren();
    let metas = []; try { metas = (await videos.listMeta()).filter(m => m.cameraOnly && isDone(m)).sort((a, b) => b.createdAt - a.createdAt); } catch (_) { /* no IndexedDB */ }
    $('camSaved').hidden = !metas.length;
    for (const m of metas) {
      const row = document.createElement('div'); row.className = 'camrow';
      const t = document.createElement('div'); t.className = 'camwhen';
      const when = new Date(m.startedAt ?? m.createdAt).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
      t.textContent = `${when} · ${clipTime(m.durationMs)} · ${formatBytes(metaBytes(m))}`;
      const share = document.createElement('button'); share.className = 'btn ghost'; share.textContent = 'Save to Files / Share';
      share.onclick = () => shareFile(m, share);
      const del = document.createElement('button'); del.className = 'linkbtn del'; del.textContent = 'Delete';
      del.onclick = async () => { if (!confirm('Delete this camera recording? It cannot be undone.')) return; files.delete(m.id); await videos.remove(m.id); renderList(); toast('Recording deleted'); };
      row.append(t, share, del); list.append(row);
    }
  }

  function paint() {
    const on = recorder.active;
    $('camRec').textContent = on ? `Stop · ${clipTime(recorder.elapsedMs())}` : 'Record';
    $('camRec').classList.toggle('stop', on); $('camRec').disabled = !on && !recorder.stream && !!note;
    $('camTime').textContent = on ? clipTime(recorder.elapsedMs()) : '';
    $('camNote').hidden = !note; $('camNote').textContent = note;
    const v = getVideo();
    $('camInfo').textContent = on ? 'Keep this screen open and the phone still. Sound is recorded too.' : `${v.orientation === 'portrait' ? 'Portrait' : 'Landscape'}, ${v.lens === 'ultra' ? 'ultra wide' : 'wide'} lens, ${v.fps} fps (change in Settings > Video). Start it before the match and keep it recording the whole time.`;
    $('camPreview').classList.toggle('portrait', recorder.info?.height ? recorder.info.height > recorder.info.width : v.orientation === 'portrait');
    $('camClose').textContent = on ? 'Stop and close' : 'Close';
  }

  async function startPreview() {
    note = ''; recorder.configure(getVideo());
    try { await recorder.preview(); $('camPreview').srcObject = recorder.stream; $('camPreview').play().catch(() => {}); }
    catch (e) { note = MESSAGES[e.code] ?? MESSAGES.failed; }
    paint();
  }
  async function begin() {
    note = '';
    try { await recorder.start(); }
    catch (e) { note = MESSAGES[e.code] ?? MESSAGES.failed; toast(note); paint(); return; }
    const v = getVideo(), i = recorder.info, id = recorder.id;
    const orientation = i?.height ? (i.height > i.width ? 'portrait' : 'landscape') : v.orientation;
    $('camPreview').srcObject = recorder.stream; $('camPreview').play().catch(() => {});
    queue(() => videos.create({ id, cameraOnly: true, matchKey: null, historyId: null, startedAt: recorder.startedAt, mime: recorder.mime, durationMs: 0, size: 0, entries: [], stars: [], trims: {}, bounces: {}, fps: i?.fps ?? v.fps, ...(({ width, height, appVersion }) => ({ width, height, appVersion }))(captureFields(i, VERSION)), hasAudio: recorder.hasAudio, video: { ...v, orientation }, status: 'recording', createdAt: Date.now() }));
    navigator.storage?.persist?.().catch?.(() => {});
    const msg = [i?.lensNotice, i?.micNotice, ...(i?.warnings ?? [])].filter(Boolean).join('. '); if (msg) toast(msg);
    note = captureWarning(captureFields(i, VERSION));
    paint();
  }
  async function end(notice = '') {
    const startedAt = recorder.startedAt, out = await recorder.stop();
    $('camPreview').srcObject = null;
    if (!out) { paint(); return; }
    await queue(async () => {
      try {
        await videos.finalize(out.id, out.blob, { mime: out.mime, durationMs: out.durationMs, size: out.size });
        toast(`Saved (${formatBytes(out.size)}). Send it to the main phone.`);
      } catch (_) { toast('Storage is full: recording not saved yet. It is recovered when space frees up'); }
    });
    note = notice;
    await prepare({ id: out.id, mime: out.mime, startedAt }, out.blob).catch(() => {});
    await renderList(); paint();
    if (!dlg.open) return;
    startPreview();
  }

  recorder.on('chunk', ch => queue(() => videos.appendChunk(ch.id, ch.seq, ch.blob, { size: ch.size, durationMs: ch.durationMs })));
  recorder.on('interrupt', reason => {
    if (!recorder.active) return;
    end({ background: 'Recording stopped when the app left the screen. Footage so far is saved.', lowstorage: 'Recording stopped: storage is full. Footage so far is kept.', ended: 'Recording stopped: the camera was taken away. Footage so far is saved.' }[reason] ?? 'Recording stopped. Footage so far is saved.');
  });
  recorder.on('change', paint);

  $('camRec').onclick = () => { if (recorder.active) end(); else begin(); };
  $('camClose').onclick = async () => {
    if (recorder.active) { if (!confirm('Stop the recording and close?')) return; dlg.dataset.closing = '1'; await end(); }
    dlg.close();
  };
  dlg.addEventListener('close', () => {
    clearInterval(timer); timer = null; delete dlg.dataset.closing;
    if (recorder.active) end(); else recorder.discardPreview();
    $('camPreview').srcObject = null; files.clear();
  });
  // dialog cancel (Esc) while recording would lose nothing (close handler stops and saves), so no extra handling

  return {
    supported: () => recorder.supported(),
    async open() {
      $('camNote').hidden = true; dlg.showModal();
      await renderList(); startPreview();
      timer = setInterval(() => { if (recorder.active) paint(); }, 500);
    },
  };
}
