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

const REOPEN_MS = 10 * 60_000;

// 'resume' an unfinished match, 'reopen' one that finished in the last 10 minutes (to undo a mis-tap), else null.
export function resumeKind(m, now) {
  if (!m) return null;
  if (m.winner === null) return 'resume';
  return typeof m.finishedAt === 'number' && now - m.finishedAt < REOPEN_MS ? 'reopen' : null;
}
