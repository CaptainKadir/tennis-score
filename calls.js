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
  'to-serve': 'to serve', 'side-right': 'Right side', 'side-left': 'Left side',
  ...Object.fromEntries(NUMBER_WORDS.map((w, i) => [`n${i}`, w])),
};

const player = side => (side === 0 ? 'player-one' : 'player-two');
const num = n => `n${Math.min(n, 20)}`;

const sideClip = m => ((m.points[0] + m.points[1]) % 2 === 0 ? 'side-right' : 'side-left');
const toServe = m => [player(m.server), 'to-serve'];

function scoreCall(match) {
  const g = gameState(match);
  if (g.type === 'deuce') return ['deuce'];
  if (g.type === 'advantage') return ['advantage', player(g.side)];
  if (g.type === 'tiebreak') return [num(g.server), num(g.receiver)];
  return [g.server, g.receiver];
}

// All scores are read from the serving player's side first.
export function callFor(match) {
  const e = match.lastEvent;
  if (!e) return [];
  if (e.type === 'match') return ['game-set-match', player(e.side)];
  const s = match.server;
  let ids;
  if (e.type === 'set') {
    const wins = [0, 0];
    for (const [a, b] of match.sets) wins[a > b ? 0 : 1] += 1;
    ids = ['set', player(e.side), 'sets', num(wins[s]), num(wins[1 - s])];
  } else if (e.type === 'game') {
    ids = ['game', player(e.side), 'games', num(match.games[s]), num(match.games[1 - s])];
  } else {
    ids = scoreCall(match);
  }
  if (e.changeEnds) ids.push('change-ends');
  const prev = match.history[match.history.length - 1];
  const serverChanged = e.type !== 'point' || (prev && prev.server !== match.server);
  if (serverChanged) ids.push(...toServe(match));
  ids.push(sideClip(match));
  return ids;
}

export function undoCallFor(match) {
  return ['undo', ...scoreCall(match), sideClip(match)];
}
