"""Generate audition samples with Kokoro. Usage: kokoro-audition.py MODEL VOICES OUTDIR [voice ...]"""
import sys, subprocess, tempfile, os
import soundfile as sf
from kokoro_onnx import Kokoro

model, voices, outdir, *want = sys.argv[1:]
k = Kokoro(model, voices)
avail = sorted(k.get_voices())
print("available:", avail)
want = want or [v for v in avail if v[:2] in ("af", "am", "bf", "bm")]
TEXT = ("Fifteen love. Thirty love. Forty love. Deuce. Advantage Wilson. Yonex wins, score is 3 2. "
        "Artengo wins, Decathlon. Game, set, match, Wilson. Six four, three six, six two.")
lines = []
for v in want:
    lang = "en-gb" if v[0] == "b" else "en-us"
    samples, rate = k.create(TEXT, voice=v, speed=1.0, lang=lang)
    with tempfile.TemporaryDirectory() as t:
        wav = os.path.join(t, "x.wav"); sf.write(wav, samples, rate)
        out = os.path.join(outdir, f"kokoro-{v}.m4a")
        subprocess.run(["afconvert", "-f", "m4af", "-d", "aac", wav, out], check=True)
    lines.append(f"kokoro-{v}|Kokoro {v}")
    print("ok", v)
open(os.path.join(outdir, "kokoro-list.txt"), "w").write("\n".join(lines) + "\n")
