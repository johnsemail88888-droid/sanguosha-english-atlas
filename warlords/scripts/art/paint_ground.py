#!/usr/bin/env python3
"""Paints the ground textures of warlords/public/assets/tex with code (numpy + Pillow, no downloads):

  dirt.webp   trodden loess: dry brush dabs, hairline cracks, half-buried pebbles (no plank streaks)
  mud.webp    river silt: cool grey-ochre washes, ripple strokes, water-worn stones
  ridge.webp  far mountain faces: overlapping spurs brushed with hemp-fibre strokes (披麻皴)
  grass.webp  the shipped painting with its big light / dark blotches levelled (they repeated as camouflage)

All tile. Usage: paint_ground.py <tex dir> [dirt mud ridge grass]
"""
import sys, os
import numpy as np
from PIL import Image

N = 1024
rng = np.random.default_rng(7)


def fnoise(n, cells, seed):
    """Tileable value noise, `cells` = (cx, cy) lattice cells per image."""
    r = np.random.default_rng(seed)
    cx, cy = cells
    g = r.random((cy, cx))
    x = np.arange(n) / n * cx
    y = np.arange(n) / n * cy
    x0 = x.astype(int); y0 = y.astype(int)
    fx = x - x0; fy = y - y0
    fx = fx * fx * (3 - 2 * fx); fy = fy * fy * (3 - 2 * fy)
    a = g[np.ix_(y0 % cy, x0 % cx)]; b = g[np.ix_(y0 % cy, (x0 + 1) % cx)]
    c = g[np.ix_((y0 + 1) % cy, x0 % cx)]; d = g[np.ix_((y0 + 1) % cy, (x0 + 1) % cx)]
    return (a + (b - a) * fx) * (1 - fy)[:, None] + (c + (d - c) * fx) * fy[:, None]


def fbm(n, cells, seed, oct=4, gain=0.5):
    s = 0; a = 1; t = 0
    for i in range(oct):
        s = s + a * fnoise(n, (cells[0] << i, cells[1] << i), seed + i * 17); t += a; a *= gain
    return s / t


def blur(img, sigma):
    """Wrapping gaussian blur (FFT)."""
    f = np.fft.fftfreq(img.shape[0])
    k = np.exp(-2 * (np.pi * sigma) ** 2 * (f[:, None] ** 2 + f[None, :] ** 2))
    if img.ndim == 3:
        return np.stack([np.real(np.fft.ifft2(np.fft.fft2(img[..., c]) * k)) for c in range(3)], -1)
    return np.real(np.fft.ifft2(np.fft.fft2(img) * k))


def sst(a, b, x):
    t = np.clip((x - a) / (b - a), 0, 1)
    return t * t * (3 - 2 * t)


BR = np.random.default_rng(99).random((64, 256))


def patch(cv, x, y, r):
    """Wrapped index window around (x, y)."""
    xs = np.arange(int(np.floor(x - r)), int(np.ceil(x + r)) + 1)
    ys = np.arange(int(np.floor(y - r)), int(np.ceil(y + r)) + 1)
    return np.ix_(ys % N, xs % N), xs[None, :] - x, ys[:, None] - y


