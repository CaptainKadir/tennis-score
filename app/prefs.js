const KEY = 'tennis-prefs-v1';
export const defaultPrefs = { voice: true, theme: 'auto' };

export function loadPrefs(storage) {
  try {
    const p = JSON.parse(storage.getItem(KEY));
    if (p && typeof p.voice === 'boolean' && ['auto', 'light', 'dark'].includes(p.theme)) return { voice: p.voice, theme: p.theme };
  } catch (_) { /* fall through */ }
  return { ...defaultPrefs };
}

export function savePrefs(storage, prefs) {
  storage.setItem(KEY, JSON.stringify(prefs));
}
