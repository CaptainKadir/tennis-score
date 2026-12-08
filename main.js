import { newMatch, scorePoint, undoPoint, editMatch, defaultSettings } from './engine.js';
import { callFor, undoCallFor, repeatCallFor } from './calls.js';
import { saveMatch, loadMatch, clearMatch, resumeKind } from './storage.js';
import { displayModel } from './display.js';
import { startAudio, playClips, onStatus, setVoice } from './audio.js';
import { VOICE_OPTIONS } from './voices.js';
import { NAME_OPTIONS, DEFAULT_NAMES, nameLabel, validNames } from './names.js';
import { loadPrefs, savePrefs } from './prefs.js';
import { elapsedMs, pauseClock, resumeClock, reopenClock } from './clock.js';
import { rematchSettings } from './rematch.js';
import { createPressGuard } from './guard.js';
import { computeStats, detailModel } from './stats.js';
import { bumpBackup, resetBackup, shouldRemind, loadBackup } from './backup.js';
import { parseSets, pointsFromLabels, pointLabels, POINT_LABELS } from './editor.js';
import { VERSION } from './version.js';
import { makeEntry, addEntry, loadHistory, deleteEntry, exportHistory, importHistory, formatDuration, summaryText } from './history.js';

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
function applyTheme() {
  document.documentElement.dataset.theme = prefs.theme;
  const dark = prefs.theme === 'dark' || (prefs.theme === 'auto' && matchMedia('(prefers-color-scheme: dark)').matches);
  document.querySelector('meta[name="theme-color"]').content = dark ? '#0d1210' : '#f3f5f2';
}

// ---------- match screen ----------
function render() {
  const d = displayModel(match);
  for (const i of [0, 1]) {
    const row = $('row' + i);
    row.className = `row side${i}${d.server === i && !d.banner ? ' serving' : ''}`;
    row.querySelector('.name').textContent = d.names[i];
    const setsEl = row.querySelector('.sets');
    setsEl.textContent = d.sets.map(s => s[i]).join(' ');
    setsEl.dataset.n = String(d.sets.length);
    row.querySelector('.games').textContent = d.games[i];
    const pts = row.querySelector('.pts');
    pts.textContent = d.points[i];
    if (lastPts[i] !== d.points[i]) { pts.classList.remove('pop'); void pts.offsetWidth; pts.classList.add('pop'); }
  }
  lastPts = [...d.points];
  $('tbBadge').hidden = !d.tiebreak;
  $('banner').textContent = d.banner;
  const who = d.serverPartner ? `${d.serving}, partner ${d.serverPartner}` : d.serving;
  $('serve').textContent = d.banner ? '' : `${who} serves from the ${d.serveSide}`;
  $('p1').querySelector('span').textContent = d.names[0];
  $('p2').querySelector('span').textContent = d.names[1];
  $('pointButtons').hidden = match.winner !== null;
  $('endActions').hidden = match.winner === null;
  $('editScore').hidden = match.winner !== null;
  tickClock();
}

function tickClock() {
  const c = $('clock');
  if (!match || match.startedAt == null) { c.hidden = true; return; }
  c.hidden = false;
  const paused = match.pausedAt != null && match.finishedAt == null;
  c.textContent = (paused ? 'Paused ' : '') + formatDuration(elapsedMs(match, Date.now()) / 1000);
  c.classList.toggle('paused', paused);
  c.disabled = match.finishedAt != null;
  c.setAttribute('aria-label', paused ? 'Match time, paused. Tap to resume' : 'Match time, tap to pause');
}
$('clock').onclick = () => {
  if (!match || match.finishedAt != null) return;
  match = match.pausedAt != null ? resumeClock(match, Date.now()) : pauseClock(match, Date.now());
  saveMatch(localStorage, match);
  tickClock();
};
setInterval(tickClock, 1000);