def stroke(cv, x, y, ang, L, W, col, alpha, bend=0.0, dry=0.5, taper=0.5):
    """One brush stroke centred on (x, y): bristle streaks along it, soft tapered ends."""
    ix, dx, dy = patch(cv, x, y, L / 2 + W + abs(bend) * L)
    c, s = np.cos(ang), np.sin(ang)
    u = (dx * c + dy * s) / (L / 2)
    v = -dx * s + dy * c - bend * L * (u * u - 0.33)
    hw = W / 2 * (1 - taper * np.clip(np.abs(u), 0, 1) ** 2)
    e = np.abs(v) / np.maximum(hw, 0.3)
    m = sst(1.05, 0.7, e) * sst(1.0, 0.8, np.abs(u))
    bi = BR[(np.clip(v / max(W, 1) * 24 + 32, 0, 63)).astype(int), (np.clip(u * 40 + 128, 0, 255)).astype(int) // 6 + int(abs(x * 7 + y * 3)) % 200]
    m = m * (1 - dry * sst(0.35, 0.8, bi * (0.6 + 0.5 * np.clip(u + 0.5, 0, 1)))) * alpha
    cv[ix] += (np.asarray(col) - cv[ix]) * m[..., None]


def pebble(cv, x, y, r, col, squash=0.7, ang=0.0, shadow=0.45):
    # soft contact shadow (light from the upper left), then the stone with a lit crown and an ink rim
    ix, dx, dy = patch(cv, x, y, r * 2.2)
    c, s = np.cos(ang), np.sin(ang)
    sh = np.hypot(dx - r * 0.35, (dy - r * 0.35) / squash) / r
    cv[ix] *= 1 - (shadow * sst(1.45, 0.7, sh))[..., None]
    u = dx * c + dy * s; v = (-dx * s + dy * c) / squash
    wob = 1 + 0.09 * np.sin(3 * np.arctan2(v, u) + x) + 0.06 * np.sin(5 * np.arctan2(v, u) + y)
    d = np.hypot(u, v) / (r * wob)
    m = sst(1.0, 0.86, d)
    lit = 0.82 + 0.36 * sst(0.9, -0.9, (dx + dy) / r) - 0.22 * sst(0.72, 1.0, d)
    cv[ix] += (np.asarray(col) * lit[..., None] - cv[ix]) * m[..., None]


def srgb(r, g, b):
    return np.array([r, g, b], float) / 255


def save(cv, path, q=88):
    Image.fromarray((np.clip(cv, 0, 1) * 255 + 0.5).astype(np.uint8)).save(path, quality=q, method=6)
    print(path, os.path.getsize(path))


def dirt():
    lo, mid, hi = srgb(146, 116, 78), srgb(172, 141, 98), srgb(196, 167, 122)
    n = fbm(N, (3, 3), 11, 4)
    cv = lo + (mid - lo) * sst(0.25, 0.6, n)[..., None] + (hi - mid) * sst(0.5, 0.85, n)[..., None]
    for i in range(5200):
        x, y = rng.random(2) * N
        k = rng.random()
        t = n[int(y), int(x)] + (rng.random() - 0.5) * 0.35
        col = lo + (hi - lo) * np.clip(t, 0, 1) + (rng.random() - 0.5) * np.array([0.03, 0.02, 0.0])
        stroke(cv, x, y, rng.normal(0.5, 0.9), 30 + 90 * k * k, 7 + 20 * rng.random(), col, 0.28 + 0.3 * rng.random(), (rng.random() - 0.5) * 0.25, 0.75)
    # shallow scuffs: a dark dab with a lit lip
    for i in range(150):
        x, y = rng.random(2) * N; a = rng.random() * 6.28; L = 22 + 40 * rng.random()
        stroke(cv, x, y, a, L, 9, lo * 0.86, 0.4, 0.1, 0.4)
        stroke(cv, x + 4, y + 5, a, L * 0.9, 4, hi * 1.04, 0.45, 0.1, 0.5)
    # hairline cracks
    for i in range(46):
        x, y = rng.random(2) * N; a = rng.random() * 6.28
        for k in range(rng.integers(3, 8)):
            L = 14 + 22 * rng.random()
            stroke(cv, x, y, a, L, 2.2, lo * 0.62, 0.5, 0, 0.2, 0.8)
            x += np.cos(a) * L * 0.8; y += np.sin(a) * L * 0.8; a += rng.normal(0, 0.5)
    for i in range(430):
        x, y = rng.random(2) * N; r = 2.2 + 9 * rng.random() ** 3.2
        g = 0.82 + 0.25 * rng.random()
        col = (srgb(178, 160, 134) if rng.random() < 0.7 else srgb(150, 152, 148)) * g
        pebble(cv, x, y, r, col, 0.62 + 0.3 * rng.random(), rng.random() * 3.1)
    return cv


def mud():
    lo, mid, hi = srgb(104, 104, 92), srgb(138, 132, 112), srgb(170, 160, 134)
    n = fbm(N, (2, 4), 31, 4)
    cv = lo + (mid - lo) * sst(0.3, 0.6, n)[..., None] + (hi - mid) * sst(0.5, 0.8, n)[..., None]
    for i in range(3600):
        x, y = rng.random(2) * N
        t = n[int(y), int(x)] + (rng.random() - 0.5) * 0.3
        col = lo + (hi - lo) * np.clip(t, 0, 1)
        stroke(cv, x, y, rng.normal(0.0, 0.22), 60 + 120 * rng.random(), 6 + 16 * rng.random(), col, 0.3 + 0.25 * rng.random(), (rng.random() - 0.5) * 0.2, 0.75)
    for i in range(300):  # ripple lips
        x, y = rng.random(2) * N; L = 50 + 90 * rng.random(); b = (rng.random() - 0.5) * 0.2
        stroke(cv, x, y, rng.normal(0, 0.12), L, 4, hi * 1.06, 0.4, b, 0.6)
        stroke(cv, x, y + 5, rng.normal(0, 0.05), L, 4, lo * 0.85, 0.3, b, 0.6)
    cl = fbm(N, (4, 4), 77, 3)
    k = 0
    while k < 520:
        x, y = rng.random(2) * N
        if rng.random() > sst(0.42, 0.7, cl[int(y), int(x)]) + 0.06: continue
        k += 1
        r = 3 + 15 * rng.random() ** 2.6
        base = [srgb(150, 148, 138), srgb(118, 132, 134), srgb(172, 156, 128), srgb(104, 116, 110)][rng.integers(0, 4)]
        pebble(cv, x, y, r, base * (0.85 + 0.3 * rng.random()), 0.6 + 0.3 * rng.random(), rng.normal(0, 0.5))
    return cv


def ridge():
    """Tone only (grey): pale = lit crest, dark = ink. Broad spurs overlap, long hemp-fibre strokes fan from each spine."""
    base = 0.62 + 0.10 * (fbm(N, (3, 2), 5, 4) - 0.5)
    cv = np.repeat(base[..., None], 3, -1)
    r = np.random.default_rng(21)
    spurs = []
    for (cnt, W0, W1, asp) in [(13, 190, 290, 1.7), (22, 100, 180, 1.9), (22, 55, 95, 2.0)]:
        lay = []
        for i in range(cnt):
            W = W0 + (W1 - W0) * r.random()
            lay.append((r.random() * N, r.random() * N, W, W * asp * (0.8 + 0.5 * r.random())))
        lay.sort(key=lambda s: s[1])
        spurs += lay
    for (x0, y0, W, L) in spurs:
        xs = np.arange(int(x0 - W * 1.6), int(x0 + W * 1.6) + 1); ys = np.arange(int(y0) - 2, int(y0 + L) + 1)
        ix = np.ix_(ys % N, xs % N)
        v = np.clip((ys - y0) / L, 0, 1)[:, None]
        ph, ph2, amp = r.random() * 6.28, r.random() * 6.28, W * (0.10 + 0.16 * r.random())
        lean = (r.random() - 0.5) * W * 0.9
        spine = lambda q: x0 + lean * q + amp * (np.sin(q * 3.4 + ph) - np.sin(ph)) + amp * 0.4 * (np.sin(q * 9.1 + ph2) - np.sin(ph2))
        skew = 0.72 + 0.56 * r.random()  # one flank broader than the other
        half = lambda q: 2 + W * np.minimum(1.0, 0.62 * np.sqrt(q) + 0.5 * q)
        c = spine(v); h = half(v)
        t = (xs[None, :] - c) / h
        t = np.where(t > 0, t / skew, t * skew)
        jag = 0.22 * (fnoise(N, (22, 22), int(x0))[ix] - 0.5) + 0.12 * (fnoise(N, (64, 64), int(y0))[ix] - 0.5)
        e = np.abs(t) + jag
        body = (1 - sst(0.38, 0.95, v))
        a = sst(1.02, 0.86, e) * body
        # a wash: pale along the crest, deepening down both flanks (more on the shade side), pale again in the mist at the foot
        tone = 0.80 - 0.17 * sst(-0.25, 0.9, t) - 0.16 * sst(0.35, 1.0, np.abs(t)) + 0.08 * sst(0.3, 0.0, np.abs(t + 0.1))
        cv[ix] += (tone[..., None] - cv[ix]) * (a * 0.9)[..., None]
        # ink gathers in the fold behind the upper contour
        f = sst(0.93, 1.02, e) * sst(1.55, 1.02, e) * (1 - sst(0.25, 0.8, v)) * 0.34
        cv[ix] *= 1 - f[..., None]
        n = int(L / 3.1)
        for i in range(n):
            q = (i + r.random()) / n * 0.85
            side = -1 if r.random() < 0.46 else 1
            ln = W * (0.45 + 0.75 * r.random()) * (0.6 + 0.4 * q)
            sl = 0.20 + 0.16 * q + 0.24 * r.random()
            off = r.random() ** 1.1 * half(q) * 0.75
            cx = spine(q) + side * (off + np.sin(sl) * ln / 2); cy = y0 + q * L + off * 0.8 + np.cos(sl) * ln / 2
            fade = 1 - sst(0.5, 0.88, q)
            ink = (0.10 + 0.20 * r.random()) * fade * (1.2 if side > 0 else 0.8)
            stroke(cv, cx, cy, np.pi / 2 - side * sl, ln, 2.2 + 3.4 * r.random() ** 2, (0.10,) * 3, ink, side * 0.12, 0.6, 0.9)
        # broken contour line
        for i in range(int(L / 16)):
            q = r.random() * 0.62; side = -1 if r.random() < 0.5 else 1
            hh = half(q) * (skew if side > 0 else 1 / skew)
            dq = 0.02; dh = (half(q + dq) - half(q)) * (skew if side > 0 else 1 / skew) * side + spine(q + dq) - spine(q)
            stroke(cv, spine(q) + side * hh * 0.97, y0 + q * L, np.arctan2(dq * L, dh), 26 + 34 * r.random(), 3 + 3.5 * r.random(), (0.10,) * 3, 0.34 * (1 - q), 0, 0.55, 0.8)
        # moss dots (苔点): a few flocks near the crest
        for i in range(int(L / 80)):
            q = r.random() ** 1.6 * 0.4; px = spine(q) + r.normal(0, W * 0.10); py = y0 + q * L
            for k in range(r.integers(3, 7)):
                stroke(cv, px + r.normal(0, 11), py + r.normal(0, 6), r.normal(0, 0.3), 6 + 4 * r.random(), 4 + 2 * r.random(), (0.12,) * 3, 0.32, 0, 0.2)
    g = cv[..., 0]
    g = g - 0.65 * (blur(g, 120) - g.mean())  # level the broad tone: no repeat visible from afar
    g = np.clip((g - np.percentile(g, 0.7)) / (np.percentile(g, 99.5) - np.percentile(g, 0.7)), 0, 1)
    return np.repeat((0.12 + 0.88 * g)[..., None], 3, -1)


def grass(tex):
    im = np.asarray(Image.open(os.path.join(tex, 'grass.webp')).convert('RGB').resize((N, N))) / 255.0
    low = blur(im, 38)
    return im - 0.82 * (low - low.mean((0, 1)))


if __name__ == '__main__':
    tex = sys.argv[1]; which = sys.argv[2:] or ['dirt', 'mud', 'ridge']
    out = os.environ.get('OUT', tex)
    for w in which:
        cv = {'dirt': dirt, 'mud': mud, 'ridge': ridge, 'grass': lambda: grass(tex)}[w]()
        save(cv, os.path.join(out, w + '.webp'), 86 if w != 'ridge' else 84)
