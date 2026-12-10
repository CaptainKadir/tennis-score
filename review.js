// Line review mode: a full-screen player for one point with frame stepping, slow motion, pinch/double-tap zoom with pan,
// the court-line overlay, a bounce marker, and (when switched on in Settings) the experimental "Suggest call".
import { makeCourt } from './court-homography.js';
import { createOverlay } from './court-ui.js';
import { clampT, zoomAt, pinchT } from './overlay-geom.js';
import { judge } from './bounce-detect.js';
import { suggestCall } from './suggest.js';
import { scanClip } from './ball-scan.js';
import { clipTime } from './recording-timeline.js';

const $ = id => document.getElementById(id);
const SPEEDS = [0.5, 0.25, 1];
const DISCLAIMER = 'Only a guess from phone video: it can be wrong. Not announced, score unchanged.';

export function verdictText(v, prefix) {
  if (!v) return '';
  const cm = Math.round(Math.abs(v.distCm));
  const where = v.nearest ? ` the ${v.nearest.name}` : ' the line';
  if (v.verdict === 'in') return `${prefix}: In (about ${cm} cm inside${where}).`;
  if (v.verdict === 'out') return `${prefix}: Out (about ${cm} cm beyond${where}).`;
  return `${prefix}: Too close to call (${v.reason}).`;
}

