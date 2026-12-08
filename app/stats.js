// Records and head-to-head from saved matches.
import { formatDuration } from './history.js';

export function computeStats(entries) {
  const players = new Map();
  const pairs = new Map();
  const rec = n => { if (!players.has(n)) players.set(n, { name: n, wins: 0, losses: 0 }); return players.get(n); };
  for (const e of entries) {
    const w = e.names[e.winner], l = e.names[1 - e.winner];
    rec(w).wins += 1; rec(l).losses += 1;
    const [a, b] = w < l ? [w, l] : [l, w];
    const key = `${a}|${b}`;
    if (!pairs.has(key)) pairs.set(key, { key, a, b, aWins: 0, bWins: 0, matches: 0 });
    const p = pairs.get(key);
    p.matches += 1;
    if (w === a) p.aWins += 1; else p.bWins += 1;
  }
  return {
    total: entries.length,
    players: [...players.values()].sort((x, y) => y.wins - x.wins || (y.wins + y.losses) - (x.wins + x.losses) || x.name.localeCompare(y.name)),
    pairs: [...pairs.values()].sort((x, y) => y.matches - x.matches || x.key.localeCompare(y.key)),
  };
}

export function detailModel(e) {
  return {
    title: `${e.names[e.winner]} d. ${e.names[1 - e.winner]}`,
    headers: e.sets.map((_, i) => `Set ${i + 1}`),
    rows: [0, 1].map(i => [e.names[i], ...e.sets.map(s => s[i])]),
    duration: formatDuration(e.durationSec),
    winner: e.winner,
    format: e.format.charAt(0).toUpperCase() + e.format.slice(1),
    date: e.date,
  };
}
