import { newMatch, scorePoint, undoPoint, defaultSettings } from './engine.js';
import { callFor, undoCallFor } from './calls.js';
import { saveMatch, loadMatch, clearMatch } from './storage.js';
import { displayModel } from './display.js';
import { startAudio, playClips, onStatus } from './audio.js';

const $ = id => document.getElementById(id);
let match = null;

function render() {
  const d = displayModel(match);
  for (const i of [0, 1]) {
    const row = $('row' + i);
    row.classList.toggle('serving', d.server === i);
    row.querySelector('.sets').textContent = d.sets.map(s => s[i]).join(' ');
    row.querySelector('.games').textContent = d.games[i];
    row.querySelector('.pts').textContent = d.points[i];
  }
  $('banner').textContent = d.banner;
  $('serve').textContent = d.banner ? '' : `Player ${d.server + 1} serves from the ${d.serveSide}`;
}

function point(side) {
  if (!match || match.winner !== null) return;
  match = scorePoint(match, side);
  saveMatch(localStorage, match);
  playClips(callFor(match));
  render();
}
function undo() {
  if (!match) return;
  const before = match;
  match = undoPoint(match);
  if (match === before) return;
  saveMatch(localStorage, match);
  playClips(undoCallFor(match));
  render();
}

async function begin(m) {
  match = m;
  startAudio({ p1: () => point(0), p2: () => point(1), undo }); // must run inside the tap
  $('setup').hidden = true; $('match').hidden = false;
  render();
  playClips(['ready']);
}

function readSettings() {
  return {
    ...defaultSettings,
    format: $('format').value, noAd: $('noAd').value === 'true', sets: Number($('sets').value),
    finalSet: $('finalSet').value, firstServer: Number($('firstServer').value),
  };
}

$('start').onclick = () => begin(newMatch(readSettings()));
const saved = loadMatch(localStorage);
if (saved && saved.winner === null) $('resume').hidden = false;
$('resume').onclick = () => begin(saved);
$('p1').onclick = () => point(0);
$('p2').onclick = () => point(1);
$('undo').onclick = undo;
$('newMatch').onclick = () => {
  if (match && match.winner === null && !confirm('Discard this match?')) return;
  clearMatch(localStorage); location.reload();
};
document.addEventListener('keydown', e => {
  if (e.key === 'ArrowLeft') point(0); else if (e.key === 'ArrowRight') point(1); else if (e.key === 'Backspace') undo();
});
onStatus(s => {
  $('status').innerHTML = `audio: ${s.audio} · screen lock: ${s.wake ? 'held' : 'not held'}` +
    (s.error ? ` · <span class="err">${s.error.replace(/</g, '&lt;')}</span>` : '');
});
if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js');
