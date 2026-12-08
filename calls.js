// Turns match state into an ordered list of clip ids to play.
import { gameState } from './engine.js';

const NUMBER_WORDS = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten',
  'eleven', 'twelve', 'thirteen', 'fourteen', 'fifteen', 'sixteen', 'seventeen', 'eighteen', 'nineteen', 'twenty'];

export const CLIP_TEXT = {
  love: 'Love', fifteen: 'Fifteen', thirty: 'Thirty', forty: 'Forty',
  deuce: 'Deuce', advantage: 'Advantage',
  set: 'Set', wins: 'wins', 'score-is': 'score is',
  'game-set-match': 'Game, set, match,',
  'player-one': 'Player one', 'player-two': 'Player two',
  undo: 'Undo', ready: 'Ready',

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

// Point scores are read server first; game, set and match scores are read Player one first.
export function callFor(match) {
  const e = match.lastEvent;
  if (!e) return [];
  if (e.type === 'match') {
    // overall score: numbers only, Player one's count first in every set
    return ['game-set-match', player(e.side), ...match.sets.flatMap(([a, b]) => [num(a), num(b)])];
  }
  let ids;
  if (e.type === 'set') {
    const wins = [0, 0];
    for (const [a, b] of match.sets) wins[a > b ? 0 : 1] += 1;
    ids = ['set', player(e.side), num(wins[0]), num(wins[1])];
  } else if (e.type === 'game') {
    ids = [player(e.side), 'wins', 'score-is', num(match.games[0]), num(match.games[1])];
  } else {
    ids = scoreCall(match);
  }
  return ids;
}

export function undoCallFor(match) {
  return ['undo', ...scoreCall(match)];
}
