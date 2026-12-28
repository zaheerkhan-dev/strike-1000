"""Paint the outdoor map's surface textures.

Every layer is a tileable square, made from noise and geometry, so nothing here
needs a licence. Writes two sheets that `surfaces.ts` slices into texture
arrays: colour, and detail (normal x, normal y, roughness).

    python scripts/map/bake-surfaces.py public/textures/estate
"""
import sys
from concurrent.futures import ProcessPoolExecutor
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw, ImageFilter
from scipy import ndimage as nd

N = 1024
COLS = 2
rng = np.random.default_rng(817)
yy, xx = np.mgrid[0:N, 0:N].astype(np.float32) / N


# ------------------------------------------------------------------ helpers
def noise(beta=2.0, lo=1, hi=N, seed=None, stretch=(1, 1)):
    """Tileable noise with a power spectrum, scaled to 0..1."""
    r = np.random.default_rng(seed if seed is not None else rng.integers(1 << 30))
    f = np.fft.fft2(r.standard_normal((N, N)))
    fy = np.fft.fftfreq(N)[:, None] * N * stretch[1]
    fx = np.fft.fftfreq(N)[None, :] * N * stretch[0]
    k = np.hypot(fx, fy)
    k[0, 0] = 1
    amp = k ** (-beta / 2) * (k >= lo) * (k <= hi)
    amp[0, 0] = 0
    out = np.real(np.fft.ifft2(f * amp)).astype(np.float32)
    a, b = np.percentile(out, [0.5, 99.5])
    return np.clip((out - a) / (b - a), 0, 1)


def smooth(a, b, x):
    t = np.clip((x - a) / (b - a), 0, 1)
    return t * t * (3 - 2 * t)


def blur(a, s):
    return nd.gaussian_filter(a, s, mode='wrap')


def warp(img, amount, scale=6):
    dx = (noise(2.6, 1, scale) - 0.5) * amount * N
    dy = (noise(2.6, 1, scale) - 0.5) * amount * N
    return nd.map_coordinates(img, [yy * N + dy, xx * N + dx], order=1, mode='grid-wrap')


def voronoi(n, seed, jitter=1.0):
    """Tileable cells: nearest distance, edge distance, cell id."""
    r = np.random.default_rng(seed)
    m = int(np.ceil(np.sqrt(n)))
    g = np.stack(np.meshgrid(np.arange(m), np.arange(m)), -1).reshape(-1, 2) + 0.5
    p = (g + (r.random(g.shape) - 0.5) * jitter) / m
    from scipy.spatial import cKDTree
    t = cKDTree(p % 1, boxsize=1)
    d, i = t.query(np.stack([xx.ravel(), yy.ravel()], -1), k=2)
    return d[:, 0].reshape(N, N) * m, (d[:, 1] - d[:, 0]).reshape(N, N) * m, i[:, 0].reshape(N, N)


def rgb(h):
    return np.array([(h >> 16) & 255, (h >> 8) & 255, h & 255], np.float32) / 255


def ramp(t, *stops):
    """Colour ramp over 0..1 with (position, 0xrrggbb) stops."""
    pos = [s[0] for s in stops]
    cols = np.stack([rgb(s[1]) for s in stops])
    return np.stack([np.interp(t, pos, cols[:, c]) for c in range(3)], -1).astype(np.float32)


def per(ids, seed, lo=0.0, hi=1.0):
    """One random value for each brick or tile."""
    r = np.random.default_rng(seed)
    return (lo + r.random(int(ids.max()) + 1) * (hi - lo)).astype(np.float32)[ids]


def grid(cols, rows, offset=0.0, seed=0, uneven=0.0):
    """Running-bond layout: distance to the joint in tile widths, and brick id."""
    row = np.floor(yy * rows).astype(int)
    shift = (row % 2) * offset
    r = np.random.default_rng(seed)
    x = xx * cols + shift
    if uneven:
        x = x + (r.random(rows) - 0.5)[row] * uneven
    col = np.floor(x).astype(int) % cols
    fx = x - np.floor(x)
    fy = yy * rows - row
    ex = np.minimum(fx, 1 - fx) / cols
    ey = np.minimum(fy, 1 - fy) / rows
    return np.minimum(ex, ey) * N, row * cols + col, fx, fy


def tone(c, v):
    return c * v[..., None]


