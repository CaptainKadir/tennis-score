// Pure tennis scoring engine. No DOM, no side effects.

export const defaultSettings = {
  format: 'singles', noAd: false, sets: 3, gamesPerSet: 6, finalSet: 'tiebreak', firstServer: 0,
};

const NAMES = ['love', 'fifteen', 'thirty', 'forty'];

export function newMatch(settings = defaultSettings) {
  return {
    settings, sets: [], games: [0, 0], points: [0, 0],
    tiebreak: false, superTiebreak: false,
    server: settings.firstServer, winner: null, history: [], lastEvent: null,
  };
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

export function scorePoint(match, side) {
  if (match.winner !== null) return match;
  const next = { ...match, points: [...match.points], games: [...match.games], history: [...match.history, snapshot(match)] };
  next.points[side] += 1;
  const w = gameWinner(next.points, match.settings.noAd);
  if (w === null) {
    next.lastEvent = { type: 'point', side, changeEnds: false };
    return next;
  }
  next.games[w] += 1;
  next.points = [0, 0];
  next.server = 1 - next.server;
  next.lastEvent = { type: 'game', side: w, changeEnds: false };
  return next;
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
