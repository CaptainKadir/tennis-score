// Health data per match (Apple Watch calories / heart rate), pasted from an iOS Shortcut or typed by hand.
// Pure and DOM-free. Everything arriving here is untrusted text (clipboard), so values are numbers only, clamped, never markup.

export const LIMITS = { kcal: [0, 5000], avgHr: [30, 230], maxHr: [30, 230], minutes: [1, 600] };
const FIELDS = Object.keys(LIMITS);
const HUGE = 1e6;            // anything bigger than this is garbage, not a clampable typo
const MAX_TEXT = 2000;
export const DEFAULT_SHORTCUT = 'Loxford Health';

const ALIAS = {
  kcal: 'kcal', cal: 'kcal', cals: 'kcal', calories: 'kcal',
  avg: 'avgHr', avghr: 'avgHr', avg_hr: 'avgHr', avgbpm: 'avgHr',
  max: 'maxHr', maxhr: 'maxHr', max_hr: 'maxHr', maxbpm: 'maxHr',
  min: 'minutes', mins: 'minutes', minutes: 'minutes',
};

// number or numeric string -> {v, clamped}; null if not a plain non-negative finite number.
function num(raw, field) {
  let n;
  if (typeof raw === 'number') n = raw;
  else if (typeof raw === 'string' && /^\d+(\.\d+)?$/.test(raw.trim())) n = Number(raw.trim());
  else return null;
  if (!Number.isFinite(n) || n < 0 || n > HUGE) return null;
  const [lo, hi] = LIMITS[field];
  const r = Math.round(n), v = Math.min(hi, Math.max(lo, r));
  return { v, clamped: v !== r };
}

function build(entries) {
  const fields = {}; let clamped = false;
  for (const [field, raw] of entries) {
    const n = num(raw, field);
    if (!n) return { ok: false, error: `Bad value for ${field}` };
    fields[field] = n.v; clamped = clamped || n.clamped;
  }
  if (!Object.keys(fields).length) return { ok: false, error: 'No health values found' };
  if (fields.avgHr != null && fields.maxHr != null && fields.avgHr > fields.maxHr) return { ok: false, error: 'Average heart rate is above the max' };
  return { ok: true, fields, clamped };
}

export function parseHealth(text) {
  if (typeof text !== 'string') return { ok: false, error: 'Nothing to read' };
  const t = text.trim();
  if (!t) return { ok: false, error: 'Clipboard is empty' };
  if (t.length > MAX_TEXT) return { ok: false, error: 'Text is too long' };
  if (/[<>]/.test(t)) return { ok: false, error: 'Not a health payload' };
  if (t[0] === '{') {
    let o;
    try { o = JSON.parse(t); } catch (_) { return { ok: false, error: 'Not a health payload' }; }
    if (!o || typeof o !== 'object' || Array.isArray(o)) return { ok: false, error: 'Not a health payload' };
    const got = new Map();
    for (const k of Object.keys(o)) {
      const f = Object.hasOwn(ALIAS, k.toLowerCase()) ? ALIAS[k.toLowerCase()] : null;
      if (f && !got.has(f)) got.set(f, o[k]);
    }
    return build([...got]);
  }
  if (!/^loxford-health\b/i.test(t)) return { ok: false, error: 'Not a Loxford health payload' };
  const got = new Map();
  for (const m of t.matchAll(/([a-z_]+)\s*[=:]\s*([^\s,;]*)/gi)) {
    const k = m[1].toLowerCase();
    const f = Object.hasOwn(ALIAS, k) ? ALIAS[k] : null;
    if (f && !got.has(f)) got.set(f, m[2]);
  }
  return build([...got]);
}

// Clean a stored/imported health object. Invalid fields are dropped; null if nothing usable remains.
export function normalizeHealth(h) {
  if (!h || typeof h !== 'object' || Array.isArray(h)) return null;
  if (h.source !== 'shortcut' && h.source !== 'manual') return null;
  if (!Number.isFinite(h.at) || h.at < 0 || h.at > 8.64e15) return null;
  const out = {};
  for (const f of FIELDS) { const n = num(h[f], f); if (n) out[f] = n.v; }
  if (!Object.keys(out).length) return null;
  if (out.avgHr != null && out.maxHr != null && out.avgHr > out.maxHr) delete out.maxHr;
  return { ...out, source: h.source, at: h.at };
}

export function makeHealth(fields, source, at) {
  return normalizeHealth({ ...fields, source, at });
}

export function formatHealth(h) {
  const c = normalizeHealth(h); if (!c) return '';
  const p = [];
  if (c.kcal != null) p.push(`${c.kcal} kcal`);
  if (c.avgHr != null) p.push(`avg ${c.avgHr} bpm`);
  if (c.maxHr != null) p.push(`max ${c.maxHr} bpm`);
  if (c.minutes != null) p.push(`${c.minutes} min`);
  return p.join(' · ');
}

export function formatHealthRow(h) {
  const c = normalizeHealth(h); if (!c) return '';
  const p = [];
  if (c.kcal != null) p.push(`${c.kcal} kcal`);
  if (c.avgHr != null) p.push(`avg ${c.avgHr} bpm`);
  else if (c.maxHr != null) p.push(`max ${c.maxHr} bpm`);
  return p.join(' · ');
}

export function healthTotals(entries) {
  let count = 0, kcal = 0, hrSum = 0, hrN = 0;
  for (const e of entries || []) {
    const h = normalizeHealth(e && e.health); if (!h) continue;
    count++;
    if (h.kcal != null) kcal += h.kcal;
    if (h.avgHr != null) { hrSum += h.avgHr; hrN++; }
  }
  return { count, kcal, avgHr: hrN ? Math.round(hrSum / hrN) : null };
}

export function formatTotals(t) {
  const p = [`${t.count} match${t.count === 1 ? '' : 'es'} with health data`];
  if (t.kcal) p.push(`${t.kcal} kcal`);
  if (t.avgHr != null) p.push(`avg ${t.avgHr} bpm`);
  return p.join(' · ');
}

// "start/end" ISO text for the Shortcut's Find Health Samples date range.
export function matchRange(e) {
  const end = Date.parse(e && e.date);
  if (!Number.isFinite(end) || !Number.isFinite(e.durationSec)) return '';
  const iso = ms => new Date(ms).toISOString().replace(/\.\d{3}Z$/, 'Z');
  return `${iso(end - e.durationSec * 1000)}/${iso(end)}`;
}

export function normalizeShortcutName(v) {
  if (typeof v !== 'string') return DEFAULT_SHORTCUT;
  return v.replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, 60);
}

// Opens the user's own Shortcut by name. Never carries match or health data.
export function shortcutUrl(name) {
  const n = normalizeShortcutName(name);
  return n ? `shortcuts://run-shortcut?name=${encodeURIComponent(n)}` : '';
}
