import { gameState } from './engine.js';
import { nameLabel } from './names.js';

const L = { love: '0', fifteen: '15', thirty: '30', forty: '40' };

export function displayModel(m) {
  const done = m.winner !== null;
  const g = gameState(m);
  let points;
  if (g.type === 'deuce') points = ['40', '40'];
  else if (g.type === 'advantage') points = g.side === 0 ? ['AD', '40'] : ['40', 'AD'];
  else if (g.type === 'tiebreak') points = [String(m.points[0]), String(m.points[1])];
  else { points = ['', '']; points[m.server] = L[g.server]; points[1 - m.server] = L[g.receiver]; }
  return {
    sets: m.sets, games: done ? ['', ''] : m.games, points: done ? ['', ''] : points, server: m.server,
    serveSide: (m.points[0] + m.points[1]) % 2 === 0 ? 'right' : 'left',
    tiebreak: m.tiebreak || m.superTiebreak,
    names: [nameLabel(m, 0), nameLabel(m, 1)],
    serving: nameLabel(m, m.server),
    serverPartner: m.settings.format === 'doubles' && m.partner ? m.partner[m.server] + 1 : null,
    banner: m.winner === null ? '' : `${nameLabel(m, m.winner)} wins`,
  };
}
