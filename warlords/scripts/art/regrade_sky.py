#!/usr/bin/env python3
"""Re-grade the painted sky panorama (public/assets/env/sky.webp).

The painting's clouds, ridges and sun stay; only its broad colour changes: the grey-brown murk
on the side away from the sun becomes a clean 青绿 sky (azurite zenith, celadon middle, warm
rose-gold horizon). Usage: regrade_sky.py <original.webp> <out.webp>   (needs numpy + Pillow)
"""
import sys
import numpy as np
from PIL import Image, ImageFilter

src, out = sys.argv[1:3]
im = Image.open(src).convert('RGB')
W, H = im.size
a = np.asarray(im, np.float32) / 255
lin = np.where(a <= 0.04045, a / 12.92, ((a + 0.055) / 1.055) ** 2.4)


def blur(x, r):
    """Gaussian blur that wraps in u (the panorama tiles) and clamps in v; x: HxWx3 linear."""
    p = int(r * 3)
    e = np.pad(np.pad(x, ((0, 0), (p, p), (0, 0)), 'wrap'), ((p, p), (0, 0), (0, 0)), 'edge')
    k = np.exp(-0.5 * (np.arange(-p, p + 1) / r) ** 2)
    k /= k.sum()
    n = e.shape[0] + 2 * p, e.shape[1] + 2 * p
    f = np.fft.rfft2(e, n, axes=(0, 1)) * np.fft.rfft2(np.outer(k, k), n)[..., None]
    b = np.fft.irfft2(f, n, axes=(0, 1))
    return b[2 * p:2 * p + x.shape[0], 2 * p:2 * p + x.shape[1]].astype(np.float32)


hexc = lambda h: np.array([((c / 255 + 0.055) / 1.055) ** 2.4 for c in bytes.fromhex(h)], np.float32)
v = np.linspace(0, 1, H)[:, None]
u = np.linspace(0, 1, W)[None, :]
SUN_U, HORIZON = 0.81, 0.70
du = np.abs(((u - SUN_U + 0.5) % 1) - 0.5) * 2  # 0 at the sun … 1 opposite
near = np.clip(1 - du / 0.62, 0, 1) ** 1.6
t = np.clip(v / HORIZON, 0, 1)  # 0 zenith … 1 horizon


def ramp(stops):
    xs = [s[0] for s in stops]
    cs = np.stack([hexc(s[1]) for s in stops])
    return np.stack([np.interp(t, xs, cs[:, c]) for c in range(3)], -1)


away = ramp([(0, '1f4f86'), (0.35, '3f7fae'), (0.62, '86b8c6'), (0.82, 'b9d3cf'), (0.94, 'd6dccb'), (1, 'dfe0d0')])
sunny = ramp([(0, '2c5a8c'), (0.35, '6f9fb6'), (0.6, 'd3c6a6'), (0.8, 'f7cd90'), (0.93, 'fbcb8a'), (1, 'f3dbb8')])
want = away * (1 - near[..., None]) + sunny * near[..., None]

low = blur(lin, W * 0.05)
detail = np.clip(lin / np.maximum(low, 1e-3), 0.25, 2.6)
# keep dark strokes (ridges, cloud bellies) but let them sit in the new air
new = want * (0.12 + 0.88 * detail ** 0.85)
k = np.clip(0.86 - 0.5 * near * np.exp(-((v - 0.56) / 0.22) ** 2), 0, 1)[..., None]  # the sun's own glow is already right
res = lin * (1 - k) + new * k
s = np.clip(res, 0, 1)
s = np.where(s <= 0.0031308, s * 12.92, 1.055 * s ** (1 / 2.4) - 0.055)
rng = np.random.default_rng(1)
s8 = np.clip(s * 255 + rng.uniform(-0.6, 0.6, s.shape), 0, 255).astype(np.uint8)  # dither: no banding
Image.fromarray(s8).save(out, quality=88, method=6)
