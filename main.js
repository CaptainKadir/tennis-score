import { newMatch, scorePoint, undoPoint, defaultSettings } from './engine.js';
import { callFor, undoCallFor } from './calls.js';
import { saveMatch, loadMatch, clearMatch } from './storage.js';
import { displayModel } from './display.js';
import { startAudio, playClips, onStatus, setVoice } from './audio.js';
import { VOICE_OPTIONS } from './voices.js';
import { NAME_OPTIONS, DEFAULT_NAMES, nameLabel, validNames } from './names.js';
import { loadPrefs, savePrefs } from './prefs.js';
import { makeEntry, addEntry, loadHistory, deleteEntry, formatDuration, summaryText } from './history.js';

const $ = id => document.getElementById(id);
let match = null;
let prefs = loadPrefs(localStorage);
let lastPts = ['', ''];

// ---------- helpers ----------
function toast(msg) {
  const t = $('toast'); t.textContent = msg; t.classList.add('show');
  clearTimeout(toast.t); toast.t = setTimeout(() => t.classList.remove('show'), 1800);
}
async function share(text) {
  if (navigator.share) { try { await navigator.share({ text }); } catch (_) { /* cancelled */ } return; }
  try { await navigator.clipboard.writeText(text); toast('Copied to clipboard'); } catch (_) { toast(text); }
}
const speak = ids => { if (prefs.voice) playClips(ids); };
function applyTheme() { document.documentElement.dataset.theme = prefs.theme; }

// ---------- match screen ----------
function render() {
  const d = displayModel(match);
  for (const i of [0, 1]) {
    const row = $('row' + i);
    row.className = `row side${i}${d.server === i && !d.banner ? ' serving' : ''}`;
    row.querySelector('.name').textContent = d.names[i];
    row.querySelector('.sets').textContent = d.sets.map(s => s[i]).join(' ');
    row.querySelector('.games').textContent = d.games[i];
    const pts = row.querySelector('.pts');
    pts.textContent = d.points[i];
    if (lastPts[i] !== d.points[i]) { pts.classList.remove('pop'); void pts.offsetWidth; pts.classList.add('pop'); }
  }
  lastPts = [...d.points];
  $('tbBadge').hidden = !d.tiebreak;
  $('banner').textContent = d.banner;
  $('serve').textContent = d.banner ? '' : `${d.serving} serves from the ${d.serveSide}`;
  $('p1').querySelector('span').textContent = d.names[0];
  $('p2').querySelector('span').textContent = d.names[1];
  $('pointButtons').hidden = match.winner !== null;
  $('endActions').hidden = match.winner === null;
  tickClock();
}

function tickClock() {
  if (!match || !match.startedAt) { $('clock').textContent = ''; return; }
  $('clock').textContent = formatDuration(((match.finishedAt ?? Date.now()) - match.startedAt) / 1000);
}
setInterval(tickClock, 1000);

function point(side) {
  if (!match || match.winner !== null) return;
  match = scorePoint(match, side);
  if (match.winner !== null) {
    const finishedAt = Date.now();
    match = { ...match, finishedAt };
    const entry = makeEntry(match, finishedAt);
    addEntry(localStorage, entry);
    match.historyId = entry.id;
  }
  saveMatch(localStorage, match);
  speak(callFor(match));
  render();
}

function undo() {
  if (!match || match.history.length === 0) return;
  if (match.historyId) deleteEntry(localStorage, match.historyId);
  match = undoPoint(match);
  saveMatch(localStorage, match);
  speak(undoCallFor(match));
  render();
}

function begin(m, fresh) {
  match = fresh ? { ...m, startedAt: Date.now() } : m;
  startAudio({ p1: () => point(0), p2: () => point(1), undo }); // must run inside the tap
  $('setup').hidden = true; $('match').hidden = false;
  lastPts = ['', ''];
  render();
  speak(['ready']);
}

// ---------- setup screen ----------
for (const id of ['name0', 'name1']) {
  for (const o of NAME_OPTIONS) $(id).add(new Option(o.label, o.id));
}
$('name0').value = DEFAULT_NAMES[0]; $('name1').value = DEFAULT_NAMES[1];
function syncServerChoices() {
  const keep = $('firstServer').value || '0';
  $('firstServer').replaceChildren(
    new Option($('name0').selectedOptions[0].text, '0'), new Option($('name1').selectedOptions[0].text, '1'));
  $('firstServer').value = keep;
}
function onNameChange(changed, other) {
  if ($(changed).value === $(other).value) {
    $(other).value = NAME_OPTIONS.find(o => o.id !== $(changed).value).id;
  }
  syncServerChoices();
}
$('name0').onchange = () => onNameChange('name0', 'name1');
$('name1').onchange = () => onNameChange('name1', 'name0');
syncServerChoices();

