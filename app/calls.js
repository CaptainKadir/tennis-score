// Turns match state into an ordered list of clip ids to play.
import { gameState } from './engine.js';

const NUMBER_WORDS = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten',
  'eleven', 'twelve', 'thirteen', 'fourteen', 'fifteen', 'sixteen', 'seventeen', 'eighteen', 'nineteen', 'twenty'];

export const CLIP_TEXT = {
  love: 'Love', fifteen: 'Fifteen', thirty: 'Thirty', forty: 'Forty',
  deuce: 'Deuce', advantage: 'Advantage',
  game: 'Game', set: 'Set', games: 'Games,', sets: 'Sets,',
  'game-set-match': 'Game, set, match,',
  'player-one': 'Player one', 'player-two': 'Player two',
  'change-ends': 'Change ends', undo: 'Undo', ready: 'Ready',
  ...Object.fromEntries(NUMBER_WORDS.map((w, i) => [`n${i}`, w])),
};

const player = side => (side === 0 ? 'player-one' : 'player-two');
const num = n => `n${Math.min(n, 20)}`;

function scoreCall(match) {
  const g = gameState(match);
  if (g.type === 'deuce') return ['deuce'];
  if (g.type === 'advantage') return ['advantage', player(g.side)];
  if (g.type === 'tiebreak') return [num(g.server), num(g.receiver)];
  return [g.server, g.receiver];
}

export function callFor(match) {
  const e = match.lastEvent;
  if (!e) return [];
  let ids;
  if (e.type === 'match') return ['game-set-match', player(e.side)];
  if (e.type === 'set') {
    const wins = [0, 0];
    for (const [a, b] of match.sets) wins[a > b ? 0 : 1] += 1;
    ids = ['set', player(e.side), 'sets', num(wins[e.side]), num(wins[1 - e.side])];
  } else if (e.type === 'game') {
    ids = ['game', player(e.side), 'games', num(match.games[e.side]), num(match.games[1 - e.side])];
  } else {
    ids = scoreCall(match);
  }
  if (e.changeEnds) ids.push('change-ends');
  return ids;
}

export function undoCallFor(match) {
  return ['undo', ...scoreCall(match)];
}
