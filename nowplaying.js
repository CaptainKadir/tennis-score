// Text for the Now Playing screen (Apple Watch, lock screen, AirPods). Pure: takes displayModel() output.
export const HINT = 'Prev = P1 | Next = P2 | Pause 2x = undo';
const MAX_NAME = 10;
const short = n => (n.length > MAX_NAME ? n.slice(0, MAX_NAME - 1) + '…' : n);

export function nowPlaying(d) {
  if (!d) return { title: HINT, artist: 'Loxford Tennis Score' };
  const [a, b] = d.names;
  const versus = `${a} v ${b}`;
  if (d.banner) {
    const sets = d.sets.map(s => `${s[0]}-${s[1]}`).join(' ');
    return { title: d.banner, artist: [sets, versus].filter(Boolean).join(' · ') };
  }
  const s = d.server, mine = d.points[s], theirs = d.points[1 - s];
  const score = d.tiebreak ? `${mine}-${theirs}` : mine === '40' && theirs === '40' ? 'Deuce' : `${mine}-${theirs}`;
  const title = `${score} · ${short(d.names[s])} serving${d.tiebreak ? ' · Tiebreak' : ''}`;
  const won = [0, 0];
  for (const set of d.sets) { if (set[0] > set[1]) won[0]++; else if (set[1] > set[0]) won[1]++; }
  return { title, artist: `Games ${d.games[0]}-${d.games[1]} · Sets ${won[0]}-${won[1]} · ${versus}` };
}
