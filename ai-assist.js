// Optional AI assist (Google Gemini). Pure logic: prompt, request, response validation, comparison with the
// tapped score, trim mapping, error classification. The caller supplies fetch, so tests never hit the network.
// The API key lives only in this device's localStorage (own slot, never in prefs, backups or share text) and is
// only ever sent in the x-goog-api-key header to generativelanguage.googleapis.com. Never log it.
import { LEAD_MS, TAIL_MS } from './recording-timeline.js';

// Model ids from the Gemini API models page (Dec 2026). The default is a Flash model.
export const MODELS = [
  ['gemini-3.8-flash', 'Gemini 3.8 Flash (recommended)'],
  ['gemini-3.6-flash', 'Gemini 3.6 Flash'],
  ['gemini-3.5-flash-lite', 'Gemini 3.5 Flash-Lite (cheapest)'],
  ['gemini-4-hydrogen', 'Gemini 4 Hydrogen'],
];
export const DEFAULT_MODEL = MODELS[0][0];
export const KEY_STORAGE = 'tennis-ai-key-v1';
export const ENDPOINT = 'https://generativelanguage.googleapis.com/v1beta/models';
// Inline requests must stay under 20 MB in total; base64 adds a third, so cap the raw clip at 14 MB.
export const MAX_INLINE_BYTES = 14_000_000;
export const PAD_BEFORE_MS = 1000, PAD_AFTER_MS = 1500; // context kept around the suggested serve start / point end

export function normalizeAi(a) {
  const o = a && typeof a === 'object' ? a : {};
  return { enabled: o.enabled === true, model: MODELS.some(m => m[0] === o.model) ? o.model : DEFAULT_MODEL };
}

export function loadAiKey(storage) { try { return String(storage.getItem(KEY_STORAGE) ?? '').trim(); } catch (_) { return ''; } }
export function saveAiKey(storage, key) {
  const k = String(key ?? '').trim();
  try { if (k) storage.setItem(KEY_STORAGE, k); else storage.removeItem(KEY_STORAGE); } catch (_) { /* ignore */ }
}
export function clearAiKey(storage) { try { storage.removeItem(KEY_STORAGE); } catch (_) { /* ignore */ } }

export const fitsInline = bytes => bytes > 0 && bytes <= MAX_INLINE_BYTES;

// No player names or match details are sent, only the video and this text.
export function buildPrompt({ clipSec }) {
  return [
    `This video is one tennis point filmed on a phone, ${Number(clipSec).toFixed(1)} seconds long. It may include some time before the serve and after the point ends.`,
    'Watch it and answer with ONE JSON object and nothing else, with exactly these keys:',
    '"serve_start_sec": seconds from the start of the video when the server starts the serve motion or ball toss, or null if unclear;',
    '"point_end_sec": seconds from the start of the video when the point is clearly over (ball dead or out of play), or null if unclear;',
    '"winner": "server" or "returner" for who won the point, or "unknown" if you cannot tell;',
    '"shot_count": your estimate of how many shots were hit including the serve, as an integer, or null;',
    '"note": one short sentence describing how the point went.',
    'Use JSON numbers, not strings. Do not guess when unsure: use null or "unknown".',
  ].join('\n');
}

export function buildRequest({ model, key, base64, mime, prompt }) {
  if (!MODELS.some(m => m[0] === model)) throw new Error('unknown model');
  return {
    url: `${ENDPOINT}/${model}:generateContent`,
    init: {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key },
      body: JSON.stringify({
        contents: [{ role: 'user', parts: [{ inlineData: { mimeType: mime, data: base64 } }, { text: prompt }] }],
        generationConfig: { responseMimeType: 'application/json', temperature: 0 },
      }),
    },
  };
}

export function extractText(json) {
  const parts = json?.candidates?.[0]?.content?.parts;
  if (!Array.isArray(parts)) return null;
  const t = parts.filter(p => p && typeof p.text === 'string' && !p.thought).map(p => p.text).join('');
  return t || null;
}

const num = v => (typeof v === 'number' && Number.isFinite(v) ? v : null);
// text -> {startSec,endSec,winner,shots,note} or null when it is not a JSON object. Bad fields become null/'unknown'.
export function parseAiResult(text, clipSec) {
  if (typeof text !== 'string' || !text.trim()) return null;
  let o;
  try { o = JSON.parse(text.trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '')); } catch (_) { return null; }
  if (!o || typeof o !== 'object' || Array.isArray(o)) return null;
  const max = Number.isFinite(clipSec) && clipSec > 0 ? clipSec : Infinity;
  let s = num(o.serve_start_sec), e = num(o.point_end_sec);
  if (s != null) s = Math.min(Math.max(0, s), max);
  if (e != null) e = Math.min(Math.max(0, e), max);
  if (s != null && e != null && e <= s) { s = null; e = null; }
  const w = typeof o.winner === 'string' ? o.winner.trim().toLowerCase() : '';
  const n = num(o.shot_count);
  return {
    startSec: s, endSec: e,
    winner: w === 'server' || w === 'returner' ? w : 'unknown',
    shots: n != null && n >= 0 && n <= 100 ? Math.round(n) : null,
    note: typeof o.note === 'string' ? o.note.replace(/[\u0000-\u001f]+/g, ' ').trim().slice(0, 200) : '',
  };
}

