// Pure tennis scoring engine. No DOM, no side effects.

export const defaultSettings = {
  format: 'singles', noAd: false, sets: 3, gamesPerSet: 6, finalSet: 'tiebreak', firstServer: 0,
  names: ['player-one', 'player-two'],
};

const NAMES = ['love', 'fifteen', 'thirty', 'forty'];

function needed(settings) { return Math.ceil(settings.sets / 2); }

function isFinalSet(m) {
  if (m.settings.sets < 2) return false; // final-set options apply to multi-set matches only
  const wins = [0, 0];
  for (const [a, b] of m.sets) wins[a > b ? 0 : 1] += 1;
  const n = needed(m.settings);
  return wins[0] === n - 1 && wins[1] === n - 1;
}

// Prepare a fresh set: reset games/points and decide whether it is a super tiebreak.
function startSet(m) {
  m.games = [0, 0];
  m.points = [0, 0];
  m.tiebreak = false;
  m.superTiebreak = isFinalSet(m) && m.settings.finalSet === 'super';
  if (m.superTiebreak) m.tbFirstServer = m.server;
  return m;
}

export function newMatch(settings = defaultSettings) {
  const m = {
    settings, sets: [], games: [0, 0], points: [0, 0],
    tiebreak: false, superTiebreak: false, tbFirstServer: null,
    server: settings.firstServer, winner: null, history: [], lastEvent: null,
  };
  return startSet(m);
}

function snapshot(m) {
  const { history, ...rest } = m;
  return rest;
}

function gameWinner(points, noAd) {
  const [a, b] = points;
  if (noAd) {
    if (a >= 4) return 0;
    if (b >= 4) return 1;
    return null;
  }
  if (a >= 4 && a - b >= 2) return 0;
  if (b >= 4 && b - a >= 2) return 1;
  return null;
}

function tiebreakWinner(points, target) {
  const [a, b] = points;
  if (a >= target && a - b >= 2) return 0;
  if (b >= target && b - a >= 2) return 1;
  return null;
}

export function scorePoint(match, side) {
  if (match.winner !== null) return match;
  const m = {
    ...match, points: [...match.points], games: [...match.games],
    sets: match.sets.map(x => [...x]), history: [...match.history, snapshot(match)],
  };
  m.points[side] += 1;
  const inTb = m.tiebreak || m.superTiebreak;
  const w = inTb
    ? tiebreakWinner(m.points, m.superTiebreak ? 10 : 7)
    : gameWinner(m.points, m.settings.noAd);

  if (w === null) {
    const total = m.points[0] + m.points[1];
    if (inTb && total % 2 === 1) m.server = 1 - m.server;
    m.lastEvent = { type: 'point', side, changeEnds: inTb && total % 6 === 0 };
    return m;
  }

  // a game (or tiebreak) was won
  m.games[w] += 1;
  const tbPoints = [...m.points];
  m.points = [0, 0];
  const total = m.games[0] + m.games[1];
  const changeEnds = total % 2 === 1;
  const G = m.settings.gamesPerSet, [a, b] = m.games;
  const wasTb = inTb;
  const setWon = wasTb || (Math.max(a, b) >= G && Math.abs(a - b) >= 2);

  if (!setWon) {
    m.server = 1 - m.server;
    if (a === G && b === G && !(isFinalSet(m) && m.settings.finalSet === 'advantage')) {
      m.tiebreak = true;
      m.tbFirstServer = m.server;
    }
    m.lastEvent = { type: 'game', side: w, changeEnds };
    return m;
  }

  m.sets.push(m.superTiebreak ? tbPoints : [a, b]); // a super tiebreak keeps its own point score
  if (wasTb) m.server = 1 - m.tbFirstServer; else m.server = 1 - m.server;
  const wins = [0, 0];
  for (const [x, y] of m.sets) wins[x > y ? 0 : 1] += 1;
  if (wins[w] >= needed(m.settings)) {
    m.winner = w;
    m.games = [a, b];
    m.tiebreak = false; m.superTiebreak = false;
    m.lastEvent = { type: 'match', side: w, changeEnds: false };
    return m;
  }
  startSet(m);
  m.lastEvent = { type: 'set', side: w, changeEnds };
  return m;
}

export function undoPoint(match) {
  if (match.history.length === 0) return match;
  const prev = match.history[match.history.length - 1];
  return { ...prev, history: match.history.slice(0, -1) };
}

export function gameState(match) {
  const s = match.server, r = 1 - s;
  const [ps, pr] = [match.points[s], match.points[r]];
  if (match.tiebreak || match.superTiebreak) return { type: 'tiebreak', server: ps, receiver: pr };
  if (match.settings.noAd) {
    return { type: 'score', server: NAMES[Math.min(ps, 3)], receiver: NAMES[Math.min(pr, 3)] };
  }
  if (ps >= 3 && pr >= 3) {
    if (ps === pr) return { type: 'deuce' };
    return { type: 'advantage', side: ps > pr ? s : r };
  }
  return { type: 'score', server: NAMES[ps], receiver: NAMES[pr] };
}
