// Court calibration dialog: tap the 4 corners (near-left, near-right, far-right, far-left), then drag handles to adjust
// with a magnifier. Works on a live preview stream (framing) or a still frame of a recording (clip viewer).
import { makeCourt } from './court-homography.js';
import { createOverlay } from './court-ui.js';

const $ = id => document.getElementById(id);
const NAMES = ['near-left', 'near-right', 'far-right', 'far-left'];
const HIT = 40; // px, grab radius for an existing handle

// opts: {prepare(video) -> Promise (attach a stream, or load a blob and seek), cleanup?(), kind, corners (or []), onSave({kind, corners})}
export function openCalibration(opts) {
  const dlg = $('calib'), stage = $('calStage'), video = $('calVideo'), mag = $('calMag'), mctx = mag.getContext('2d');
  let kind = opts.kind ?? 'doubles', corners = (opts.corners ?? []).map(p => [...p]), drag = null, off = [0, 0], saved = false;
  const ovl = createOverlay(video);
  const poly = $('calPoly'), handles = $('calHandles');

  const lineName = () => kind === 'singles' ? 'singles sideline' : 'outer doubles sideline';
  function prompt() {
    const p = $('calPrompt');
    if (corners.length < 4) p.textContent = `Tap the ${NAMES[corners.length]} corner (${corners.length}/4). ${['Nearest baseline, left side', 'Nearest baseline, right side', 'Far baseline, right side', 'Far baseline, left side'][corners.length]}, where the baseline meets the ${lineName()}.`;
    else p.textContent = makeCourt(corners, kind) ? 'Drag any corner to fine tune. The white lines should sit on the real lines.' : 'These corners do not form a court. Drag them or start over.';
  }
  function paint() {
    poly.replaceChildren(); handles.replaceChildren();
    if (corners.length > 1) {
      const pl = document.createElementNS('http://www.w3.org/2000/svg', corners.length === 4 ? 'polygon' : 'polyline');
      pl.setAttribute('points', corners.map(p => p.join(',')).join(' ')); poly.append(pl);
    }
    corners.forEach((p, i) => {
      const h = document.createElement('div'); h.className = 'calh' + (drag === i ? ' on' : ''); h.textContent = i + 1;
      h.style.left = `${p[0] * 100}%`; h.style.top = `${p[1] * 100}%`; handles.append(h);
    });
    const court = corners.length === 4 ? makeCourt(corners, kind) : null;
    ovl.setCourt(court);
    $('calSave').disabled = !court; $('calReset').disabled = !corners.length;
    prompt();
  }
  const norm = e => { const r = stage.getBoundingClientRect(); return [Math.min(1, Math.max(0, (e.clientX - r.left) / r.width)), Math.min(1, Math.max(0, (e.clientY - r.top) / r.height))]; };
  function magnify(e) {
    const r = stage.getBoundingClientRect(), p = corners[drag];
    mag.hidden = false;
    const left = e.clientX - r.left < r.width / 2; // keep it away from the finger
    mag.style.left = left ? 'auto' : '8px'; mag.style.right = left ? '8px' : 'auto';
    const vw = video.videoWidth || 1, vh = video.videoHeight || 1, sw = vw * 0.08, sh = sw * (vh / vw);
    mctx.clearRect(0, 0, 96, 96);
    try { mctx.drawImage(video, p[0] * vw - sw / 2, p[1] * vh - sh / 2, sw, sh, 0, 0, 96, 96); } catch (_) { /* frame not ready */ }
    mctx.strokeStyle = '#ff3b30'; mctx.lineWidth = 1; mctx.beginPath(); mctx.moveTo(48, 36); mctx.lineTo(48, 60); mctx.moveTo(36, 48); mctx.lineTo(60, 48); mctx.stroke();
  }
  function down(e) {
    e.preventDefault(); stage.setPointerCapture?.(e.pointerId);
    const p = norm(e), r = stage.getBoundingClientRect();
    if (corners.length < 4) { corners.push(p); drag = corners.length - 1; off = [0, 0]; }
    else {
      let best = -1, bd = HIT;
      corners.forEach((c, i) => { const d = Math.hypot((c[0] - p[0]) * r.width, (c[1] - p[1]) * r.height); if (d < bd) { bd = d; best = i; } });
      if (best < 0) return;
      drag = best; off = [corners[best][0] - p[0], corners[best][1] - p[1]];
    }
    paint(); magnify(e);
  }
  function move(e) {
    if (drag == null) return; e.preventDefault();
    const p = norm(e); corners[drag] = [Math.min(1, Math.max(0, p[0] + off[0])), Math.min(1, Math.max(0, p[1] + off[1]))];
    paint(); magnify(e);
  }
  function up() { drag = null; mag.hidden = true; paint(); }
  stage.onpointerdown = down; stage.onpointermove = move; stage.onpointerup = up; stage.onpointercancel = up;

  $('calKind').value = kind; $('calKind').onchange = () => { kind = $('calKind').value; paint(); };
  $('calReset').onclick = () => { corners = []; paint(); };
  $('calCancel').onclick = () => dlg.close();
  $('calSave').onclick = () => { const c = makeCourt(corners, kind); if (!c) return; saved = true; opts.onSave({ kind, corners: corners.map(p => [...p]) }); dlg.close(); };
  dlg.addEventListener('close', function done() {
    dlg.removeEventListener('close', done);
    stage.onpointerdown = stage.onpointermove = stage.onpointerup = stage.onpointercancel = null;
    ovl.destroy(); video.pause?.(); video.srcObject = null; video.removeAttribute('src'); video.load();
    opts.cleanup?.(saved);
  });
  video.onloadedmetadata = () => { stage.style.setProperty('--ar', video.videoWidth / video.videoHeight); ovl.layout(); };
  Promise.resolve(opts.prepare(video)).then(() => { paint(); dlg.showModal(); paint(); }).catch(() => { opts.cleanup?.(false); opts.onError?.(); });
}
