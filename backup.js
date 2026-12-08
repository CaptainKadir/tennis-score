// Counts matches since the last export so the app can nudge for a backup.
const KEY = 'tennis-backup-v1';
export const REMIND_EVERY = 10;

export function loadBackup(storage) {
  try {
    const b = JSON.parse(storage.getItem(KEY));
    if (b && Number.isInteger(b.since) && b.since >= 0) return { since: b.since };
  } catch (_) { /* fall through */ }
  return { since: 0 };
}

function write(storage, since) {
  try { storage.setItem(KEY, JSON.stringify({ since })); } catch (_) { /* ignore */ }
}
export function bumpBackup(storage, delta) { write(storage, Math.max(0, loadBackup(storage).since + delta)); }
export function resetBackup(storage) { write(storage, 0); }
export function shouldRemind(storage) { return loadBackup(storage).since >= REMIND_EVERY; }