function point(side) {
  if (!match || match.winner !== null || ed.open) return; // a point mid-edit would be overwritten by Save
  if (match.pausedAt != null) match = resumeClock(match, Date.now()); // scoring a point restarts the clock
  match = scorePoint(match, side);
  if (match.winner !== null) {
    const finishedAt = Date.now();
    match = { ...match, finishedAt };
    const entry = makeEntry(match, finishedAt);
    addEntry(localStorage, entry);
    bumpBackup(localStorage, 1);
    match.historyId = entry.id;
  }
  saveMatch(localStorage, match);
  speak(callFor(match));
  render();
}

function undo() {
  if (!match || match.history.length === 0) return;
  if (match.historyId) { deleteEntry(localStorage, match.historyId); bumpBackup(localStorage, -1); }
  const finishedAt = match.finishedAt;
  match = reopenClock(undoPoint(match), finishedAt, Date.now());
  saveMatch(localStorage, match);
  speak(undoCallFor(match));
  render();
}

// Headset / Watch Play/Pause: once repeats the score, twice within 2 s undoes (if enabled).
const pressGuard = createPressGuard(2000);
function headsetPress() {
  if (!match) return;
  if (prefs.headsetUndo && pressGuard.press(Date.now())) { undo(); return; }
  speak(repeatCallFor(match));
}