def finish(color, height, rough, strength):
    """Colour, plus normal from height (in pixels of depth) and roughness."""
    gx = (np.roll(height, -1, 1) - np.roll(height, 1, 1)) * 0.5 * strength
    gy = (np.roll(height, -1, 0) - np.roll(height, 1, 0)) * 0.5 * strength
    inv = 1 / np.sqrt(gx * gx + gy * gy + 1)
    detail = np.stack([-gx * inv * 0.5 + 0.5, -gy * inv * 0.5 + 0.5, np.clip(rough, 0.03, 1)], -1)
    # A touch of shade in the hollows, so depth reads in flat light too.
    hollow = np.clip((height - blur(height, 9)) * strength * 0.055, -0.3, 0.16)
    return np.clip(color * (1 + hollow[..., None]), 0, 1), detail


# ------------------------------------------------------------------- layers
def paving():
    """Honed travertine slabs, one large and several small to the repeat."""
    s = 4
    cell = np.zeros((s, s), int)
    layout = [(0, 0, 2, 2), (2, 0, 2, 1), (2, 1, 1, 1), (3, 1, 1, 1), (0, 2, 1, 2), (1, 2, 2, 2), (3, 2, 1, 2)]
    edge = np.full((N, N), 1e9, np.float32)
    ids = np.zeros((N, N), int)
    for i, (x, y, w, h) in enumerate(layout):
        a, b, c, d = x / s, (x + w) / s, y / s, (y + h) / s
        inside = (xx >= a) & (xx < b) & (yy >= c) & (yy < d)
        e = np.minimum(np.minimum(xx - a, b - xx), np.minimum(yy - c, d - yy)) * N
        edge[inside], ids[inside] = e[inside], i
    chip = noise(1.6, 8, 160) * 3.5
    joint = 1 - smooth(1.6, 4.4, edge - chip + 1.2)
    band = np.zeros((N, N), np.float32)
    for i in range(len(layout)):
        v = noise(2.3, 1, 90, seed=40 + i, stretch=(0.32, 1) if i % 2 else (1, 0.32))
        band[ids == i] = v[ids == i]
    fine = noise(1.1, 24, 400)
    pits = smooth(0.79, 0.9, noise(1.0, 26, 170, stretch=(0.4, 1))) * smooth(0.35, 0.7, noise(2.2, 2, 14))
    c = ramp(band * 0.75 + fine * 0.25, (0, 0xb79f7d), (0.35, 0xcdb896), (0.65, 0xdac9ab), (1, 0xe8dcc6))
    c = tone(c, per(ids, 3, 0.9, 1.06)) * (1 - 0.35 * pits[..., None])
    grime = noise(2.4, 2, 40)
    c = tone(c, 0.94 + grime * 0.1)
    c = c * (1 - joint[..., None]) + rgb(0x8d7b61) * joint[..., None] * (0.8 + fine[..., None] * 0.35)
    height = per(ids, 5, -0.5, 0.5) + fine * 0.35 - pits * 2.4 - joint * 4.5 - (1 - smooth(3, 11, edge)) * 0.9
    rough = 0.5 + band * 0.12 + fine * 0.1 + joint * 0.35 + pits * 0.3
    return finish(c, blur(height, 0.6), rough, 0.6)


def stucco():
    """Troweled lime plaster."""
    broad = warp(noise(2.4, 2, 60), 0.05)
    trowel = noise(1.7, 5, 220, stretch=(0.5, 1))
    grain = noise(0.5, 90, 500)
    c = ramp(broad * 0.7 + trowel * 0.3, (0, 0xd9cbb2), (0.5, 0xe9dfcc), (1, 0xf4ede0))
    c = tone(c, 0.96 + grain * 0.07)
    d, e, _ = voronoi(16, 91)
    crack = (1 - smooth(0.0, 0.012, warp(e, 0.05, 20))) * smooth(0.55, 0.72, noise(2.4, 1, 8))
    c = c * (1 - 0.35 * crack[..., None])
    return finish(c, trowel * 3.2 + grain * 0.7 - crack * 2, 0.86 + grain * 0.1, 0.55)


