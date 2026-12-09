// Detail model for a match still in progress (same shape as stats.detailModel, winner -1).
import { nameLabel } from './names.js';
import { elapsedMs } from './clock.js';
import { formatDuration } from './history.js';

export function liveDetail(m, now) {
  const sets = [...m.sets.map(s => [...s]), [m.games[0], m.games[1]]];
  const names = [nameLabel(m, 0), nameLabel(m, 1)];
  return {
    title: `Live: ${names[0]} vs ${names[1]}`,
    headers: sets.map((_, i) => `Set ${i + 1}`),
    rows: [0, 1].map(i => [names[i], ...sets.map(s => s[i])]),
    duration: formatDuration(elapsedMs(m, now) / 1000),
    winner: -1,
    format: m.settings.format.charAt(0).toUpperCase() + m.settings.format.slice(1),
    date: new Date(m.startedAt ?? now).toISOString(),
  };
}
