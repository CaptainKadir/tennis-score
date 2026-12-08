"""Builds app/voice-test/index.html from kokoro-list.txt and list.txt (audition only)."""
import os
d = os.path.join(os.path.dirname(__file__), '..', 'app', 'voice-test')
def rows(f):
    p = os.path.join(d, f)
    return [l.strip().split('|') for l in open(p) if l.strip()] if os.path.exists(p) else []
rec = ['af_heart','af_bella','af_nicole','af_sarah','am_michael','am_fenrir','am_adam','bf_emma','bm_george','bm_fable']
k = {i: n for i, n in rows('kokoro-list.txt')}
def card(i, n): return f'<div class="v"><b>{n}</b><audio controls preload="none" src="{i}.m4a"></audio></div>'
recommended = ''.join(card(f'kokoro-{v}', f'Kokoro {v}') for v in rec if f'kokoro-{v}' in k)
more = ''.join(card(i, n) for i, n in k.items() if i.replace('kokoro-', '') not in rec)
mac = ''.join(card(i, n + ' (macOS, current style)') for i, n in rows('list.txt'))
open(os.path.join(d, 'index.html'), 'w').write(f'''<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Voice audition</title>
<style>body{{font-family:-apple-system,sans-serif;background:#0d1210;color:#eee;padding:16px;max-width:520px;margin:0 auto}}.v{{background:#16201a;border-radius:14px;padding:12px;margin:10px 0}}audio{{width:100%;margin-top:8px}}p{{color:#93a198;font-size:14px}}h3{{margin-top:28px}}</style></head>
<body><h2>Pick a voice</h2><p>Every clip says the same sample. af = American female, am = American male, bf = British female, bm = British male. Tell me the exact name you like.</p>
<h3>Kokoro, recommended</h3>{recommended}<h3>Kokoro, more</h3>{more}<h3>For comparison</h3>{mac}</body></html>''')
print('built')