def ashlar():
    """Coursed limestone blocks with worn edges."""
    edge, ids, fx, fy = grid(3, 6, 0.5, 12, 0.35)
    face = noise(2.0, 3, 200)
    chisel = noise(1.2, 20, 260, stretch=(1, 0.6))
    wear = noise(1.8, 8, 120) * 5
    joint = 1 - smooth(1.5, 5.5, edge - wear + 2)
    c = ramp(face * 0.65 + chisel * 0.35, (0, 0xa58f6e), (0.4, 0xc4ae89), (0.75, 0xd5c4a3), (1, 0xe2d6bd))
    c = tone(c, per(ids, 21, 0.84, 1.08))
    warm = per(ids, 22)
    c = c * (1 + (warm[..., None] - 0.5) * np.array([0.05, 0.0, -0.07], np.float32))
    c = c * (1 - joint[..., None]) + rgb(0x9c8b70) * joint[..., None] * (0.75 + chisel[..., None] * 0.4)
    height = per(ids, 23, -1, 1) + face * 3 + chisel * 1.5 - joint * 6 - (1 - smooth(4, 20, edge)) * 1.8
    return finish(c, blur(height, 0.7), 0.8 + chisel * 0.14, 0.6)


def mosaic():
    """Glazed 2.5 cm pool tiles in mixed blues."""
    n = 40
    edge, ids, _, _ = grid(n, n)
    joint = 1 - smooth(1.3, 2.7, edge)
    pick = per(ids, 31)
    c = ramp(pick, (0, 0x1d7f97), (0.3, 0x2fa3b4), (0.6, 0x58c2c6), (0.85, 0x8fdcd6), (0.93, 0x1a6a8c), (1, 0xd3f0ea))
    glaze = noise(2, 4, 100)
    c = tone(c, 0.9 + glaze * 0.16)
    c = c * (1 - joint[..., None]) + rgb(0xc9d6d0) * joint[..., None] * 0.85
    tilt = (per(ids, 32) - 0.5) * (xx * N % (N / n)) * 0.09 + (per(ids, 33) - 0.5) * (yy * N % (N / n)) * 0.09
    height = tilt - joint * 2.6 - (1 - smooth(2, 6, edge)) * 0.7
    return finish(c, blur(height, 0.5), 0.12 + joint * 0.6 + glaze * 0.06, 0.6)


def strokes(count, length, width, colours, seed, spread=np.pi, fade=0.55):
    """Blades, needles and fibres painted back to front, wrapped at the edges."""
    r = np.random.default_rng(seed)
    q = 2
    im = Image.new('RGB', (N * q, N * q), tuple(int(v * 255) for v in rgb(colours[0]) * 0.4))
    hm = Image.new('L', (N * q, N * q), 0)
    d, h = ImageDraw.Draw(im), ImageDraw.Draw(hm)
    pal = [rgb(v) for v in colours]
    for i in range(count):
        t = i / count
        x, y = r.random(2) * N * q
        a = r.normal(0, 0.5) * spread
        ln = length * q * r.uniform(0.6, 1.3)
        ex, ey = x + np.sin(a) * ln, y - np.cos(a) * ln
        mxp, myp = (x + ex) / 2 + r.normal(0, ln * 0.1), (y + ey) / 2 + r.normal(0, ln * 0.1)
        c = pal[r.integers(len(pal))] * (fade + (1 - fade) * t) * r.uniform(0.85, 1.15)
        col = tuple(int(v) for v in np.clip(c * 255, 0, 255))
        for ox in (-N * q, 0, N * q):
            for oy in (-N * q, 0, N * q):
                if not (-ln < x + ox < N * q + ln and -ln < y + oy < N * q + ln):
                    continue
                pts = [(x + ox, y + oy), (mxp + ox, myp + oy), (ex + ox, ey + oy)]
                w = max(1, int(width * q * r.uniform(0.7, 1.3)))
                d.line(pts, fill=col, width=w)
                h.line(pts, fill=int(60 + 195 * t), width=w)
    small = im.resize((N, N), Image.LANCZOS)
    return np.asarray(small, np.float32) / 255, np.asarray(hm.resize((N, N), Image.LANCZOS), np.float32) / 255


def lawn():
    c, h = strokes(52000, 24, 1.7, [0x3f6a22, 0x55832c, 0x6d9a38, 0x86ab4a, 0x4a7728, 0x9aa95a], 5)
    c = tone(c, 0.86 + noise(2.2, 2, 30) * 0.26)
    return finish(c, blur(h, 0.8) * 5, 0.86 + h * 0.1, 0.55)


