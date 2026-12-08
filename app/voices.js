// Announcer voices: each id is a folder of pre-recorded clips under app/clips/.
export const VOICE_OPTIONS = [
  { id: 'bf_emma', label: 'Emma (British, female)' },
  { id: 'bm_george', label: 'George (British, male)' },
  { id: 'bf_isabella', label: 'Isabella (British, female)' },
  { id: 'af_nicole', label: 'Nicole (American, female)' },
  { id: 'bm_daniel', label: 'Daniel (British, male)' },
  { id: 'bm_lewis', label: 'Lewis (British, male)' },
];
export const DEFAULT_VOICE = 'bf_emma';
export const validVoice = id => VOICE_OPTIONS.some(v => v.id === id);
