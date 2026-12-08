const KEY = 'tennis-match-v1';

export function saveMatch(storage, match) {
  storage.setItem(KEY, JSON.stringify(match));
}

export function clearMatch(storage) {
  storage.removeItem(KEY);
}

export function loadMatch(storage) {
  try {
    const raw = storage.getItem(KEY);
    if (!raw) return null;
    const m = JSON.parse(raw);
    const ok = m && typeof m === 'object' && m.settings && Array.isArray(m.sets) &&
      Array.isArray(m.games) && m.games.length === 2 && Array.isArray(m.points) && m.points.length === 2 &&
      (m.server === 0 || m.server === 1) && Array.isArray(m.history);
    return ok ? m : null;
  } catch (_) { return null; }
}