def decking():
    """Weathered teak boards with dark gaps."""
    boards = 14
    row = np.floor(yy * boards).astype(int)
    r = np.random.default_rng(61)
    cut = r.random(boards)[row]
    x = (xx + cut) % 1
    ids = row * 2 + (x > 0.5)
    fy = yy * boards - row
    ey = np.minimum(fy, 1 - fy) / boards * N
    ex = np.minimum(x % 0.5, 0.5 - x % 0.5) * N
    grain = np.zeros((N, N), np.float32)
    for i in range(boards * 2):
        if i % 7 == 0:
            base = warp(noise(1.7, 2, 420, seed=600 + i, stretch=(1, 0.06)), 0.012, 10)
        grain[ids == i] = np.roll(base, (i * 97, i * 53), (0, 1))[ids == i]
    gap = 1 - smooth(1.4, 3.4, np.minimum(ey, ex))
    c = ramp(grain, (0, 0x5d432c), (0.35, 0x8a6844), (0.7, 0xa98760), (1, 0xc2a37c))
    c = tone(c, per(ids, 62, 0.8, 1.1))
    nail = np.hypot((x % 0.5) * N - 14, (np.minimum(fy, 1 - fy) - 0.25) * N / boards) < 3.2
    c[nail] = rgb(0x4b453e)
    c = c * (1 - gap[..., None] * 0.93)
    height = grain * 2.2 - gap * 7 + per(ids, 63, -0.6, 0.6)
    return finish(c, blur(height, 0.5), 0.66 + (1 - grain) * 0.2, 0.55)


def rooftile():
    """Clay barrel tiles in overlapping rows."""
    cols, rows = 9, 5
    row = np.floor(yy * rows).astype(int)
    fy = yy * rows - row
    x = xx * cols
    col = np.floor(x).astype(int)
    u = (x - col) * 2 - 1
    ids = row * cols + col
    barrel = np.sqrt(np.clip(1 - (u / 0.86) ** 2, 0, 1))
    lip = smooth(0.0, 0.05, fy) * (0.72 + 0.28 * fy)
    n1, n2 = noise(1.8, 3, 240), noise(2.2, 2, 30)
    c = ramp(n1 * 0.6 + n2 * 0.4, (0, 0x8a4630), (0.4, 0xb0603f), (0.7, 0xc67a52), (1, 0xdb9c74))
    c = tone(c, per(ids, 71, 0.76, 1.12)) * (0.45 + 0.55 * smooth(0, 0.5, barrel))[..., None]
    c = c * (0.5 + 0.5 * smooth(0, 0.09, fy))[..., None]
    lichen = smooth(0.68, 0.82, noise(1.9, 4, 90)) * 0.4
    c = c * (1 - lichen[..., None]) + rgb(0xb9b08a) * lichen[..., None]
    return finish(c, blur(barrel * lip * 24 + n1 * 1.5, 0.8), 0.82 + n1 * 0.12, 0.42)


def rock():
    """Weathered cliff limestone: broken ledges with a few deep cracks."""
    ledge = (yy * 6 + noise(2.6, 1, 8) * 1.1 + noise(1.8, 6, 90) * 0.22) % 1
    shelf = smooth(0, 0.85, ledge) * (1 - smooth(0.9, 1, ledge))
    rough = noise(1.8, 3, 400)
    ridge = 1 - np.abs(noise(2.0, 2, 90) * 2 - 1)
    _, e, ids = voronoi(14, 8)
    crack = (1 - smooth(0.0, 0.035, warp(e, 0.05, 10))) * smooth(0.45, 0.7, noise(2.4, 1, 9))
    tint = noise(2.4, 1, 30, stretch=(0.4, 1))
    c = ramp(tint * 0.45 + rough * 0.4 + ridge * 0.15, (0, 0x7d6e59), (0.35, 0xa39175), (0.7, 0xbcac8f), (1, 0xd8ccb4))
    c = c * (0.8 + 0.22 * smooth(0.0, 0.5, shelf))[..., None] * (1 - 0.55 * crack[..., None])
    height = shelf * 16 + rough * 8 + ridge * 9 - crack * 8
    return finish(c, blur(height, 0.9), 0.88 + rough * 0.1, 0.5)


