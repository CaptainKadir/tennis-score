"""Generate every call clip in every announcer voice with Kokoro.
Usage: make-clips.py MODEL VOICES   (clip texts come from app/calls.js, voice ids from app/voices.js)"""
import json, os, subprocess, sys, tempfile
import numpy as np
import soundfile as sf
from kokoro_onnx import Kokoro

root = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..')
model, voices, *only = sys.argv[1:]   # optional trailing voice ids limit which voices are generated
js = "import {CLIP_TEXT} from './app/calls.js'; import {VOICE_OPTIONS} from './app/voices.js'; console.log(JSON.stringify({t: CLIP_TEXT, v: VOICE_OPTIONS.map(x => x.id)}))"
data = json.loads(subprocess.run(['node', '--input-type=module', '-e', js], cwd=root, capture_output=True, text=True, check=True).stdout)
# Brand names read by IPA so the model does not guess (Kokoro phoneme alphabet).
PHONEMES = {'yonex': 'jˈOnɛks', 'artengo': 'ɑɹtˈɛŋɡO', 'decathlon': 'dˈɛkəθlɑn'}

def trim(x, rate, thresh=0.01, pad=0.03):
    idx = np.where(np.abs(x) > thresh)[0]
    if len(idx) == 0: return x
    a = max(idx[0] - int(pad * rate), 0); b = min(idx[-1] + int(pad * rate), len(x))
    return x[a:b]

k = Kokoro(model, voices)
for v in (only or data['v']):
    lang = 'en-gb' if v.startswith('b') else 'en-us'
    outdir = os.path.join(root, 'app', 'clips', v); os.makedirs(outdir, exist_ok=True)
    for cid, text in data['t'].items():
        if os.path.exists(os.path.join(outdir, cid + '.m4a')) and not os.environ.get('FORCE'): continue  # only generate what is missing
        if cid in PHONEMES:
            samples, rate = k.create(PHONEMES[cid], voice=v, speed=1.0, lang=lang, is_phonemes=True)
        else:
            samples, rate = k.create(text.rstrip(',.'), voice=v, speed=1.0, lang=lang)
        samples = trim(samples, rate)
        with tempfile.TemporaryDirectory() as t:
            wav = os.path.join(t, 'x.wav'); sf.write(wav, samples, rate)
            subprocess.run(['afconvert', '-f', 'm4af', '-d', 'aac', wav, os.path.join(outdir, cid + '.m4a')], check=True)
    print('done', v, len(data['t']))
