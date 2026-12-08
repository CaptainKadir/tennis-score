"""Draw the app icon (tennis ball on a dark court-green gradient) at every size. Needs Pillow."""
import os
from PIL import Image, ImageDraw, ImageChops

OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'app')
S = 1024  # draw big, then downsample

def draw():
    img = Image.new('RGB', (S, S))
    px = img.load()
    top, bot = (24, 62, 40), (9, 16, 12)       # court green -> near black
    for y in range(S):
        t = y / (S - 1)
        c = tuple(int(top[i] + (bot[i] - top[i]) * t) for i in range(3))
        for x in range(S): px[x, y] = c
    d = ImageDraw.Draw(img)
    # baseline and service line hint
    line = (255, 255, 255)
    d.rectangle([0, int(S * 0.80), S, int(S * 0.80) + 10], fill=(46, 96, 64))
    cx, cy, r = S // 2, int(S * 0.47), int(S * 0.29)
    # soft shadow
    sh = Image.new('L', (S, S), 0); ImageDraw.Draw(sh).ellipse([cx - r, int(S * 0.76) - 22, cx + r, int(S * 0.76) + 22], fill=90)
    img.paste((0, 0, 0), mask=sh.filter(__import__('PIL.ImageFilter', fromlist=['x']).GaussianBlur(18)))
    ball = Image.new('RGB', (S, S), (197, 224, 0))
    bd = ImageDraw.Draw(ball)
    w = int(r * 0.11)
    for off in (-1.22, 1.22):                  # the two seams
        o = int(off * r); R = int(r * 1.12)
        bd.ellipse([cx + o - R, cy - R, cx + o + R, cy + R], outline=line, width=w)
    mask = Image.new('L', (S, S), 0); ImageDraw.Draw(mask).ellipse([cx - r, cy - r, cx + r, cy + r], fill=255)
    # highlight
    hl = Image.new('L', (S, S), 0); ImageDraw.Draw(hl).ellipse([cx - int(r * .62), cy - int(r * .72), cx - int(r * .1), cy - int(r * .3)], fill=70)
    ball.paste((255, 255, 210), mask=hl.filter(__import__('PIL.ImageFilter', fromlist=['x']).GaussianBlur(22)))
    img.paste(ball, mask=mask)
    return img

big = draw()
for size, name in [(512, 'icon-512.png'), (192, 'icon-192.png'), (180, 'icon-180.png')]:
    big.resize((size, size), Image.LANCZOS).save(os.path.join(OUT, name))
print('icons written')
