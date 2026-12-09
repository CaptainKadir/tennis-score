// Point tags derived from the score BEFORE the point (read-only use of the engine's gameState).
import { gameState } from './engine.js';

export function pointTags(before, winner) {
  const g = gameState(before), srv = before.server;
  const bp = g.type === 'advantage' ? g.side !== srv
    : g.type === 'score' ? g.receiver === 'forty' // 30-40, or no-ad 40-40 (deciding point)
    : false; // deuce, tiebreak
  return { srv, bp, brk: bp && winner !== srv };
}
