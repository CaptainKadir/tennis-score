// DOM glue for the experimental ball trail: an SVG layer aligned to the <video>'s displayed picture (same maths as court-ui.js),
// redrawn on every presented video frame (requestVideoFrameCallback) or, where missing, every animation frame while playing.
import { displayedRect } from './overlay-geom.js';
import { splitSegments, trailAt, unpackTrack } from './ball-trail.js';

const NS = 'http://www.w3.org/2000/svg';

export function createTrailLayer(video) {
  const host = document.createElement('div'); host.className = 'ovl trail'; host.setAttribute('aria-hidden', 'true'); host.hidden = true;
  const svg = document.createElementNS(NS, 'svg'); svg.setAttribute('viewBox', '0 0 1 1'); svg.setAttribute('preserveAspectRatio', 'none');
  host.append(svg); video.after(host);
  let segs = [], on = false, raf = 0, vfc = 0;
  const step = () => 1 / 30;

  function layout() {
    const r = displayedRect(video.clientWidth, video.clientHeight, video.videoWidth, video.videoHeight, 'contain');
    Object.assign(host.style, { left: `${video.offsetLeft + r.x}px`, top: `${video.offsetTop + r.y}px`, width: `${r.w}px`, height: `${r.h}px` });
    host.hidden = !on || !r.w;
  }
  function draw() {
    svg.replaceChildren();
    if (!on || !segs.length) return;
    for (const part of trailAt(segs, video.currentTime)) {
      for (let i = 1; i < part.length; i++) {
        const a = part[i - 1], b = part[i], l = document.createElementNS(NS, 'line');
        l.setAttribute('x1', a.x); l.setAttribute('y1', a.y); l.setAttribute('x2', b.x); l.setAttribute('y2', b.y);
        l.setAttribute('class', 'bt'); l.setAttribute('stroke-opacity', String(b.a)); svg.append(l);
      }
    }
  }
  function loop() {
    cancelAnimationFrame(raf); if (video.cancelVideoFrameCallback && vfc) video.cancelVideoFrameCallback(vfc);
    if (!on || video.paused || video.ended) return;
    if (video.requestVideoFrameCallback) vfc = video.requestVideoFrameCallback(() => { draw(); loop(); });
    else raf = requestAnimationFrame(() => { draw(); loop(); });
  }
  const refresh = () => { draw(); loop(); };
  const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(layout) : null; ro?.observe(video);
  for (const e of ['timeupdate', 'seeked', 'play', 'pause', 'playing']) video.addEventListener(e, refresh);
  video.addEventListener('loadedmetadata', layout); video.addEventListener('resize', layout); window.addEventListener('resize', layout);

  return {
    host,
    // packed: [[tMs,x,y]]; draws nothing when empty. show=false hides without forgetting.
    set(packed, show) { segs = splitSegments(unpackTrack(packed), step()); on = !!show && segs.length > 0; layout(); refresh(); },
    clear() { segs = []; on = false; svg.replaceChildren(); layout(); },
    layout,
  };
}
