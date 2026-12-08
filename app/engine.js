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
    server: settings.firstServer, partner: [0, 0], winner: null, history: [], lastEvent: null,
  };
  return startSet(m);
}

// Serve passes to the other team; the team that just served uses its other partner next time.
function swapServer(m) {
  m.partner[m.server] ^= 1;
  m.server = 1 - m.server;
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
    sets: match.sets.map(x => [...x]), partner: [...(match.partner ?? [0, 0])], history: [...match.history, snapshot(match)],
  };
  m.points[side] += 1;
  const inTb = m.tiebreak || m.superTiebreak;
  const w = inTb
    ? tiebreakWinner(m.points, m.superTiebreak ? 10 : 7)
    : gameWinner(m.points, m.settings.noAd);

  if (w === null) {
    const total = m.points[0] + m.points[1];
    if (inTb && total % 2 === 1) swapServer(m);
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
    swapServer(m);
    if (a === G && b === G && !(isFinalSet(m) && m.settings.finalSet === 'advantage')) {
      m.tiebreak = true;
      m.tbFirstServer = m.server;
    }
    m.lastEvent = { type: 'game', side: w, changeEnds };
    return m;
  }

  m.sets.push(m.superTiebreak ? tbPoints : [a, b]); // a super tiebreak keeps its own point score
  if (wasTb) { m.partner[m.server] ^= 1; m.server = 1 - m.tbFirstServer; } else swapServer(m);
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

// What the next point is worth: 'match-point', 'set-point', 'deciding-point' (no-ad 40-40) or null.
export function pointStatus(match) {
  if (match.winner !== null) return null;
  let status = null;
  for (const side of [0, 1]) {
    const t = scorePoint(match, side).lastEvent.type;
    if (t === 'match') return 'match-point';
    if (t === 'set') status = 'set-point';
  }
  if (status) return status;
  const [a, b] = match.points;
  if (match.settings.noAd && !match.tiebreak && !match.superTiebreak && a === 3 && b === 3) return 'deciding-point';
  return null;
}

const isCount = n => Number.isInteger(n) && n >= 0 && n <= 99;
const isPair = a => Array.isArray(a) && a.length === 2 && a.every(isCount);

// Correct the score by hand. Returns the new match (undoable), or null when the score is impossible.
export function editMatch(match, edit) {
  if (match.winner !== null) return null;
  const sets = edit.sets ?? match.sets;
  const games = edit.games ?? match.games;
  const points = edit.points ?? match.points;
  const server = edit.server ?? match.server;
  const partner = edit.partner ?? match.partner ?? [0, 0];
  if (!Array.isArray(sets) || !sets.every(s => isPair(s) && s[0] !== s[1])) return null;
  if (!isPair(games) || !isPair(points)) return null;
  if (server !== 0 && server !== 1) return null;
  if (!Array.isArray(partner) || partner.length !== 2 || !partner.every(p => p === 0 || p === 1)) return null;

  const m = {
    ...match, sets: sets.map(s => [...s]), games: [...games], points: [...points], server,
    partner: [...partner], history: [...match.history, snapshot(match)], lastEvent: null,
  };
  const wins = [0, 0];
  for (const [a, b] of m.sets) wins[a > b ? 0 : 1] += 1;
  if (wins[0] >= needed(m.settings) || wins[1] >= needed(m.settings)) return null;

  const G = m.settings.gamesPerSet;
  const finalSet = isFinalSet(m);
  const playOn = finalSet && m.settings.finalSet === 'advantage';
  m.superTiebreak = finalSet && m.settings.finalSet === 'super';
  if (m.superTiebreak) {
    if (games[0] !== 0 || games[1] !== 0) return null;
    m.tiebreak = false;
  } else {
    const [a, b] = m.games;
    if (!playOn && Math.max(a, b) > G) return null;
    if (Math.max(a, b) >= G && Math.abs(a - b) >= 2) return null; // set already decided
    m.tiebreak = !playOn && a === G && b === G;
  }
  if (m.tiebreak || m.superTiebreak) {
    if (tiebreakWinner(m.points, m.superTiebreak ? 10 : 7) !== null) return null;
    const flips = Math.floor((m.points[0] + m.points[1] + 1) / 2);
    m.tbFirstServer = flips % 2 ? 1 - m.server : m.server;
  } else {
    const [a, b] = m.points;
    // long deuces keep counting (4-4, 5-4 ...), so any tied-or-one-apart score from 3-3 up is legal
    if (m.settings.noAd ? Math.max(a, b) > 3 : Math.max(a, b) > 3 && (Math.min(a, b) < 3 || Math.abs(a - b) > 1)) return null;
    if (gameWinner(m.points, m.settings.noAd) !== null) return null;
    m.tbFirstServer = null;
  }
  return m;
}
