import { nameLabel } from './names.js';
import { elapsedMs } from './clock.js';

const KEY = 'tennis-history-v1';
const MAX = 50;

export function formatDuration(sec) {
  const s = Math.max(0, Math.floor(sec));
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), r = s % 60;
  const mm = h ? String(m).padStart(2, '0') : String(m);
  return (h ? `${h}:` : '') + `${mm}:${String(r).padStart(2, '0')}`;
}

export function makeEntry(match, finishedAt) {
  return {
    id: `${finishedAt}-${Math.random().toString(36).slice(2, 7)}`,
    date: new Date(finishedAt).toISOString(),
    names: [nameLabel(match, 0), nameLabel(match, 1)],
    sets: match.sets.map(s => [...s]),
    winner: match.winner,
    durationSec: Math.round(elapsedMs({ ...match, finishedAt }, finishedAt) / 1000),
    format: match.settings.format,
  };
}

export function loadHistory(storage) {
  try {
    const h = JSON.parse(storage.getItem(KEY));
    return Array.isArray(h) ? h : [];
  } catch (_) { return []; }
}

function save(storage, list) { storage.setItem(KEY, JSON.stringify(list.slice(0, MAX))); }

export function addEntry(storage, entry) { save(storage, [entry, ...loadHistory(storage)]); }
export function deleteEntry(storage, id) { save(storage, loadHistory(storage).filter(e => e.id !== id)); }

export function summaryText(e) {
  const w = e.winner, l = 1 - w;
  const sets = e.sets.map(([a, b]) => (w === 0 ? `${a}-${b}` : `${b}-${a}`)).join(' ');
  return `${e.names[w]} d. ${e.names[l]} ${sets} (${formatDuration(e.durationSec)})`;
}
