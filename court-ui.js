// DOM glue: court-line overlay aligned to a <video>'s displayed picture (object-fit: contain), plus point markers.
// The video's parent must be position: relative. The overlay is a normalised SVG (viewBox 0 0 1 1), so it follows
// resizes, orientation changes and any CSS transform (zoom) applied to a common ancestor.
import { displayedRect, overlaySegments } from './overlay-geom.js';

const NS = 'http://www.w3.org/2000/svg';

export function createOverlay(video) {
  const host = document.createElement('div'); host.className = 'ovl'; host.setAttribute('aria-hidden', 'true');
  const svg = document.createElementNS(NS, 'svg'); svg.setAttribute('viewBox', '0 0 1 1'); svg.setAttribute('preserveAspectRatio', 'none');
  host.append(svg); video.after(host);
  let court = null, visible = true, mark = null, markEl = null;

  function layout() {
    const r = displayedRect(video.clientWidth, video.clientHeight, video.videoWidth, video.videoHeight, 'contain');
    Object.assign(host.style, { left: `${video.offsetLeft + r.x}px`, top: `${video.offsetTop + r.y}px`, width: `${r.w}px`, height: `${r.h}px` });
    host.hidden = !visible || !r.w || (!court && !mark);
  }
  function draw() {
    svg.replaceChildren();
    for (const s of overlaySegments(court)) {
      const l = document.createElementNS(NS, 'line');
      l.setAttribute('x1', s.pts[0][0]); l.setAttribute('y1', s.pts[0][1]); l.setAttribute('x2', s.pts[1][0]); l.setAttribute('y2', s.pts[1][1]);
      l.setAttribute('class', s.name === 'net' ? 'cl net' : s.boundary ? 'cl edge' : 'cl');
      svg.append(l);
    }
    markEl?.remove(); markEl = null;
    if (mark) {
      markEl = document.createElement('div'); markEl.className = `ovl-mark ${mark.kind ?? ''}`;
      markEl.style.left = `${mark.x * 100}%`; markEl.style.top = `${mark.y * 100}%`;
      if (mark.label) { const s = document.createElement('span'); s.textContent = mark.label; markEl.append(s); }
      host.append(markEl);
    }
    layout();
  }
  const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(layout) : null;
  ro?.observe(video);
  video.addEventListener('loadedmetadata', layout); video.addEventListener('resize', layout);
  window.addEventListener('resize', layout); window.addEventListener('orientationchange', layout);

  return {
    host, layout,
    setCourt(c) { court = c; draw(); },
    setVisible(v) { visible = v; layout(); },
    get visible() { return visible; },
    get court() { return court; },
    // {x, y} normalised video coords, kind: 'in' | 'out' | 'close' | 'manual', label optional. null clears.
    setMarker(m) { mark = m; draw(); },
    destroy() { ro?.disconnect(); video.removeEventListener('loadedmetadata', layout); video.removeEventListener('resize', layout); window.removeEventListener('resize', layout); window.removeEventListener('orientationchange', layout); host.remove(); },
  };
}