// opts: {blob, meta, clip, win: {startMs, endMs}, title, calib, lineSuggest, onBounce(pid, bounce|null), editCourt(onSaved), toast}
export function openReview(opts) {
  const { meta, clip, win, toast } = opts;
  const dlg = $('review'), stage = $('revStage'), wrap = $('revWrap'), video = $('revVideo');
  const fps = Math.round(meta.fps) || 30;
  const url = URL.createObjectURL(opts.blob);
  let ovl = null, court = opts.calib ? makeCourt(opts.calib.corners, opts.calib.kind) : null;
  let t = { s: 1, x: 0, y: 0 }, speed = 0, lastMT = null, rvfc = 0, placing = false, scanCtl = null, bounce = meta.bounces?.[clip.pid] ?? null;
  const size = () => ({ w: stage.clientWidth, h: stage.clientHeight });

  function applyT() {
    t = clampT(t, size(), size());
    wrap.style.transform = `translate(${t.x}px, ${t.y}px) scale(${t.s})`; wrap.style.setProperty('--inv', String(1 / t.s));
    $('rZoomLbl').textContent = `${Math.round(t.s * 10) / 10}×`;
  }
  const mt = () => lastMT ?? video.currentTime;
  function paintInfo() {
    const s = mt(), ms = Math.round(s * 1000);
    $('revInfo').textContent = `${clipTime(ms)}.${String(ms % 1000).padStart(3, '0')} · frame ${Math.round(s * fps)} · ${fps} fps${bounce ? ` · bounce ${clipTime(Math.round(bounce.t * 1000))}.${String(Math.round(bounce.t * 1000) % 1000).padStart(3, '0')}` : ''}`;
    const a = win.startMs / 1000, b = win.endMs / 1000, f = Math.min(1, Math.max(0, (s - a) / (b - a || 1)));
    $('revFill').style.width = `${f * 100}%`;
    const tick = $('revTick'); tick.hidden = !bounce; if (bounce) tick.style.left = `${Math.min(100, Math.max(0, (bounce.t - a) / (b - a || 1) * 100))}%`;
  }
  function paintMarker() {
    if (!ovl) return;
    ovl.setMarker(bounce && bounce.x != null ? { x: bounce.x, y: bounce.y, kind: bounce.kind ?? 'manual', label: bounce.label ?? 'Bounce' } : null);
  }
  const seekTo = s => { video.currentTime = Math.min(Math.max(0, s), (video.duration || Infinity) - 0.001); lastMT = null; };
  function step(d) { video.pause(); const m = mt(); seekTo(d > 0 ? m + 1.5 / fps : m - 0.5 / fps); }

  // ---- playback controls ----
  $('rPlay').onclick = () => { if (video.paused) video.play().catch(() => {}); else video.pause(); };
  const paintPlay = () => { $('rPlay').textContent = video.paused ? '▶' : '⏸'; $('rPlay').setAttribute('aria-label', video.paused ? 'Play' : 'Pause'); };
  video.onplay = video.onpause = paintPlay;
  video.onseeked = video.ontimeupdate = () => { if (rvfc === 0 || video.paused) paintInfo(); };
  $('rFrameBack').onclick = () => step(-1); $('rFrameFwd').onclick = () => step(1);
  $('rBack1').onclick = () => seekTo(video.currentTime - 1); $('rFwd1').onclick = () => seekTo(video.currentTime + 1);
  const paintSpeed = () => { video.playbackRate = SPEEDS[speed]; $('rSpeed').textContent = `${SPEEDS[speed]}×`; };
  $('rSpeed').onclick = () => { speed = (speed + 1) % SPEEDS.length; paintSpeed(); };
  const centre = () => ({ x: stage.clientWidth / 2, y: stage.clientHeight / 2 });
  $('rZoomIn').onclick = () => { const c = centre(); t = zoomAt(t, t.s * 1.5, c.x, c.y, size(), size()); applyT(); };
  $('rZoomOut').onclick = () => { const c = centre(); t = zoomAt(t, t.s / 1.5, c.x, c.y, size(), size()); applyT(); };
  $('rLines').onclick = () => { const on = !(ovl?.visible); ovl?.setVisible(on); $('rLines').setAttribute('aria-pressed', String(on)); };
  $('rLines').disabled = !court;

  // scrub bar
  const barSeek = e => { const r = $('revBar').getBoundingClientRect(), f = Math.min(1, Math.max(0, (e.clientX - r.left) / r.width)); video.pause(); seekTo((win.startMs + f * (win.endMs - win.startMs)) / 1000); };
  let scrubbing = false;
  $('revBar').onpointerdown = e => { scrubbing = true; $('revBar').setPointerCapture?.(e.pointerId); barSeek(e); };
  $('revBar').onpointermove = e => { if (scrubbing) barSeek(e); };
  $('revBar').onpointerup = $('revBar').onpointercancel = () => { scrubbing = false; };

  // ---- gestures: pinch zoom, pan, double-tap, tap to place the bounce ----
  const ptrs = new Map(); let pinch0 = null, panBase = null, tap = null, lastTap = null;
  const rel = e => { const r = stage.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top }; };
  const measure = () => { const [a, b] = [...ptrs.values()]; return { d: Math.hypot(a.x - b.x, a.y - b.y), cx: (a.x + b.x) / 2, cy: (a.y + b.y) / 2 }; };
  stage.onpointerdown = e => {
    e.preventDefault(); stage.setPointerCapture?.(e.pointerId); ptrs.set(e.pointerId, rel(e));
    if (ptrs.size === 2) { pinch0 = { ...measure(), t: { ...t } }; tap = null; panBase = null; }
    else { const p = rel(e); panBase = { x: p.x, y: p.y, t: { ...t } }; tap = { x: p.x, y: p.y, at: performance.now(), moved: false }; }
  };
  stage.onpointermove = e => {
    if (!ptrs.has(e.pointerId)) return; e.preventDefault(); ptrs.set(e.pointerId, rel(e));
    if (ptrs.size === 2 && pinch0) { t = pinchT(pinch0.t, pinch0, measure(), size(), size()); applyT(); }
    else if (ptrs.size === 1 && panBase) {
      const p = ptrs.values().next().value, dx = p.x - panBase.x, dy = p.y - panBase.y;
      if (tap && Math.hypot(dx, dy) > 8) tap.moved = true;
      if (t.s > 1) { t = clampT({ s: panBase.t.s, x: panBase.t.x + dx, y: panBase.t.y + dy }, size(), size()); applyT(); }
    }
  };
  stage.onpointerup = stage.onpointercancel = e => {
    const had = ptrs.has(e.pointerId); const p = ptrs.get(e.pointerId); ptrs.delete(e.pointerId);
    if (ptrs.size < 2) pinch0 = null;
    if (!had || e.type === 'pointercancel') { tap = null; return; }
    if (ptrs.size === 0 && tap && !tap.moved && performance.now() - tap.at < 400) {
      const now = performance.now();
      if (placing) place(p);
      else if (lastTap && now - lastTap.at < 320 && Math.hypot(lastTap.x - p.x, lastTap.y - p.y) < 30) {
        t = t.s > 1.05 ? { s: 1, x: 0, y: 0 } : zoomAt(t, 3, p.x, p.y, size(), size()); applyT(); lastTap = null;
      } else lastTap = { x: p.x, y: p.y, at: now };
    }
    if (ptrs.size === 0) { tap = null; panBase = null; }
  };

  // ---- bounce marker ----
  function manualVerdict() {
    if (!bounce || bounce.x == null || !court) return '';
    return `${verdictText(judge(court, [bounce.x, bounce.y], { frame: { w: video.videoWidth, h: video.videoHeight } }), 'Your mark')} Only as accurate as your tap and the court lines.`;
  }
  function showVerdict(text) { const v = $('revVerdict'); v.hidden = !text; v.textContent = text || ''; }
  function place(p) {
    const h = ovl?.host; if (!h) return;
    const lx = (p.x - t.x) / t.s, ly = (p.y - t.y) / t.s;
    const u = (lx - h.offsetLeft) / h.offsetWidth, v = (ly - h.offsetTop) / h.offsetHeight;
    if (u < 0 || u > 1 || v < 0 || v > 1) return;
    placing = false; bounce = { ...bounce, x: u, y: v, kind: 'manual', label: 'Bounce' };
    opts.onBounce(clip.pid, bounce); paintMarker(); paintInfo(); showVerdict(manualVerdict());
    $('rMark').textContent = 'Mark bounce';
  }
  $('rMark').onclick = () => {
    if (placing) { placing = false; $('rMark').textContent = 'Mark bounce'; showVerdict(''); return; }
    video.pause(); bounce = { t: mt() }; opts.onBounce(clip.pid, bounce); paintMarker(); paintInfo();
    placing = true; $('rMark').textContent = 'Skip placing'; showVerdict('Bounce frame saved. Zoom in and tap where the ball landed, or tap Skip placing.');
  };

  // ---- experimental suggestion ----
  const sb = $('rSuggest'); sb.hidden = !opts.lineSuggest; sb.disabled = !court; sb.textContent = 'Suggest call';
  sb.onclick = async () => {
    if (scanCtl) { scanCtl.abort(); return; }
    if (!court) { toast('Mark the court first'); return; }
    video.pause(); showVerdict('Scanning the clip for the ball… this takes a few seconds.');
    const ctl = scanCtl = new AbortController();
    const from = bounce ? bounce.t - 0.5 : Math.max(win.startMs / 1000, win.endMs / 1000 - 8), to = bounce ? bounce.t + 0.5 : win.endMs / 1000;
    try {
      const scan = await scanClip({ blob: opts.blob, from, to, fps, signal: ctl.signal, onProgress: f => { sb.textContent = `Cancel (${Math.round(f * 100)}%)`; } });
      const r = suggestCall(scan, court);
      if (r.status === 'ok') {
        const kind = r.verdict.verdict;
        bounce = { t: r.bounce.t, x: r.bounce.x, y: r.bounce.y, kind, label: kind === 'in' ? 'In?' : kind === 'out' ? 'Out?' : 'Too close' };
        paintMarker(); seekTo(r.bounce.t); showVerdict(`${verdictText(r.verdict, 'Suggestion')} Confidence ${Math.round(r.verdict.confidence * 100)}%.${r.others ? ` ${r.others} other bounce${r.others > 1 ? 's' : ''} found in this window: use Mark bounce to pick the one you mean.` : ''} ${DISCLAIMER}`);
      } else showVerdict({ 'no-court': 'Mark the court first.', 'no-ball': 'Could not follow the ball in this clip, so no suggestion. Try Mark bounce and tap the landing spot instead.', 'no-bounce': 'Followed the ball but found no clear bounce, so no suggestion.' }[r.status]);
    } catch (e) { showVerdict(e && e.name === 'AbortError' ? 'Cancelled.' : 'Could not scan this clip.'); }
    finally { scanCtl = null; sb.textContent = 'Suggest call'; }
  };

  // ---- court ----
  $('rCourt').onclick = () => opts.editCourt(calib => { court = calib ? makeCourt(calib.corners, calib.kind) : null; ovl?.setCourt(court); $('rLines').disabled = !court; sb.disabled = !court; });

  // ---- open / close ----
  function close() { dlg.close(); }
  $('revClose').onclick = close;
  dlg.addEventListener('close', function done() {
    dlg.removeEventListener('close', done);
    scanCtl?.abort(); if (rvfc && video.cancelVideoFrameCallback) video.cancelVideoFrameCallback(rvfc);
    video.pause(); video.removeAttribute('src'); video.load(); URL.revokeObjectURL(url); ovl?.destroy(); ovl = null;
    wrap.style.transform = ''; stage.onpointerdown = stage.onpointermove = stage.onpointerup = stage.onpointercancel = null;
    for (const id of ['rPlay', 'rFrameBack', 'rFrameFwd', 'rBack1', 'rFwd1', 'rSpeed', 'rZoomIn', 'rZoomOut', 'rLines', 'rMark', 'rSuggest', 'rCourt', 'revClose']) $(id).onclick = null;
    showVerdict(''); opts.onClose?.();
  });
  $('revTitle').textContent = `Review line · ${opts.title}`;
  video.muted = true; video.src = url; video.onerror = () => { toast('Could not play this video'); close(); };
  video.onloadedmetadata = () => {
    ovl = createOverlay(video); ovl.setCourt(court); paintMarker();
    seekTo(Math.max(0, (bounce ? bounce.t : win.startMs / 1000))); paintSpeed(); paintPlay(); applyT(); paintInfo();
    if (video.requestVideoFrameCallback) { const loop = (_, md) => { lastMT = md.mediaTime; paintInfo(); rvfc = video.requestVideoFrameCallback(loop); }; rvfc = video.requestVideoFrameCallback(loop); }
  };
  showVerdict(bounce && bounce.x != null ? manualVerdict() : '');
  dlg.showModal(); applyT();
}