// Does the guess agree with who was tapped as the winner? clip: {winner: 0|1, srv?: 0|1}.
export function compareWinner(result, clip) {
  const srv = clip?.srv;
  if (!result || (result.winner !== 'server' && result.winner !== 'returner') || (srv !== 0 && srv !== 1) || (clip.winner !== 0 && clip.winner !== 1)) return { status: 'unknown' };
  const predicted = result.winner === 'server' ? srv : 1 - srv;
  return { status: predicted === clip.winner ? 'agree' : 'disagree', predicted };
}

// result carries absolute recording times (absStartMs/absEndMs). Returns the {s,e} the clip viewer stores as a
// trim (playWindow adds them to clip.startMs - LEAD_MS and clip.endMs + TAIL_MS), or null when nothing is suggested.
export function trimFromSuggestion(result, clip) {
  if (!result || (result.absStartMs == null && result.absEndMs == null)) return null;
  const s = result.absStartMs != null ? Math.round(result.absStartMs - PAD_BEFORE_MS - (clip.startMs - LEAD_MS)) : 0;
  const e = result.absEndMs != null ? Math.round(result.absEndMs + PAD_AFTER_MS - (clip.endMs + TAIL_MS)) : 0;
  return { s, e };
}

export function classifyFailure(status, body) {
  const msg = String(body?.error?.message ?? ''), reason = JSON.stringify(body?.error?.details ?? '');
  if (status === 401 || status === 403 || /API_KEY_INVALID|API key not valid/i.test(msg + reason)) return 'badkey';
  if (status === 429 || body?.error?.status === 'RESOURCE_EXHAUSTED') return 'quota';
  if (status === 413 || /size|too large|exceeds/i.test(msg)) return 'toobig';
  if (status === 404) return 'model';
  if (status >= 500) return 'server';
  return 'rejected';
}

const MESSAGES = {
  nokey: 'Add your Gemini key in Settings > AI assist first.',
  nocut: 'This clip could not be cut on its own, so there is nothing small enough to analyse.',
  toobig: 'This clip is too big to upload for analysis. Shorter clips or a lower video frame rate help.',
  offline: 'You are offline. Analysis needs a connection.',
  network: 'Could not reach Google. Check your connection and try again.',
  badkey: 'Google rejected the key. Check it in Settings > AI assist.',
  quota: 'Google says the key is out of quota or rate limited. Try again later.',
  model: 'That model is not available for this key. Pick another in Settings > AI assist.',
  server: 'Google had a problem. Try again in a moment.',
  rejected: 'Google could not analyse this clip.',
  blocked: 'Google declined to analyse this clip.',
  badjson: 'The answer was not usable. Nothing was changed.',
};
export const aiErrorMessage = code => MESSAGES[code] ?? MESSAGES.rejected;

export class AiError extends Error {
  constructor(code) { super(aiErrorMessage(code)); this.name = 'AiError'; this.code = code; }
}

// Sends one clip (already base64) and returns the validated result, or throws AiError(code).
// Error messages are fixed strings: nothing from the request or the network error is ever passed on.
export async function analyseClip({ fetchImpl, key, model, base64, bytes, mime = 'video/mp4', clipSec, online = true }) {
  if (!key) throw new AiError('nokey');
  if (!base64 || !(bytes > 0)) throw new AiError('nocut');
  if (!fitsInline(bytes)) throw new AiError('toobig');
  if (!online) throw new AiError('offline');
  const { url, init } = buildRequest({ model, key, base64, mime, prompt: buildPrompt({ clipSec }) });
  let res;
  try { res = await fetchImpl(url, init); } catch (_) { throw new AiError('network'); }
  let body = null;
  try { body = await res.json(); } catch (_) { /* handled below */ }
  if (!res.ok) throw new AiError(classifyFailure(res.status, body));
  if (body?.promptFeedback?.blockReason) throw new AiError('blocked');
  const text = extractText(body);
  if (text == null && body?.candidates?.[0]?.finishReason === 'SAFETY') throw new AiError('blocked');
  const r = parseAiResult(text, clipSec);
  if (!r) throw new AiError('badjson');
  return r;
}