def asphalt():
    d, e, ids = voronoi(9000, 13)
    stone = per(ids, 14)
    top = smooth(0.05, 0.4, e)
    c = ramp(stone, (0, 0x3c3e42), (0.6, 0x55585d), (0.92, 0x74777a), (1, 0x9a9a96)) * (0.55 + 0.45 * top[..., None])
    c = tone(c, 0.86 + noise(2.4, 1, 30) * 0.25)
    return finish(c, top * 2 + stone, 0.86 + 0.1 * (1 - top), 0.55)


def sand():
    ripple = warp((np.sin(yy * np.pi * 2 * 9 + noise(2.6, 1, 6) * 9) + 1) / 2, 0.02)
    grain = noise(0.2, 120, 512)
    c = ramp(ripple * 0.5 + noise(2.4, 1, 40) * 0.5, (0, 0xc4a873), (0.5, 0xd8c08c), (1, 0xe9d7ab))
    c = tone(c, 0.9 + grain * 0.18)
    return finish(c, ripple * 7 + grain * 0.9, 0.92 + grain * 0.06, 0.5)


def marble():
    n = noise(2.4, 1, 60)
    v1 = np.abs(np.sin(np.pi * (xx * 2 + yy * 3 + noise(2.4, 1, 60) * 2.2)))
    v2 = np.abs(np.sin(np.pi * (xx * 5 - yy * 3 + noise(2.2, 1, 90) * 2.6)))
    fade = noise(2.4, 1, 12)
    vein = (1 - smooth(0, 0.07, v1)) * 0.55 * fade + (1 - smooth(0, 0.05, v2)) * 0.35 * (1 - fade)
    c = ramp(n, (0, 0xd8d2c8), (0.5, 0xe9e4da), (1, 0xf5f2ec))
    c = c * (1 - vein[..., None]) + rgb(0x9b948b) * vein[..., None]
    return finish(c, n * 0.8, 0.2 + vein * 0.1 + noise(1.6, 6, 120) * 0.1, 0.15)


def path():
    """Trodden earth with gravel pressed into it."""
    earth = noise(1.9, 2, 300)
    _, e, ids = voronoi(3200, 15, 1.3)
    show = per(ids, 16) > 0.62
    pebble = smooth(0.12, 0.45, e) * show
    c = ramp(earth, (0, 0x8a7350), (0.5, 0xaf9668), (1, 0xcdb78b))
    p = ramp(per(ids, 17), (0, 0x8f8474), (0.5, 0xb8ab95), (1, 0xd9d0be))
    c = c * (1 - pebble[..., None]) + p * pebble[..., None]
    c = c * (1 - 0.3 * (show * (1 - smooth(0, 0.14, e)))[..., None])
    return finish(c, earth * 4 + pebble * 5, 0.9 - pebble * 0.15, 0.55)


def paint():
    """Neutral coat for metal and lacquer; the model brings the colour."""
    orange = noise(0.9, 60, 400)
    chip = smooth(0.8, 0.86, noise(1.7, 5, 200)) * smooth(0.6, 0.8, noise(2.4, 1, 8))
    c = np.ones((N, N, 3), np.float32) * (0.95 + noise(2.3, 2, 40)[..., None] * 0.05)
    c = c * (1 - 0.6 * chip[..., None])
    return finish(c, orange * 0.35 - chip * 1.2, 0.3 + chip * 0.5 + noise(2, 3, 60) * 0.1, 0.4)


def fabric():
    n = 128
    u, v = xx * n, yy * n
    over = (np.floor(u) + np.floor(v)) % 2
    a = np.sin((u % 1) * np.pi)
    b = np.sin((v % 1) * np.pi)
    h = np.where(over > 0, a, b)
    c = np.ones((N, N, 3), np.float32) * (0.8 + 0.2 * h[..., None]) * (0.94 + noise(2.2, 2, 90)[..., None] * 0.08)
    return finish(c, h * 1.6 + noise(2.2, 2, 30) * 5, 0.94 + h * 0.04, 0.4)


def timber():
    """Neutral wood grain along u, coloured by the model."""
    g = warp(noise(1.7, 2, 420, stretch=(1, 0.05)), 0.014, 8)
    f = noise(0.8, 40, 500, stretch=(1, 0.08))
    c = ramp(g * 0.75 + f * 0.25, (0, 0x6f5c4c), (0.4, 0xb5a08c), (1, 0xf2e6d8))
    return finish(c, g * 1.6 + f * 1.1, 0.5 + (1 - g) * 0.25, 0.5)


