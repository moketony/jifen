"""
生成技能图标 _icon.png（512×512，奖杯造型）
用 Pillow 直接绘制，输出到技能 assets 目录
"""
from PIL import Image, ImageDraw
import math
import os

SIZE = 512
OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'assets', '_icon.png')

img = Image.new('RGBA', (SIZE, SIZE), (0, 0, 0, 0))
d = ImageDraw.Draw(img)

# ── 背景：圆角方形 + 渐变 ──
bg = Image.new('RGBA', (SIZE, SIZE), (0, 0, 0, 0))
bgd = ImageDraw.Draw(bg)
for y in range(SIZE):
    t = y / SIZE
    r = int(0x0f * (1 - t) + 0x08 * t)
    g = int(0x6e * (1 - t) + 0x4c * t)
    b = int(0x56 * (1 - t) + 0x3c * t)
    bgd.line([(0, y), (SIZE, y)], fill=(r, g, b, 255))

mask = Image.new('L', (SIZE, SIZE), 0)
ImageDraw.Draw(mask).rounded_rectangle([0, 0, SIZE - 1, SIZE - 1], radius=112, fill=255)
img.paste(bg, (0, 0), mask)
d = ImageDraw.Draw(img)

GOLD = (255, 209, 102, 255)
GOLD_D = (240, 168, 48, 255)
GOLD_L = (255, 233, 168, 255)
CREAM = (255, 248, 230, 255)
MINT = (159, 225, 203, 235)
CORAL = (240, 153, 123, 220)

# ── 奖杯把手 ──
d.arc([104, 156, 250, 302], start=90, end=270, fill=(255, 209, 102, 150), width=22)
d.arc([262, 156, 408, 302], start=270, end=90, fill=(255, 209, 102, 150), width=22)

# ── 杯身 ──
d.rounded_rectangle([152, 140, 360, 176], radius=18, fill=GOLD_L)
d.polygon([(168, 168), (344, 168), (336, 250), (256, 310), (176, 250)], fill=GOLD)
d.polygon([(168, 168), (256, 168), (256, 310), (176, 250)], fill=GOLD_D)

# 杯身高光
d.line([(198, 190), (198, 232)], fill=(255, 243, 214, 140), width=13)

# ── 杯柱与底座 ──
d.rounded_rectangle([238, 300, 274, 362], radius=9, fill=(224, 154, 42, 255))
d.rounded_rectangle([198, 352, 314, 378], radius=13, fill=(209, 143, 34, 255))
d.rounded_rectangle([176, 376, 336, 414], radius=19, fill=(192, 127, 28, 255))

# ── 杯身正面星星 ──
cx, cy, R = 256, 214, 46
pts = []
for i in range(10):
    ang = -math.pi / 2 + i * math.pi / 5
    rad = R if i % 2 == 0 else R * 0.44
    pts.append((cx + rad * math.cos(ang), cy + rad * math.sin(ang)))
d.polygon(pts, fill=CREAM)

# ── 装饰圆点 ──
d.ellipse([87, 103, 105, 121], fill=MINT)
d.ellipse([407, 103, 425, 121], fill=MINT)
d.ellipse([123, 417, 137, 431], fill=CORAL)
d.ellipse([375, 417, 389, 431], fill=CORAL)

img.save(OUT, 'PNG')
print(f'✓ 已生成 {OUT}  ({os.path.getsize(OUT)} 字节)')
