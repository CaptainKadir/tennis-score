// Turns match state into an ordered list of clip ids to play.
import { gameState, pointStatus } from './engine.js';
import { nameId } from './names.js';

const NUMBER_WORDS = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten',
  'eleven', 'twelve', 'thirteen', 'fourteen', 'fifteen', 'sixteen', 'seventeen', 'eighteen', 'nineteen', 'twenty',
  'twenty one', 'twenty two', 'twenty three', 'twenty four', 'twenty five', 'twenty six', 'twenty seven',
  'twenty eight', 'twenty nine', 'thirty'];

export const CLIP_TEXT = {
  love: 'Love', fifteen: 'Fifteen', thirty: 'Thirty', forty: 'Forty',
  deuce: 'Deuce', advantage: 'Advantage',
  set: 'Set', wins: 'wins', 'score-is': 'score is',
  wilson: 'Wilson', yonex: 'Yo nex', artengo: 'Ar ten go', decathlon: 'Deck a thlon',
  'game-set-match': 'Game, set, match,',
  'player-one': 'Player one', 'player-two': 'Player two',
  'deciding-point': 'Deciding point', 'set-point': 'Set point', 'match-point': 'Match point',
  undo: 'Undo', ready: 'Ready',

  ...Object.fromEntries(NUMBER_WORDS.map((w, i) => [`n${i}`, w])),
};

const player = (m, side) => nameId(m, side);
const num = n => `n${Math.min(n, 30)}`;


function scoreCall(match) {
  const g = gameState(match);
  if (g.type === 'deuce') return ['deuce'];
  if (g.type === 'advantage') return ['advantage', player(match, g.side)];
  if (g.type === 'tiebreak') return [num(g.server), num(g.receiver)];
  return [g.server, g.receiver];
}

// Point scores are read server first; game, set and match scores are read Player one first.
export function callFor(match) {
  const e = match.lastEvent;
  if (!e) return [];
  if (e.type === 'match') {
    // overall score: numbers only, Player one's count first in every set
    return ['game-set-match', player(match, e.side), ...match.sets.flatMap(([a, b]) => [num(a), num(b)])];
  }
  let ids;
  if (e.type === 'set') {
    const wins = [0, 0];
    for (const [a, b] of match.sets) wins[a > b ? 0 : 1] += 1;
    ids = ['set', player(match, e.side), num(wins[0]), num(wins[1])];
  } else if (e.type === 'game') {
    ids = [player(match, e.side), 'wins', 'score-is', num(match.games[0]), num(match.games[1])];
  } else {
    ids = scoreCall(match);
    const status = pointStatus(match);
    if (status) ids.push(status);
  }
  return ids;
}

export function undoCallFor(match) {
  return ['undo', ...scoreCall(match)];
}

// Current score, read on request (headset single press). No event needed.
export function repeatCallFor(match) {
  if (match.winner !== null) return callFor(match);
  const ids = scoreCall(match);
  const status = pointStatus(match);
  if (status) ids.push(status);
  return ids;
}