function begin(m, fresh) {
  match = fresh ? { ...m, startedAt: Date.now() } : m;
  startAudio({ p1: () => point(0), p2: () => point(1), undo: headsetPress }); // must run inside the tap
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
const kind = resumeKind(saved, Date.now());
$('resume').hidden = kind !== 'resume';
$('reopen').hidden = kind !== 'reopen';
$('resume').onclick = () => begin(saved, false);
$('reopen').onclick = () => begin(saved, false);

$('p1').onclick = () => point(0);
$('p2').onclick = () => point(1);
$('undo').onclick = undo;
function endMatch() {
  if (match && match.winner === null && !confirm('End this match without finishing?')) return;
  clearMatch(localStorage); location.reload();
}
$('rematch').onclick = () => begin(newMatch(rematchSettings(match)), true);
$('newMatch').onclick = endMatch;
$('again').onclick = endMatch;
$('share').onclick = () => { const e = loadHistory(localStorage).find(x => x.id === match.historyId); if (e) share(summaryText(e)); };
// ---------- edit score ----------
const ed = $('editor');
for (const id of ['eP0', 'eP1']) for (const l of POINT_LABELS) $(id).add(new Option(l, l));
$('editScore').onclick = () => {
  if (!match || match.winner !== null) return;
  const tb = match.tiebreak || match.superTiebreak;
  const d = displayModel(match);
  $('eSets').value = match.sets.map(s => `${s[0]}-${s[1]}`).join(', ');
  const labels = pointLabels(match.points);
  for (const i of [0, 1]) {
    $('eN' + i).textContent = d.names[i];
    $('eG' + i).value = match.games[i];
    $('eP' + i).value = labels[i]; $('eP' + i).hidden = tb;
    $('eT' + i).value = match.points[i]; $('eT' + i).hidden = !tb;
  }
  $('ePtsHead').textContent = tb ? 'Tiebreak' : 'Points';
  $('eServer').replaceChildren(new Option(d.names[0], '0'), new Option(d.names[1], '1'));
  $('eServer').value = String(match.server);
  const dbl = match.settings.format === 'doubles';
  $('ePartnerRow').hidden = !dbl;
  $('ePartner').value = String((match.partner ?? [0, 0])[match.server]);
  ed.showModal();
};
$('eServer').onchange = () => { $('ePartner').value = String((match.partner ?? [0, 0])[Number($('eServer').value)]); };
$('eCancel').onclick = () => ed.close();
$('eSave').onclick = () => {
  const sets = parseSets($('eSets').value);
  if (!sets) { toast('Finished sets: use a format like 6-4, 3-6'); return; }
  const tb = match.tiebreak || match.superTiebreak;
  const points = tb ? [Number($('eT0').value), Number($('eT1').value)] : pointsFromLabels($('eP0').value, $('eP1').value);
  if (!points) { toast('Advantage needs the other player on 40'); return; }
  const server = Number($('eServer').value);
  const partner = [...(match.partner ?? [0, 0])];
  if (match.settings.format === 'doubles') partner[server] = Number($('ePartner').value);
  const e = editMatch(match, { sets, games: [Number($('eG0').value), Number($('eG1').value)], points, server, partner });
  if (!e) { toast("That score isn't possible"); return; }
  match = e; saveMatch(localStorage, match); render(); ed.close(); toast('Score updated');
};

document.addEventListener('keydown', e => {
  if (e.repeat || ed.open || $('detail').open || wd.open || e.target.closest?.('input, select, textarea')) return;
  if (e.key === 'ArrowLeft') { e.preventDefault(); point(0); }
  else if (e.key === 'ArrowRight') { e.preventDefault(); point(1); }
  else if (e.key === 'Backspace') { e.preventDefault(); undo(); }
});

// ---------- history ----------
let filterKey = null;
const pairKey = e => [e.names[0], e.names[1]].sort().join('|');

function row(cls, left, right, tag = 'div') {
  const r = document.createElement(tag); r.className = cls;
  const l = document.createElement('span'); l.textContent = left;
  const v = document.createElement('span'); v.textContent = right; v.className = 'muted';
  r.append(l, v); return r;
}

function renderStats(all) {
  const st = computeStats(all);
  $('statsBox').hidden = all.length === 0;
  $('recordList').replaceChildren(...st.players.map(p => row('rec', p.name, `${p.wins}–${p.losses}`)));
  $('pairList').replaceChildren(...st.pairs.map(p => {
    const r = row('rec', `${p.a} vs ${p.b}`, `${p.aWins}–${p.bWins}`, 'button');
    r.onclick = () => { filterKey = p.key; renderHistory(); };
    return r;
  }));
}

function renderBackupBanner() {
  const show = shouldRemind(localStorage);
  $('backupBanner').hidden = !show;
  if (show) $('backupText').textContent = `${loadBackup(localStorage).since} matches since your last backup.`;
}

function openDetail(e) {
  const d = detailModel(e);
  $('dTitle').textContent = d.title;
  const t = $('dTable'); t.replaceChildren();
  const head = t.insertRow(); head.append(document.createElement('th'));
  for (const h of d.headers) { const th = document.createElement('th'); th.textContent = h; head.append(th); }
  d.rows.forEach((r, i) => {
    const tr = t.insertRow(); if (i === d.winner) tr.className = 'won';
    for (const c of r) { const td = tr.insertCell(); td.textContent = c; }
  });
  $('dFacts').textContent = `${new Date(e.date).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })} · ${d.duration} · ${d.format}`;
  $('dShare').onclick = () => share(summaryText(e));
  $('dDelete').onclick = () => { if (!confirm('Delete this match? This cannot be undone.')) return; deleteEntry(localStorage, e.id); $('detail').close(); renderHistory(); };
  $('detail').showModal();
}
$('dClose').onclick = () => $('detail').close();

function renderHistory() {
  const list = $('historyList'); list.replaceChildren();
  const all = loadHistory(localStorage);
  renderStats(all);
  renderBackupBanner();
  const items = filterKey ? all.filter(e => pairKey(e) === filterKey) : all;
  $('filterChip').hidden = !filterKey;
  if (filterKey) $('filterText').textContent = filterKey.replace('|', ' vs ');
  if (!items.length) { const p = document.createElement('div'); p.className = 'empty'; p.textContent = 'No finished matches yet.'; list.append(p); return; }
  for (const e of items) {
    const card = document.createElement('div'); card.className = 'card hist';
    card.onclick = () => openDetail(e);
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
    const sh = document.createElement('button'); sh.textContent = 'Share'; sh.onclick = ev => { ev.stopPropagation(); share(summaryText(e)); };
    const del = document.createElement('button'); del.textContent = 'Delete'; del.className = 'del';
    del.onclick = ev => { ev.stopPropagation(); if (!confirm('Delete this match? This cannot be undone.')) return; deleteEntry(localStorage, e.id); renderHistory(); };
    actions.append(sh, del);
    card.append(line, score, meta, actions);
    list.append(card);
  }
}
$('filterClear').onclick = () => { filterKey = null; renderHistory(); };
$('backupLater').onclick = () => { resetBackup(localStorage); renderBackupBanner(); };

// ---------- first-run guide ----------
const wd = $('welcome');
if (navigator.standalone || matchMedia('(display-mode: standalone)').matches) $('stepInstall').hidden = true;
wd.onclose = () => { if (!prefs.onboarded) { prefs = { ...prefs, onboarded: true }; savePrefs(localStorage, prefs); } };
$('welcomeDone').onclick = () => wd.close();
$('showWelcome').onclick = () => wd.showModal();
if (!prefs.onboarded) wd.showModal();

// ---------- settings + tabs ----------
for (const v of VOICE_OPTIONS) $('announcer').add(new Option(v.label, v.id));
$('announcer').value = prefs.announcer; setVoice(prefs.announcer);
$('announcer').onchange = () => { prefs = { ...prefs, announcer: $('announcer').value }; savePrefs(localStorage, prefs); setVoice(prefs.announcer); };
$('previewVoice').onclick = () => { const a = new Audio(`clips/${prefs.announcer}/deuce.m4a`); a.play().catch(() => toast('Could not play sample')); };
$('voice').value = String(prefs.voice); $('theme').value = prefs.theme; applyTheme();
$('voice').onchange = () => { prefs = { ...prefs, voice: $('voice').value === 'true' }; savePrefs(localStorage, prefs); };
$('headsetUndo').value = String(prefs.headsetUndo);
$('headsetUndo').onchange = () => { prefs = { ...prefs, headsetUndo: $('headsetUndo').value === 'true' }; savePrefs(localStorage, prefs); };
$('theme').onchange = () => { prefs = { ...prefs, theme: $('theme').value }; savePrefs(localStorage, prefs); applyTheme(); };
async function doExport() {
  const name = `tennis-history-${new Date().toISOString().slice(0, 10)}.json`;
  const file = new File([exportHistory(localStorage)], name, { type: 'application/json' });
  if (navigator.canShare && navigator.canShare({ files: [file] })) {
    try { await navigator.share({ files: [file] }); } catch (_) { return; } // cancelled: not backed up
  } else {
    const a = document.createElement('a'); a.href = URL.createObjectURL(file); a.download = name;
    document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  }
  resetBackup(localStorage); renderBackupBanner();
}
$('exportHistory').onclick = doExport;
$('backupNow').onclick = doExport;
$('importHistory').onclick = () => $('importFile').click();
$('importFile').onchange = async () => {
  const f = $('importFile').files[0]; $('importFile').value = '';
  if (!f) return;
  const r = f.size > 1e6 ? null : importHistory(localStorage, await f.text());
  toast(r ? `Imported ${r.added} match${r.added === 1 ? '' : 'es'}${r.skipped ? `, skipped ${r.skipped}` : ''}` : 'Not a Tennis Score backup');
};
$('clearHistory').onclick = () => { if (confirm('Delete all saved matches?')) { localStorage.removeItem('tennis-history-v1'); toast('History cleared'); } };

for (const tab of document.querySelectorAll('.tab')) {
  tab.onclick = () => {
    for (const t of document.querySelectorAll('.tab')) {
      t.classList.toggle('active', t === tab);
      if (t === tab) t.setAttribute('aria-current', 'page'); else t.removeAttribute('aria-current');
    }
    document.body.dataset.tab = tab.dataset.tab;
    for (const v of ['play', 'history', 'settings']) $('view-' + v).hidden = v !== tab.dataset.tab;
    if (tab.dataset.tab === 'history') renderHistory();
  };
}

onStatus(s => {
  const el = $('status');
  el.textContent = `audio ${s.audio} · screen ${s.wake ? 'awake' : 'may sleep'}`;
  if (s.error) { const span = document.createElement('span'); span.className = 'err'; span.textContent = ` · ${s.error}`; el.append(span); }
});

if ('serviceWorker' in navigator) {
  const hadController = !!navigator.serviceWorker.controller;
  navigator.serviceWorker.register('sw.js');
  // A new version took over. Reload at once when no match is running; otherwise wait so a live match is never interrupted.
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (!hadController) return;
    if (!match) location.reload(); else toast('Update installed. It applies next time you open the app.');
  });
}
$('appVersion').textContent = VERSION;