function readSettings() {
  return {
    ...defaultSettings,
    format: $('format').value, noAd: $('noAd').value === 'true', sets: Number($('sets').value),
    finalSet: $('finalSet').value, firstServer: Number($('firstServer').value),
    names: [$('name0').value, $('name1').value],
  };
}
$('start').onclick = () => {
  const s = readSettings();
  if (!validNames(s.names[0], s.names[1])) { toast('Pick two different players'); return; }
  begin(newMatch(s), true);
};
const saved = loadMatch(localStorage);
if (saved && saved.winner === null) $('resume').hidden = false;
$('resume').onclick = () => begin(saved, false);

$('p1').onclick = () => point(0);
$('p2').onclick = () => point(1);
$('undo').onclick = undo;
function endMatch() {
  if (match && match.winner === null && !confirm('End this match without finishing?')) return;
  clearMatch(localStorage); location.reload();
}
$('newMatch').onclick = endMatch;
$('again').onclick = endMatch;
$('share').onclick = () => { const e = loadHistory(localStorage).find(x => x.id === match.historyId); if (e) share(summaryText(e)); };
document.addEventListener('keydown', e => {
  if (e.repeat) return;
  if (e.key === 'ArrowLeft') { e.preventDefault(); point(0); }
  else if (e.key === 'ArrowRight') { e.preventDefault(); point(1); }
  else if (e.key === 'Backspace') { e.preventDefault(); undo(); }
});

// ---------- history ----------
function renderHistory() {
  const list = $('historyList'); list.replaceChildren();
  const items = loadHistory(localStorage);
  if (!items.length) { const p = document.createElement('div'); p.className = 'empty'; p.textContent = 'No finished matches yet.'; list.append(p); return; }
  for (const e of items) {
    const card = document.createElement('div'); card.className = 'card hist';
    const line = document.createElement('div'); line.className = 'line1';
    const win = document.createElement('span'); win.className = 'win'; win.textContent = `${e.names[e.winner]} won`;
    const date = document.createElement('span'); date.className = 'meta';
    date.textContent = new Date(e.date).toLocaleDateString(undefined, { day: 'numeric', month: 'short' });
    line.append(win, date);
    const score = document.createElement('div'); score.className = 'score';
    score.textContent = `${e.names[0]} vs ${e.names[1]}: ` + e.sets.map(s => `${s[0]}-${s[1]}`).join('  ');
    const meta = document.createElement('div'); meta.className = 'meta';
    meta.textContent = `${formatDuration(e.durationSec)} · ${e.format}`;
    const actions = document.createElement('div'); actions.className = 'actions';
    const sh = document.createElement('button'); sh.textContent = 'Share'; sh.onclick = () => share(summaryText(e));
    const del = document.createElement('button'); del.textContent = 'Delete'; del.className = 'del';
    del.onclick = () => { deleteEntry(localStorage, e.id); renderHistory(); };
    actions.append(sh, del);
    card.append(line, score, meta, actions);
    list.append(card);
  }
}

// ---------- settings + tabs ----------
for (const v of VOICE_OPTIONS) $('announcer').add(new Option(v.label, v.id));
$('announcer').value = prefs.announcer; setVoice(prefs.announcer);
$('announcer').onchange = () => { prefs = { ...prefs, announcer: $('announcer').value }; savePrefs(localStorage, prefs); setVoice(prefs.announcer); };
$('previewVoice').onclick = () => { const a = new Audio(`clips/${prefs.announcer}/deuce.m4a`); a.play().catch(() => toast('Could not play sample')); };
$('voice').value = String(prefs.voice); $('theme').value = prefs.theme; applyTheme();
$('voice').onchange = () => { prefs = { ...prefs, voice: $('voice').value === 'true' }; savePrefs(localStorage, prefs); };
$('theme').onchange = () => { prefs = { ...prefs, theme: $('theme').value }; savePrefs(localStorage, prefs); applyTheme(); };
$('clearHistory').onclick = () => { if (confirm('Delete all saved matches?')) { localStorage.removeItem('tennis-history-v1'); toast('History cleared'); } };

for (const tab of document.querySelectorAll('.tab')) {
  tab.onclick = () => {
    for (const t of document.querySelectorAll('.tab')) t.classList.toggle('active', t === tab);
    for (const v of ['play', 'history', 'settings']) $('view-' + v).hidden = v !== tab.dataset.tab;
    if (tab.dataset.tab === 'history') renderHistory();
  };
}

onStatus(s => {
  const el = $('status');
  el.textContent = `audio ${s.audio} · screen ${s.wake ? 'awake' : 'may sleep'}`;
  if (s.error) { const span = document.createElement('span'); span.className = 'err'; span.textContent = ` · ${s.error}`; el.append(span); }
});

if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js');
