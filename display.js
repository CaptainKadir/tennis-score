import { gameState } from './engine.js';

const L = { love: '0', fifteen: '15', thirty: '30', forty: '40' };

export function displayModel(m) {
  const g = gameState(m);
  let points;
  if (g.type === 'deuce') points = ['40', '40'];
  else if (g.type === 'advantage') points = g.side === 0 ? ['AD', '40'] : ['40', 'AD'];
  else if (g.type === 'tiebreak') points = [String(m.points[0]), String(m.points[1])];
  else { points = ['', '']; points[m.server] = L[g.server]; points[1 - m.server] = L[g.receiver]; }
  return {
    sets: m.sets, games: m.games, points, server: m.server,
    serveSide: (m.points[0] + m.points[1]) % 2 === 0 ? 'right' : 'left',
    tiebreak: m.tiebreak || m.superTiebreak,
    banner: m.winner === null ? '' : `Player ${m.winner === 0 ? 'one' : 'two'} wins`,
  };
}
