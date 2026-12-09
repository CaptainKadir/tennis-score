import { nameLabel } from './names.js';
import { elapsedMs } from './clock.js';
import { normalizeHealth } from './health.js';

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

function save(storage, list) {
  try { storage.setItem(KEY, JSON.stringify(list.slice(0, MAX))); } catch (_) { /* quota or private mode */ }
}

export function addEntry(storage, entry) { save(storage, [entry, ...loadHistory(storage)]); }
export function deleteEntry(storage, id) { save(storage, loadHistory(storage).filter(e => e.id !== id)); }

// Attach (or with null, remove) Apple Watch health data on one saved match. False if the match or data is invalid.
export function setHealth(storage, id, health) {
  const list = loadHistory(storage);
  const i = list.findIndex(e => e.id === id);
  if (i < 0) return false;
  const next = { ...list[i] };
  if (health == null) delete next.health;
  else { const h = normalizeHealth(health); if (!h) return false; next.health = h; }
  list[i] = next; save(storage, list); return true;
}

export function summaryText(e) {
  const w = e.winner, l = 1 - w;
  const sets = e.sets.map(([a, b]) => (w === 0 ? `${a}-${b}` : `${b}-${a}`)).join(' ');
  return `${e.names[w]} d. ${e.names[l]} ${sets} (${formatDuration(e.durationSec)})`;
}

// ---------- backup: export to a file, import from one ----------
const APP = 'tennis-score';
const isInt = n => Number.isInteger(n) && n >= 0 && n <= 99;

function cleanEntry(e) {
  if (!e || typeof e !== 'object') return null;
  const ok = typeof e.id === 'string' && e.id && e.id.length <= 64
    && typeof e.date === 'string' && !Number.isNaN(Date.parse(e.date))
    && Array.isArray(e.names) && e.names.length === 2 && e.names.every(n => typeof n === 'string' && n.length <= 40)
    && Array.isArray(e.sets) && e.sets.length <= 5 && e.sets.every(s => Array.isArray(s) && s.length === 2 && s.every(isInt))
    && (e.winner === 0 || e.winner === 1)
    && Number.isFinite(e.durationSec) && e.durationSec >= 0
    && typeof e.format === 'string' && e.format.length <= 20;
  if (!ok) return null;
  const out = { id: e.id, date: e.date, names: [...e.names], sets: e.sets.map(s => [...s]), winner: e.winner, durationSec: e.durationSec, format: e.format };
  const health = normalizeHealth(e.health); // invalid health is dropped, the match is kept
  if (health) out.health = health;
  return out;
}

export function exportHistory(storage) {
  return JSON.stringify({ app: APP, version: 1, exportedAt: new Date().toISOString(), entries: loadHistory(storage) }, null, 2);
}

// Merge a backup into the saved history. Returns {added, skipped}, or null if the text is not a backup.
export function importHistory(storage, text) {
  let data;
  try { data = JSON.parse(text); } catch (_) { return null; }
  if (!data || data.app !== APP || !Array.isArray(data.entries)) return null;
  const have = loadHistory(storage);
  const ids = new Set(have.map(e => e.id));
  const fresh = [];
  let skipped = 0;
  for (const raw of data.entries) {
    const e = cleanEntry(raw);
    if (!e || ids.has(e.id)) { skipped++; continue; }
    ids.add(e.id); fresh.push(e);
  }
  save(storage, [...have, ...fresh].sort((a, b) => Date.parse(b.date) - Date.parse(a.date)));
  return { added: fresh.length, skipped };
}