def leaves():
    """Dense clipped foliage, for hedges and shrubs."""
    r = np.random.default_rng(77)
    q = 2
    im = Image.new('RGB', (N * q, N * q), (16, 24, 12))
    hm = Image.new('L', (N * q, N * q), 0)
    d, h = ImageDraw.Draw(im), ImageDraw.Draw(hm)
    pal = [rgb(v) for v in (0x2e4a1c, 0x3f6125, 0x557a30, 0x6f9440, 0x47692a)]
    count = 9000
    for i in range(count):
        t = i / count
        x, y = r.random(2) * N * q
        a, ln = r.random() * 2 * np.pi, 30 * r.uniform(0.7, 1.3)
        dx, dy = np.cos(a), np.sin(a)
        c = pal[r.integers(5)] * (0.35 + 0.8 * t) * r.uniform(0.85, 1.2)
        for ox in (-N * q, 0, N * q):
            for oy in (-N * q, 0, N * q):
                X, Y = x + ox, y + oy
                if not (-50 < X < N * q + 50 and -50 < Y < N * q + 50):
                    continue
                side = lambda s: [(X, Y), (X + dx * ln * .5 - dy * ln * .3 * s, Y + dy * ln * .5 + dx * ln * .3 * s), (X + dx * ln, Y + dy * ln)]
                d.polygon(side(1), fill=tuple(int(v) for v in np.clip(c * 285, 0, 255)))
                d.polygon(side(-1), fill=tuple(int(v) for v in np.clip(c * 225, 0, 255)))
                h.polygon(side(1) + side(-1)[::-1], fill=int(30 + 225 * t))
    c = np.asarray(im.resize((N, N), Image.LANCZOS), np.float32) / 255
    hh = np.asarray(hm.resize((N, N), Image.LANCZOS), np.float32) / 255
    return finish(c, blur(hh, 0.7) * 9, 0.62 + (1 - hh) * 0.3, 0.55)


def concrete():
    n = noise(2.0, 2, 400)
    holes = smooth(0.86, 0.9, noise(0.9, 30, 120))
    c = ramp(n, (0, 0x77746c), (0.5, 0x98948a), (1, 0xb5b0a4)) * (1 - 0.4 * holes[..., None])
    return finish(c, n * 4 - holes * 3, 0.88 + n * 0.08, 0.5)


# Order matters: it is the layer number used by surfaces.ts and the prop models.
LAYERS = [paving, stucco, ashlar, mosaic, lawn, decking, rooftile, rock,
          asphalt, sand, marble, path, paint, fabric, timber, leaves, concrete]


def layer(i):
    """One layer as two byte images; seeded by itself so it never shifts the others."""
    global rng
    rng = np.random.default_rng(817 + i)
    return [(np.clip(p, 0, 1) * 255 + 0.5).astype(np.uint8) for p in LAYERS[i]()]


def main(out):
    out.mkdir(parents=True, exist_ok=True)
    rows = -(-len(LAYERS) // COLS)
    # Webp stops at 16383 pixels; two columns of 1024 keep well inside.
    sheets = [np.zeros((rows * N, COLS * N, 3), np.uint8) for _ in range(2)]
    with ProcessPoolExecutor(5) as pool:
        for i, parts in enumerate(pool.map(layer, range(len(LAYERS)))):
            r, c = divmod(i, COLS)
            for sheet, part in zip(sheets, parts):
                sheet[r * N:(r + 1) * N, c * N:(c + 1) * N] = part
    for name, sheet, q in (('surfaces-color', sheets[0], 82), ('surfaces-detail', sheets[1], 84)):
        im = Image.fromarray(sheet)
        im.save(out / f'{name}.webp', quality=q, method=5)
        print(name, (out / f'{name}.webp').stat().st_size // 1024, 'KB')
        # A half-size copy for slower machines. Each picture shrinks by itself, so none bleeds into the next.
        half = Image.new('RGB', (COLS * N // 2, rows * N // 2))
        for y in range(0, rows * N, N):
            for x in range(0, COLS * N, N):
                half.paste(im.crop((x, y, x + N, y + N)).resize((N // 2, N // 2), Image.LANCZOS), (x // 2, y // 2))
        half.save(out / f'{name}-half.webp', quality=q + 4, method=5)


if __name__ == '__main__':
    main(Path(sys.argv[1]))
