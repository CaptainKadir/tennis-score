import { DEFAULT_VOICE, validVoice } from './voices.js';
import { DEFAULT_VIDEO, normalizeVideo } from './video-config.js';
import { normalizeCalib } from './calibration.js';
import { normalizePressAction } from './press-action.js';
import { normalizeAi } from './ai-assist.js';
import { normalizeShortcutName } from './health.js';

const KEY = 'tennis-prefs-v1';
export const defaultPrefs = { voice: true, announcer: DEFAULT_VOICE, theme: 'dark', headsetUndo: true, onboarded: false, video: { ...DEFAULT_VIDEO }, calib: null, lineSuggest: false, pressAction: 'star', ai: normalizeAi(), shortcutName: normalizeShortcutName() };

export function loadPrefs(storage) {
  try {
    const p = JSON.parse(storage.getItem(KEY));
    if (p && typeof p === 'object') {
      return {
        voice: typeof p.voice === 'boolean' ? p.voice : defaultPrefs.voice,
        announcer: validVoice(p.announcer) ? p.announcer : defaultPrefs.announcer,
        theme: ['auto', 'light', 'dark'].includes(p.theme) ? p.theme : defaultPrefs.theme,
        headsetUndo: typeof p.headsetUndo === 'boolean' ? p.headsetUndo : defaultPrefs.headsetUndo,
        onboarded: typeof p.onboarded === 'boolean' ? p.onboarded : defaultPrefs.onboarded,
        video: normalizeVideo(p.video),
        calib: normalizeCalib(p.calib),
        lineSuggest: p.lineSuggest === true,
        pressAction: normalizePressAction(p.pressAction),
        ai: normalizeAi(p.ai),
        shortcutName: normalizeShortcutName(p.shortcutName),
      };
    }
  } catch (_) { /* fall through */ }
  return { ...defaultPrefs };
}

export function savePrefs(storage, prefs) {
  try { storage.setItem(KEY, JSON.stringify(prefs)); } catch (_) { /* ignore */ }
}
