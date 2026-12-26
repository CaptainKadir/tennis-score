// Tap the small camera preview to fill the screen with it; tap again to shrink it.
export function createPreviewZoom(el) {
  const set = big => {
    el.classList.toggle('big', big);
    el.setAttribute('aria-expanded', String(big));
    el.setAttribute('aria-label', `Camera preview, tap to ${big ? 'shrink' : 'enlarge'}`);
  };
  const toggle = () => set(!el.classList.contains('big'));
  el.addEventListener('click', toggle);
  el.addEventListener('keydown', e => {
    if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); toggle(); }
    else if (e.key === 'Escape') set(false);
  });
  set(false);
  return { close: () => set(false) };
}
