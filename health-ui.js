// Health card in the match detail dialog. All text is set with textContent: the paste comes from the clipboard.
import { parseHealth, makeHealth, formatHealth, matchRange, shortcutUrl } from './health.js';
import { loadHistory, setHealth } from './history.js';

export function createHealthCard({ $, storage, toast, copyText, shortcutName, onChange, readClipboard }) {
  let id = null;
  const entry = () => loadHistory(storage).find(e => e.id === id) || null;

  function paint() {
    const e = entry();
    $('dHealth').hidden = !e;
    if (!e) return;
    const text = formatHealth(e.health);
    $('hData').hidden = !text; $('hEmpty').hidden = !!text;
    if (text) {
      $('hText').textContent = text;
      $('hSrc').textContent = e.health.source === 'shortcut' ? 'From your Health shortcut' : 'Entered by hand';
    }
    const url = shortcutUrl(shortcutName());
    $('hRun').hidden = !url;
    if (url) $('hRun').href = url; else $('hRun').removeAttribute('href');
  }

  function save(r, source) {
    if (!r.ok) { toast(r.error); return false; }
    if (!setHealth(storage, id, makeHealth(r.fields, source, Date.now()))) { toast('Could not save health data'); return false; }
    toast(r.clamped ? 'Saved, but some values were out of range and were adjusted' : 'Health data saved');
    paint(); onChange(); return true;
  }

  $('hPaste').onclick = async () => {
    if (!id) return;
    let text;
    try { text = await readClipboard(); } catch (_) { toast('Could not read the clipboard. Allow paste, or enter by hand'); return; }
    save(parseHealth(text), 'shortcut');
  };
  $('hForm').onsubmit = ev => {
    ev.preventDefault();
    if (!id) return;
    const o = {};
    for (const [k, el] of [['kcal', 'hfKcal'], ['avgHr', 'hfAvg'], ['maxHr', 'hfMax'], ['minutes', 'hfMin']]) { const v = $(el).value.trim(); if (v) o[k] = v; }
    if (save(parseHealth(JSON.stringify(o)), 'manual')) $('hForm').reset();
  };
  $('hRemove').onclick = () => { if (id && setHealth(storage, id, null)) { toast('Health data removed'); paint(); onChange(); } };
  $('hCopyRange').onclick = () => { const e = entry(); const r = e && matchRange(e); if (r) copyText(r); else toast('No match times to copy'); };

  return { show(entryId) { id = entryId; if (id) $('hForm').reset(); $('hManual').open = false; paint(); }, hide() { id = null; $('dHealth').hidden = true; } };
}
