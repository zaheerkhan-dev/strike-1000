"""The big things standing about the mansion grounds: vehicles, boats, sheds and furniture.

Loaded by `build-props.py`. Each one is built straight into the boxes the game
collides with (`obstacle-boxes.json`: x0, x1, y0, y1, z0, z1 with the garden at 0),
so what you see is what stops you.
"""
import json
import math
from pathlib import Path

import bmesh
from mathutils import Matrix, Vector

import details

BOXES = json.loads((Path(__file__).parent / 'obstacle-boxes.json').read_text())

GLASS = (.07, .1, .13)
RUBBER = (.04, .04, .045)
CHROME = (.66, .68, .72)
RUST = (.45, .25, .14)
WOOD = (.8, .6, .42)
DARKWOOD = (.5, .34, .24)
TERRACOTTA = (.78, .42, .28)


def hexc(h):
    return ((h >> 16 & 255) / 255, (h >> 8 & 255) / 255, (h & 255) / 255)


def add(g, kit):
    """`g` is the builder script's globals: Prop, the surface layers and helpers."""
    globals().update({k: v for k, v in g.items() if k[:1] != '_' and k not in globals()})
    details.add(globals())
    for i, (name, fn) in enumerate(BUILD.items()):
        kit['o:' + name] = lambda name=name, fn=fn, i=i: make(name, fn, 40 + i)


#: models rebuilt from scratch, in place of the first pass
REMADE = {}


def make(name, fn, seed):
    p = Prop(seed)
    bevelled = p.box
    p.box = lambda x0, x1, y0, y1, z0, z1, surf, col, bevel=0., **k: bevelled(x0, x1, y0, y1, z0, z1, surf, col, bevel if bevel >= .025 else 0., **k)
    boxes = BOXES[name]
    if name in REMADE:
        p.floor_to = .42
        REMADE[name](p, boxes)
    else:
        fn(p, boxes)
        details.OBSTACLE[name](p, boxes)
    origin = ((min(b[0] for b in boxes) + max(b[1] for b in boxes)) / 2,
              min(b[2] for b in boxes),
              (min(b[4] for b in boxes) + max(b[5] for b in boxes)) / 2)
    o = Vector(origin)
    p.v = [v - o for v in p.v]
    p.origin = [round(c, 3) for c in origin]
    # big faces have few corners, and trim over a corner must not blacken the whole face
    p.floor = getattr(p, 'floor_to', .62)
    return p


# ------------------------------------------------------------------ parts
def solid(p, bm, surf, col):
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces[:])
    p.mesh(bm, surf, col)


def prism(p, pts, a0, a1, surf, col, axis='z'):
    """A 2D outline pushed along an axis: (x, y) along z, (z, y) along x, (x, z) along y."""
    put = {'z': lambda u, v, a: (u, v, a), 'x': lambda u, v, a: (a, v, u), 'y': lambda u, v, a: (u, a, v)}[axis]
    bm = bmesh.new()
    near = [bm.verts.new(put(u, v, a0)) for u, v in pts]
    far = [bm.verts.new(put(u, v, a1)) for u, v in pts]
    n = len(pts)
    for i in range(n):
        bm.faces.new((near[i], near[(i + 1) % n], far[(i + 1) % n], far[i]))
    bm.faces.new(near)
    bm.faces.new(far)
    solid(p, bm, surf, col)


def loft(p, rings, surf, col):
    bm = bmesh.new()
    rows = [[bm.verts.new(v) for v in r] for r in rings]
    n = len(rings[0])
    for a, b in zip(rows, rows[1:]):
        for k in range(n):
            bm.faces.new((a[k], a[(k + 1) % n], b[(k + 1) % n], b[k]))
    bm.faces.new(rows[0])
    bm.faces.new(rows[-1])
    solid(p, bm, surf, col)


def wheel(p, c, R, w=.26, axis='z', hub=CHROME):
    r = rot('X', 90) if axis == 'z' else rot('Z', 90) if axis == 'x' else None
    p.lathe([(R * .6, -w / 2), (R * .9, -w / 2), (R, -w * .3), (R, w * .3), (R * .9, w / 2), (R * .6, w / 2)], 14, PAINT, RUBBER, at=c, rot=r)
    for s in (1, -1):
        p.lathe([(R * .6, s * w * .36), (R * .54, s * w * .5), (R * .22, s * w * .44), (R * .14, s * w * .6), (0, s * w * .62)][::s], 10, PAINT, hub, at=c, rot=r)


def hoop(p, c, R, r, surf, col, axis='y', n=20, segs=5):
    pts = []
    for i in range(n + 1):
        a = i / n * math.tau
        u, v = math.cos(a) * R, math.sin(a) * R
        q = (u, 0, v) if axis == 'y' else (u, v, 0) if axis == 'z' else (0, v, u)
        pts.append(Vector(c) + Vector(q))
    p.tube(pts, r, surf, col, segs)


def lamp(p, c, col=(1, .93, .75), r=.09, axis='x'):
    turn = rot('Z', -90) if axis == 'x' else rot('X', 90)
    p.lathe([(r * 1.25, -.02), (r * 1.25, .03), (r, .045)], 10, PAINT, CHROME, at=c, rot=turn)
    p.lathe([(r, .03), (r * .6, .065), (0, .075)], 10, PAINT + GLOW, col, at=c, rot=turn)


def crate(p, x0, x1, y0, y1, z0, z1, col=WOOD):
    t = .09
    p.box(x0 + .025, x1 - .025, y0 + .025, y1 - .025, z0 + .025, z1 - .025, TIMBER, shade(col, .82))
    for x in (x0, x1 - t):
        for z in (z0, z1 - t):
            p.box(x, x + t, y0, y1, z, z + t, TIMBER + TURN, col, .008)
    for y in (y0, y1 - t):
        for z in (z0, z1 - t):
            p.box(x0 + t, x1 - t, y, y + t, z, z + t, TIMBER, col, .008)
        for x in (x0, x1 - t):
            p.box(x, x + t, y, y + t, z0 + t, z1 - t, TIMBER, col, .008)
    for z in (z0 + .012, z1 - .012):
        p.tube([(x0 + t, y0 + t, z), (x1 - t, y1 - t, z)], .032, TIMBER, col, 4)
    for x in (x0 + .012, x1 - .012):
        p.tube([(x, y0 + t, z1 - t), (x, y1 - t, z0 + t)], .032, TIMBER, col, 4)


def pot(p, c, r, h, col=TERRACOTTA):
    p.lathe([(r * .62, 0), (r * .92, h * .8), (r, h * .82), (r, h), (r * .84, h), (r * .8, h * .86), (0, h * .86)], 10, CONC, col, at=c)


def car_body(p, x0, x1, y0, y1, z0, z1, col, bevel=.12):
    p.box(x0, x1, y0, y1, z0, z1, PAINT, col, bevel)


# ------------------------------------------------------------------- road
def truck(p, B):
    red, gold = hexc(0xc23b2a), (.98, .78, .25)
    x0, x1, z0, z1 = B[0][0], B[2][1], B[0][4], B[0][5]
    y0, top = B[1][2], B[1][3]
    car_body(p, x0, x1, y0 + .14, top, z0 + .03, z1 - .03, red, .07)
    p.box(x0 + .05, x1 - .05, y0, y0 + .15, z0 + .12, z1 - .12, PAINT, DARK)
    for z, s in ((z0 + .03, -1), (z1 - .03, 1)):
        for i in range(15):
            x = x0 + .2 + i * (x1 - x0 - .4) / 14
            p.box(x - .025, x + .025, y0 + .2, top - .08, z - .022, z + .022, PAINT, shade(red, .82), .008)
        p.box(x0 + .1, x1 - .1, y0 + .62, y0 + .9, min(z, z + s * .032), max(z, z + s * .032), PAINT, (.96, .93, .86))
        for x, y, r, c in ((.4, 2.6, .34, gold), (2.2, 2.8, .2, (.95, .95, .9)), (3.7, 2.55, .3, gold)):
            pts = [(x + math.cos(i / 16 * math.tau) * (r if i % 2 == 0 else r * .36), y + math.sin(i / 16 * math.tau) * (r if i % 2 == 0 else r * .36)) for i in range(16)]
            prism(p, pts, z + s * .02, z + s * .045, PAINT + GLOW, c)
    # the mortars on top, where the fireworks come from
    for i in range(6):
        x = .25 + i * .48
        p.lathe([(.13, 0), (.13, .34), (.1, .34), (.1, .08)], 10, PAINT, (.13, .13, .15), at=(x, top, (z0 + z1) / 2 + (.25 if i % 2 else -.25)))
        p.lathe([(.085, 0), (.085, .24), (0, .42)], 8, PAINT, gold if i % 3 == 0 else red, at=(x, top + .08, (z0 + z1) / 2 + (.25 if i % 2 else -.25)))
    # cargo spilt under the front, wheels under the back
    for i, (cx, w) in enumerate(((x0 + .36, .66), (x0 + 1.03, .62))):
        crate(p, cx - w / 2, cx + w / 2, 0, .62, z0 + .1, z0 + 1.2, hexc(0xc9a06a))
        crate(p, cx - w / 2, cx + w / 2, 0, .58, z1 - 1.2, z1 - .1, hexc(0xb58a55))
        crate(p, cx - .3, cx + .3, .62, 1.19, z0 + .5 + i * .3, z0 + 1.4 + i * .3)
    b = B[2]
    p.box(b[0] + .02, b[1] - .02, .5, y0, z0 + .3, z1 - .3, PAINT, DARK, .04)
    for x in (b[0] + .42, b[1] - .42):
        for z in (z0 + .2, z1 - .2):
            wheel(p, (x, .42, z), .42, .34)
    p.box(b[1] - .04, b[1], .25, .95, z0 + .1, z1 - .1, PAINT, RUBBER)
    # the cab, swung round to face down the lane
    a0, a1, _, h, c0, c1 = B[3]
    cab = hexc(0x2f4f86)
    p.box(a0 + .15, a1 - .15, .3, .62, c0, c1 - .2, PAINT, DARK, .03)
    car_body(p, a0, a1, .55, 1.55, c0 + .05, c1 - .06, cab, .12)
    prism(p, [(c0 + .1, 1.5), (c1 - .14, 1.5), (c1 - .34, h - .08), (c0 + .1, h)], a0 + .08, a1 - .08, PAINT, cab, 'x')
    prism(p, [(c1 - .17, 1.68), (c1 - .29, h - .28), (c1 - .25, h - .28), (c1 - .13, 1.68)], a0 + .24, a1 - .24, PAINT, GLASS, 'x')
    for x, s in ((a0 + .06, -1), (a1 - .06, 1)):
        p.box(x - .025, x + .025, 1.68, h - .24, c0 + .7, c1 - .55, PAINT, GLASS)
        p.box(x + s * .08 - .04, x + s * .08 + .04, 1.55, 2.05, c1 - .45, c1 - .35, PAINT, DARK, .01)
    for i in range(6):
        p.box(a0 + .7, a1 - .7, .82 + i * .1, .87 + i * .1, c1 - .08, c1 - .04, PAINT, CHROME)
    for x in (a0 + .35, a1 - .35):
        lamp(p, (x, .95, c1 - .06), r=.13, axis='z')
    p.box(a0 - .02, a1 + .02, .45, .7, c1 - .1, c1, PAINT, CHROME, .05)
    for x in (a0 + .12, a1 - .12):
        for z in (c0 + .55, c1 - .65):
            wheel(p, (x, .46, z), .46, .3, 'x')
    p.box(a0 + .5, a1 - .5, 1.85, h - .35, c0 + .085, c0 + .115, PAINT, GLASS)
    for x in (a0 + .6, a1 - .6):
        p.tube([(x, h - .06, c0 + .5), (x, h - .04, c1 - .9)], .06, PAINT, CHROME, 8)
    p.tube([(x1 - .1, 1.3, z1 - .3), ((a0 + a1) / 2, 1.2, c0 + .1)], .09, PAINT, DARK, 6)


def bus(p, B):
    x0, x1, y0, y1, z0, z1 = B[0]
    blue, trim = hexc(0x2f6fae), (.95, .93, .88)
    face = z1 - .26
    car_body(p, x0, x1, .0, y1 - .03, z0, face, blue, .42)
    # the underside, turned to face the house
    p.box(x0 + .25, x1 - .25, .15, y1 - .2, face - .03, face + .04, PAINT, (.1, .09, .09), .02)
    for y in (.75, 1.65):
        p.box(x0 + .4, x1 - .4, y - .07, y + .07, face, face + .12, PAINT, RUST, .02)
    for x in (x0 + 1.8, x1 - 2.0):
        p.tube([(x, .4, face + .08), (x, y1 - .4, face + .08)], .07, PAINT, DARK, 8)
        for y in (.55, y1 - .55):
            wheel(p, (x, y, z1 - .16), .52, .3)
    p.tube([(x0 + 2, 1.15, face + .1), (x0 + 5, 1.2, face + .14), (x1 - .5, .5, face + .1), (x1, .45, face + .05)], .06, PAINT, RUST, 7)
    p.box(x0 + 3.6, x0 + 5.4, .9, 1.5, face, face + .16, PAINT, (.2, .2, .22), .05)
    # what used to be a side is now the top
    for i in range(8):
        x = x0 + .7 + i * 1.1
        broke = i in (2, 5)
        p.box(x, x + .9, y1 - .05, y1 - .012, z0 + .45, z0 + 1.5, PAINT, (.45, .52, .55) if broke else GLASS, .006)
        p.box(x - .04, x + .94, y1 - .06, y1, z0 + .39, z0 + .45, PAINT, CHROME)
        p.box(x - .04, x + .94, y1 - .06, y1, z0 + 1.5, z0 + 1.56, PAINT, CHROME)
    p.box(x0 + .45, x1 - .45, y1 - .055, y1 - .02, z0 + 1.7, z0 + 1.95, PAINT, trim)
    # nose: windscreen and destination board
    p.box(x0 - .02, x0 + .05, .42, 1.2, z0 + .25, face - .25, PAINT, GLASS)
    p.box(x0 - .02, x0 + .05, 1.3, y1 - .42, z0 + .25, face - .25, PAINT, GLASS)
    p.box(x0 - .035, x0, .25, .38, z0 + .6, face - .6, PAINT + GLOW, (.95, .6, .2))
    for y in (.45, y1 - .5):
        lamp(p, (x0 + .0, y, z0 + .45), r=.11)
    p.box(x1 - .06, x1 + .02, .5, y1 - .5, z0 + .4, face - .4, PAINT, GLASS)
    for y in (.3, y1 - .3):
        p.box(x1 - .02, x1 + .03, y - .08, y + .08, z0 + .5, z0 + .75, PAINT, (.6, .06, .04))


def pickup(p, B):
    green = hexc(0x5f7f4a)
    bed, cab, hood = B
    x0, x1, z0, z1 = bed[0], hood[1], bed[4], bed[5]
    p.box(x0 + .1, x1 - .1, .3, .5, z0 + .35, z1 - .35, PAINT, DARK, .03)
    # open bed
    p.box(x0, bed[1], .48, .7, z0 + .06, z1 - .06, PAINT, shade(green, .8), .03)
    for z in (z0 + .06, z1 - .2):
        car_body(p, x0 + .02, bed[1], .68, bed[3], z, z + .14, green, .04)
    car_body(p, x0, x0 + .12, .68, bed[3] - .04, z0 + .2, z1 - .2, green, .03)
    crate(p, x0 + .2, x0 + 1.05, .7, 1.29, z0 + .3, z0 + 1.1)
    p.lathe([(.3, 0), (.34, .28), (.3, .56)], 14, PAINT, RUST, at=(x0 + 1.5, .7, z1 - .65))
    car_body(p, cab[0], cab[1], .46, 1.24, z0 + .04, z1 - .04, green, .1)
    prism(p, [(cab[0] + .04, 1.2), (cab[1] - .05, 1.2), (cab[1] - .42, cab[3]), (cab[0] + .08, cab[3])], z0 + .1, z1 - .1, PAINT, green)
    prism(p, [(cab[1] - .13, 1.3), (cab[1] - .4, cab[3] - .12), (cab[1] - .36, cab[3] - .12), (cab[1] - .09, 1.3)], z0 + .24, z1 - .24, PAINT, GLASS)
    for z in (z0 + .1, z1 - .1):
        p.box(cab[0] + .25, cab[1] - .55, 1.32, cab[3] - .12, z - .02, z + .02, PAINT, GLASS)
        p.box(cab[0] + .3, cab[0] + .48, 1.08, 1.12, z - .1 if z < (z0 + z1) / 2 else z + .06, z - .06 if z < (z0 + z1) / 2 else z + .1, PAINT, CHROME)
    car_body(p, hood[0], hood[1] - .05, .46, hood[3], z0 + .08, z1 - .08, green, .14)
    p.box(x1 - .09, x1 - .02, .58, .9, z0 + .55, z1 - .55, PAINT, DARK)
    for i in range(5):
        p.box(x1 - .05, x1, .62 + i * .06, .645 + i * .06, z0 + .55, z1 - .55, PAINT, CHROME)
    for z in (z0 + .3, z1 - .3):
        lamp(p, (x1 - .05, .82, z), r=.1)
        p.box(x0 - .02, x0 + .02, .78, .98, z - .08, z + .08, PAINT, (.6, .06, .04))
    p.box(x1 - .12, x1 + .02, .38, .55, z0 + .05, z1 - .05, PAINT, CHROME, .04)
    p.box(x0 - .02, x0 + .1, .38, .52, z0 + .05, z1 - .05, PAINT, DARK, .03)
    for x in (x0 + .75, x1 - .62):
        for z in (z0 + .14, z1 - .14):
            wheel(p, (x, .4, z), .4, .28)
    p.box(hood[0] + .1, hood[0] + .7, hood[3] - .02, hood[3] + .012, z0 + .4, z0 + 1.0, PAINT, RUST)


def mixer(p, B):
    x0, x1, _, h, z0, z1 = B[0]
    orange, white = hexc(0xd77a2c), (.92, .9, .84)
    mid = (z0 + z1) / 2
    # the cab, lying on its side at the west end
    car_body(p, x0, x0 + 2.0, 0, h - .5, z0 + .15, z1 - .15, orange, .22)
    p.box(x0 - .02, x0 + .04, .35, h - .85, z0 + .45, mid - .1, PAINT, GLASS)
    p.box(x0 - .02, x0 + .04, .35, h - .85, mid + .1, z1 - .45, PAINT, GLASS)
    p.box(x0 + .4, x0 + 1.5, h - .52, h - .47, z0 + .5, z1 - .9, PAINT, GLASS)
    for z in (z0 + .5, z1 - .5):
        wheel(p, (x0 + 1.55, h - .28, z), .42, .3, 'y')
    p.box(x0 + 1.9, x1 - .8, .05, .5, mid - .7, mid + .7, PAINT, DARK, .05)
    # the drum, rolled onto the road
    prof = [(.6, 0), (.95, .35), (1.3, .9), (1.4, 1.5), (1.33, 2.1), (1.1, 2.8), (.82, 3.3), (.6, 3.7), (.52, 3.75)]
    segs = 24
    cols = []
    for j in range(len(prof) - 1):
        cols += [white if ((i + j * 3) // 4) % 2 else orange for i in range(segs)]
    cols += [DARK, DARK]
    p.lathe(prof, segs, PAINT, cols, at=(x0 + 2.1, 1.4, mid), rot=rot('Z', -90))
    for d, r in ((.4, 1.0), (2.75, 1.14)):
        hoop(p, (x0 + 2.1 + d, 1.4, mid), r, .06, PAINT, CHROME, 'x', 28)
    p.tube([(x1 - .5, 1.3, mid + .5), (x1 - .2, .8, mid + .9), (x1, .15, mid + 1.1)], .16, PAINT, (.35, .36, .38), 8)
    for i, (dx, dz, s) in enumerate(((-.5, .0, 1.0), (-.2, -.7, .7), (-.9, .9, .6), (-.15, .5, .45))):
        p.rock((x1 + dx, -.05, mid + dz), (s * .9, s * .5, s * .9), (.62, .61, .58), 3 + i, 2, CONC)


def barriers(p, B):
    for x0, x1, _, h, z0, z1 in B:
        mid, w = (z0 + z1) / 2, (z1 - z0) / 2
        n = 2
        for i in range(n):
            a, b = x0 + (x1 - x0) * i / n + .03, x0 + (x1 - x0) * (i + 1) / n - .03
            prism(p, [(mid - w, 0), (mid + w, 0), (mid + w, .16), (mid + w * .42, .36), (mid + w * .34, h), (mid - w * .34, h), (mid - w * .42, .36), (mid - w, .16)],
                  a, b, CONC, (.92, .9, .84), 'x')
            for k in range(4):
                u = a + .06 + k * (b - a - .12) / 4
                p.box(u, u + (b - a) / 9, h - .2, h - .06, mid - w * .38, mid + w * .38, PAINT, (.95, .68, .1) if k % 2 == 0 else (.12, .12, .12))


def billboards(p, B):
    looks = (((.1, .5, .55), (.98, .75, .2), (.95, .35, .3)), ((.93, .4, .35), (.97, .93, .84), (.15, .25, .5)))
    for n, (x0, x1, _, h, z0, z1) in enumerate(B):
        sky, sun, band = looks[n % 2]
        mid, cx = (z0 + z1) / 2, (x0 + x1) / 2
        lean = rot('X', -9 if n else 9)
        front = 1
        p.box(x0, x1, .62, h - .04, mid - .06, mid + .06, PAINT, sky, rot=lean)

        def on(dx, dy, dz=.075):
            return Vector((cx, (.62 + h - .04) / 2, mid)) + lean @ Vector((dx, dy, dz * front))

        p.lathe([(.5, 0), (.5, .02), (0, .02)], 24, PAINT, sun, at=on(-.75, .2, .06), rot=lean @ rot('X', 90))
        for k in range(3):
            c = on(.45, .28 - k * .36)
            p.box(c.x - .85 + k * .12, c.x + .85 - k * .2, c.y - .1, c.y + .1, c.z - .012, c.z + .012, PAINT, band if k != 1 else sun, rot=lean)
        for y in (.62, h - .04):
            c = Vector((cx, y, mid + (.07 if y > 1 else -.07) * (-1 if n else 1)))
            p.box(x0 - .03, x1 + .03, c.y - .05, c.y + .05, c.z - .09, c.z + .09, PAINT, CHROME, .01)
        for x in (x0 + .35, x1 - .35):
            p.tube([(x, 0, mid), (x + .06, h - .15, mid)], .07, PAINT, (.22, .23, .25), 8)
        # torn sheets and the broken frame pile up underneath
        for k in range(5):
            u = x0 + .1 + k * (x1 - x0 - .7) / 4
            p.box(u, u + .55, .0, .28 + p.r.random() * .3, mid - .3 + p.r.random() * .2, mid + .1 + p.r.random() * .2, TIMBER, shade(WOOD, .6 + p.r.random() * .4), .02,
                  rot=rot('Y', p.r.uniform(-20, 20)) @ rot('Z', p.r.uniform(-12, 12)))
        p.tube([(x0 + .1, .1, z1), (x1 - .2, .55, mid + .2)], .05, PAINT, CHROME, 6)


def lamp_post(p, B):
    x0, x1, _, h, z0, z1 = B[0]
    mid, steel = (z0 + z1) / 2, hexc(0x3d4043)
    p.box(x0, x0 + .45, 0, .14, mid - .22, mid + .22, CONC, (.8, .76, .7), .02)
    p.tube([(x0 + .2, .12, mid), (x0 + .6, .16, mid), (x1 - 1.4, .15, mid), (x1 - .7, .18, mid + .02), (x1 - .35, .24, mid + .06)], lambda t: .13 - .06 * t, PAINT, steel, 9)
    for x in (x0 + .7, x0 + 3.2):
        hoop(p, (x, .155, mid), .13, .03, PAINT, shade(steel, 1.6), 'x', 12)
    p.lathe([(.06, 0), (.17, .08), (.2, .3), (.12, .36), (0, .38)], 8, PAINT, DARK, at=(x1 - .4, .25, mid + .06), rot=rot('Z', -80))
    p.lathe([(.1, 0), (.14, .14), (.08, .2)], 8, PAINT + GLOW, (1, .82, .5), at=(x1 - .34, .24, mid + .06), rot=rot('Z', -80))
    for _ in range(16):
        x, z = x1 + p.r.uniform(-.5, .3), mid + p.r.uniform(-.4, .4)
        p.add([(x, .012, z), (x + .09, .018, z + .02), (x + .03, .013, z + .08)], [(0, 1, 2)], PAINT, (.8, .9, .92), up=True)


# ------------------------------------------------------------------ alley
def van(p, B):
    x0, x1, _, h, z0, z1 = B[0]
    cream, red = hexc(0xe9e2d2), (.8, .22, .2)
    nose = x1 - 1.45
    p.box(x0 + .1, x1 - .1, .3, .52, z0 + .25, z1 - .25, PAINT, DARK, .03)
    car_body(p, x0, nose, .48, h, z0 + .02, z1 - .1, cream, .14)
    prism(p, [(nose, .46), (x1 - .02, .46), (x1 - .02, 1.12), (x1 - .34, 1.3), (x1 - .68, h - .14), (nose, h - .12)], z0 + .08, z1 - .14, PAINT, cream)
    prism(p, [(x1 - .31, 1.36), (x1 - .62, h - .24), (x1 - .58, h - .24), (x1 - .27, 1.36)], z0 + .2, z1 - .26, PAINT, GLASS)
    for z in (z0 + .08, z1 - .14):
        prism(p, [(nose + .12, 1.34), (x1 - .46, 1.34), (x1 - .76, h - .28), (nose + .12, h - .28)], z - .018, z + .018, PAINT, GLASS)
    p.box(x0 - .012, x1 + .0, .86, 1.0, z0 + .005, z1 - .085, PAINT, red)
    # serving hatch with a striped awning
    f = z1 - .1
    a, b = x0 + .7, nose - .5
    p.box(a, b, 1.15, 1.85, f - .02, f + .012, PAINT, DARK)
    for i in range(3):
        bottle(p, a + .4 + i * .45, 1.2, f + .04, (.75, .5, .12), .3)
    p.box(a - .08, b + .08, 1.09, 1.16, f - .02, z1, TIMBER, WOOD, .012)
    for i in range(10):
        u = a - .1 + i * (b - a + .2) / 10
        p.box(u, u + (b - a + .2) / 10, 1.93, 1.96, f - .02, f + .34, FABRIC, red if i % 2 == 0 else (.97, .95, .9), rot=rot('X', 22))
    donut = (x0 + .38, 1.5, f + .01)
    p.lathe([(.24, 0), (.24, .02), (0, .02)], 20, PAINT, (.95, .55, .6), at=donut, rot=rot('X', 90))
    p.lathe([(.1, .02), (.1, .035), (0, .035)], 14, PAINT, cream, at=donut, rot=rot('X', 90))
    for z in (z0 + .45, z1 - .55):
        lamp(p, (x1 - .03, .8, z), r=.1)
    p.box(x1 - .08, x1 + .02, .4, .6, z0 + .08, z1 - .14, PAINT, CHROME, .04)
    p.box(x0 - .02, x0 + .08, .4, .58, z0 + .08, z1 - .14, PAINT, DARK, .03)
    p.box(x0 - .025, x0 + .0, .7, h - .25, z0 + .35, z1 - .45, PAINT, shade(cream, .86))
    for x in (x0 + .85, x1 - .68):
        for z in (z0 + .15, z1 - .2):
            wheel(p, (x, .4, z), .4, .28)


def bins(p, B):
    green = hexc(0x3d5446)
    for x0, x1, _, h, z0, z1 in B:
        a, b = x0, x0 + .68
        prism(p, [(a + .08, .1), (b - .08, .1), (b, h - .12), (a, h - .12)], z0 + .12, z1 - .12, PAINT, green)
        p.box(a - .02, b + .02, h - .13, h - .04, z0 + .08, z1 - .08, PAINT, shade(green, 1.25), .025)
        p.tube([(a + .06, h - .02, z0 + .2), (a + .06, h - .02, z1 - .2)], .022, PAINT, DARK, 6)
        for k in range(3):
            u = a + .17 + k * .17
            for z in (z0 + .115, z1 - .115):
                p.box(u - .02, u + .02, .25, h - .3, z - .012, z + .012, PAINT, shade(green, .8))
        for z in (z0 + .22, z1 - .22):
            wheel(p, (a + .12, .13, z), .13, .09, 'z', (.3, .3, .32))
        crate(p, b + .06, x1, 0, .68, z0 + .08, z0 + .08 + (x1 - b - .06), WOOD)
        crate(p, b + .1, x1 - .04, .68, h, z0 + .12, z0 + .06 + (x1 - b - .06), shade(WOOD, 1.1))
        p.lathe([(.2, 0), (.26, .16), (.14, .42), (.05, .5), (0, .52)], 10, FABRIC, (.12, .12, .14), at=(x1 - .28, 0, z1 - .24))


def buggy(p, B):
    x0, x1, _, h, z0, z1 = B[0]
    white, seat = hexc(0xdfe7ea), (.75, .68, .52)
    mid = (z0 + z1) / 2
    # on its side: floor upright, wheels towards the house, roof behind
    car_body(p, x0 + .1, x1 - .25, .02, h - .1, mid - .1, mid + .08, white, .06)
    prism(p, [(x1 - .3, .02), (x1, .2), (x1, h - .45), (x1 - .3, h - .1)], mid - .5, mid + .2, PAINT, white)
    for x in (x0 + .5, x1 - .55):
        p.tube([(x, .15, mid + .1), (x, h - .15, mid + .1)], .035, PAINT, DARK, 6)
        for y in (.3, h - .3):
            wheel(p, (x, y, z1 - .15), .28, .2)
    p.box(x0 + .2, x1 - .7, .03, h - .06, z0 + .02, z0 + .11, PAINT, hexc(0x2f7d7a), .03)
    for x in (x0 + .35, x1 - .85):
        for y in (.15, h - .2):
            p.tube([(x, y, z0 + .1), (x, y, mid - .08)], .024, PAINT, CHROME, 6)
    for a in (x0 + .25, x0 + .95):
        p.box(a, a + .6, .08, .55, mid - .55, mid - .1, FABRIC, seat, .06)
        p.box(a, a + .6, .55, 1.0, mid - .26, mid - .1, FABRIC, shade(seat, .9), .05)
    hoop(p, (x1 - .55, .8, mid - .38), .17, .022, PAINT, DARK, 'x', 14)
    lamp(p, (x1 - .0, .55, mid - .2), r=.09)
    for i in range(3):
        p.tube([(x0 - .02, .06, z0 + .2 + i * .25), (x0 + .5 + i * .1, .05, z0 + .1 + i * .3)], .02, PAINT, CHROME, 5)


def generator(p, B):
    x0, x1, _, h, z0, z1 = B[0]
    yellow = hexc(0xd0a02c)
    for z in (z0 + .06, z1 - .06):
        p.tube([(x0 + .05, 0, z), (x0 + .05, h - .06, z), (x1 - .05, h - .06, z), (x1 - .05, 0, z)], .045, PAINT, DARK, 7)
        p.tube([(x0 + .05, .12, z), (x1 - .05, .12, z)], .04, PAINT, DARK, 6)
    car_body(p, x0 + .12, x1 - .5, .16, h - .2, z0 + .14, z1 - .14, yellow, .1)
    car_body(p, x1 - .48, x1 - .14, .16, h - .38, z0 + .2, z1 - .2, (.25, .26, .28), .05)
    for i in range(7):
        y = .32 + i * .1
        p.box(x0 + .3, x0 + 1.2, y, y + .045, z1 - .15, z1 - .12, PAINT, DARK, rot=rot('X', 20))
    p.box(x0 + 1.35, x0 + 1.75, .55, .98, z1 - .15, z1 - .11, PAINT, (.16, .17, .19), .01)
    for i, c in enumerate(((.2, .9, .3), (.95, .7, .1), (.9, .15, .1))):
        p.lathe([(.025, 0), (.022, .02), (0, .022)], 8, PAINT + GLOW if i == 2 else PAINT, c, at=(x0 + 1.43 + i * .12, .88, z1 - .11), rot=rot('X', 90))
    for x in (x0 + 1.47, x0 + 1.63):
        p.lathe([(.07, 0), (.065, .012), (0, .014)], 14, PAINT, (.93, .93, .9), at=(x, .7, z1 - .11), rot=rot('X', 90))
        p.tube([(x, .7, z1 - .09), (x + .035, .74, z1 - .09)], .006, PAINT, DARK, 4)
    p.lathe([(.1, 0), (.1, .08), (.07, .1), (.07, .17)], 10, PAINT, DARK, at=(x0 + .5, h - .2, (z0 + z1) / 2))
    p.tube([(x1 - .7, h - .22, z0 + .4), (x1 - .7, h - .06, z0 + .4), (x1 - .2, h - .02, z0 + .4)], .06, PAINT, RUST, 8)
    p.tube([(x0 + 1.55, .55, z1 - .1), (x0 + 1.7, .2, z1 + .05), (x1 - .3, .03, z1 + .25), (x1 + .5, .03, z1 + .1)], .025, PAINT, (.9, .42, .1), 6)


# ----------------------------------------------------------------- garden
def plinth(p, B):
    x0, x1, _, h, z0, z1 = B[0]
    cx, cz = (x0 + x1) / 2, (z0 + z1) / 2
    p.box(x0, x1, 0, .18, z0, z1, MARBLE, CREAM, .02)
    p.box(x0 + .1, x1 - .1, .18, h - .32, z0 + .1, z1 - .1, MARBLE, CREAM, .02)
    for s in (-1, 1):
        p.box(cx - .38, cx + .38, .36, h - .5, cz + s * .6 - .012, cz + s * .6 + .012, ASHLAR, CREAM, .008)
        p.box(cx + s * .6 - .012, cx + s * .6 + .012, .36, h - .5, cz - .38, cz + .38, ASHLAR, CREAM, .008)
    p.box(x0 + .02, x1 - .02, h - .32, h - .16, z0 + .02, z1 - .02, MARBLE, CREAM, .03)
    # all that is left of the statue
    for s in (-1, 1):
        p.lathe([(.13, 0), (.09, .12), (.11, .2), (.0, .24 + s * .03)], 9, MARBLE, shade(CREAM, .97), at=(cx + s * .18, h - .16, cz))
        p.box(cx + s * .18 - .09, cx + s * .18 + .09, h - .16, h - .08, cz, cz + .3, MARBLE, CREAM, .035)
    p.rock((x1 + .35, -.03, z1 - .2), (.45, .36, .4), CREAM, 9, 3, MARBLE)
    p.lathe([(.11, 0), (.1, .45), (.07, .55)], 9, MARBLE, CREAM, at=(x1 + .15, .1, z0 + .25), rot=rot('Z', -82) @ rot('X', 10))


def trailer(p, B):
    x0, x1, _, h, z0, z1 = B[0]
    body, trim = hexc(0x8a4038), (.92, .88, .78)
    a, b = x0 + .45, x1 - .55
    car_body(p, a, b, .45, 1.45, z0 + .2, z1 - .2, body, .08)
    for x in (a + .02, a + 1.02, a + 2.02, b - .14):
        for z in (z0 + .2, z1 - .32):
            p.box(x, x + .12, 1.42, 2.0, z, z + .12, PAINT, body, .02)
    for y in (1.6, 1.8):
        for z in (z0 + .26, z1 - .26):
            p.tube([(a + .1, y, z), (b - .1, y, z)], .025, PAINT, CHROME, 6)
    p.box(a + .06, a + .14, 1.4, 2.0, z0 + .3, z1 - .3, PAINT, body)
    mid = (z0 + z1) / 2
    arch = [(z0 + .18, 1.95), (z0 + .34, 2.22), (mid - .6, h), (mid + .6, h), (z1 - .34, 2.22), (z1 - .18, 1.95)]
    prism(p, arch, a - .03, b + .03, PAINT, trim, 'x')
    p.box(a, b, .9, 1.06, z0 + .185, z1 - .185, PAINT, trim)
    # ramp down at the back, hay spilling out
    p.box(b, x1 + .1, .45, .53, z0 + .3, z1 - .3, TIMBER, WOOD, .012, rot=rot('Z', -34))
    for _ in range(150):
        x, z = p.r.uniform(b - 1.1, x1), mid + p.r.uniform(-1, 1)
        p.leaf((x, .53 + p.r.random() * .25 if x < b else .05 + p.r.random() * .1, z), (0, 1, 0), .025, (.95, .8, .4), PAINT, 6)
    p.box(b - 1.3, b - .1, .5, 1.2, mid - .6, mid + .6, FABRIC, (.85, .68, .3), .14)
    # one wheel still on, one lying flat
    for x in (a + 1.0, a + 1.75):
        wheel(p, (x, .42, z0 + .14), .42, .26, 'z', shade(trim, .9))
    wheel(p, (a + 1.1, .42, z1 - .14), .42, .26, 'z', shade(trim, .9))
    wheel(p, (a + 2.6, .13, z1 + .1), .42, .24, 'y', shade(trim, .9))
    for z in (z0 + .5, z1 - .5):
        p.tube([(a, .55, z), (x0 + .1, .5, mid)], .05, PAINT, DARK, 7)
    p.tube([(x0 + .1, .5, mid), (x0 + .12, .02, mid)], .045, PAINT, DARK, 7)


def shed(p, B):
    x0, x1, _, h, z0, z1 = B[0]
    paint = (.62, .72, .66)

    def planks(ax, a0, a1, at, top):
        n = int((a1 - a0) / .24)
        for i in range(n):
            u, v = a0 + (a1 - a0) * i / n + .006, a0 + (a1 - a0) * (i + 1) / n - .006
            y = top(i / n) * p.r.uniform(.94, 1.0)
            c = shade(paint, p.r.uniform(.75, 1.05))
            if ax == 'x':
                p.box(u, v, 0, y, at, at + .08, TIMBER + TURN, c, .008)
            else:
                p.box(at, at + .08, 0, y, u, v, TIMBER + TURN, c, .008)

    planks('x', x0, x1, z0, lambda t: h - .05 - t * .2)
    planks('z', z0 + .1, z1, x0, lambda t: h - .1 - t * .55)
    planks('z', z0 + .1, z1 - .6, x1 - .08, lambda t: h - .35 - t * .4)
    planks('x', x0 + .08, x0 + 1.4, z1 - .08, lambda t: 1.75 - t * .5)
    planks('x', x1 - 1.5, x1 - .5, z1 - .08, lambda t: .7 + t * .6)
    for x in (x0 + .04, x0 + 1.45, x1 - 1.55, x1 - .1):
        p.box(x, x + .12, 0, 1.9, z1 - .14, z1 - .02, TIMBER + TURN, DARKWOOD, .012)
    # corrugated roof, one end down
    slope = math.degrees(math.atan2(1.15, x1 - x0))
    n = 30
    for i in range(n):
        u = x0 + (i + .5) * (x1 - x0) / n
        y = h - .06 - 1.15 * (i + .5) / n + (.035 if i % 2 else 0)
        p.box(u - .085, u + .085, y - .02, y + .012, z0 - .06, z1 - .75, PAINT, shade((.55, .57, .6) if i % 7 != 3 else RUST, p.r.uniform(.85, 1.1)), rot=rot('Z', -slope))
    for z in (z0 + .12, z1 - .9):
        p.tube([(x0, h - .14, z), (x1, h - 1.3, z)], .055, TIMBER, DARKWOOD, 5)
    for y in (.75, 1.3):
        p.box(x0 + .5, x0 + 2.8, y, y + .05, z0 + .08, z0 + .46, TIMBER, WOOD, .008)
        for i in range(6):
            r = p.r.uniform(.09, .14)
            pot(p, (x0 + .7 + i * .4, y + .05, z0 + .27), r, r * 1.6)
    for i in range(7):
        r = p.r.uniform(.14, .27)
        x, z = p.r.uniform(x0 + .5, x1 - .7), p.r.uniform(z0 + 1.1, z1 - .5)
        pot(p, (x, 0, z), r, r * 1.7, shade(TERRACOTTA, p.r.uniform(.8, 1.15)))
        if i % 2 == 0:
            bush(p, (x, r * 1.8, z), (r, r * .9, r), 40, [(1, .85, .3), (.95, .4, .55)], .045)
    p.box(x1 - 1.9, x1 - 1.0, 0, .55, z1 - 1.3, z1 - .75, TIMBER, shade(WOOD, .8), .05)
    p.tube([(x1 - .4, .02, z1 + .05), (x1 - .15, 1.45, z1 - .15)], .022, TIMBER, WOOD, 6)
    p.box(x1 - .48, x1 - .3, 0, .28, z1 + .03, z1 + .07, PAINT, CHROME, .01)
    crate(p, x1 - 1.25, x1 - .55, 0, .6, z0 + .15, z0 + .85)


def logs(p, B):
    for x0, x1, _, h, z0, z1 in B:
        split = x0 + (x1 - x0) * .52
        r, L = .22, z1 - z0
        row, y, n = 0, r, int((split - x0) / (2 * r))
        while n > 0 and y + r <= h + .03:
            for i in range(n):
                x = x0 + row * r * .5 + r + i * 2 * r * 1.02
                rr = r * p.r.uniform(.86, 1.04)
                off = p.r.uniform(-.04, .04)
                bark = shade((.5, .36, .26), p.r.uniform(.8, 1.2))
                p.lathe([(rr, .02), (rr, L - .02)], 8, TIMBER + TURN, bark, at=(x, y, z0 + off), rot=rot('X', 90))
                for d, s in ((.015, -1), (L - .015, 1)):
                    p.lathe([(rr * .9, -.004), (rr * .9, .004)], 8, TIMBER, (1, .82, .58), at=(x, y, z0 + d + off), rot=rot('X', 90))
                    hoop(p, (x, y, z0 + d + off + s * .006), rr * .45, .012, PAINT, (.55, .38, .22), 'z', 7, 3)
            row, y, n = row + 1, y + r * 1.76, n - (1 if row % 2 else 0)
        for x in (x0 + .02, split - .02):
            p.tube([(x, 0, z1 - .12), (x, h * .8, z1 - .12)], .05, TIMBER, DARKWOOD, 6)
        # a heap of dressed stones beside it
        w = x1 - split
        for i, (u, v, s, yy) in enumerate(((.24, .5, 1.0, 0), (.62, .5, 1.05, 0), (.86, .45, .7, 0), (.34, .5, .85, .62), (.68, .52, .8, .66), (.5, .5, .65, 1.15))):
            p.rock((split + w * u, yy - .04, z0 + L * v), (w * .46 * s, .78 * s, L * 1.0 * s), shade((.94, .9, .82), p.r.uniform(.8, 1.05)), 11 + i, 2)


def tractor(p, B):
    green, yellow = hexc(0x3c7a3a), (.95, .75, .15)
    t, tr = B
    x0, x1, z0, z1 = t[0], t[1], t[4], t[5]
    mid = (z0 + z1) / 2
    p.box(x0 + .15, x1 - .1, .28, .5, mid - .35, mid + .35, PAINT, DARK, .04)
    car_body(p, x0 + .03, x0 + 1.05, .46, 1.02, mid - .42, mid + .42, green, .14)
    for i in range(5):
        p.box(x0, x0 + .04, .55 + i * .08, .59 + i * .08, mid - .3, mid + .3, PAINT, DARK)
    for s in (-1, 1):
        lamp(p, (x0 + .02, .93, mid + s * .26), r=.07)
        car_body(p, x0 + 1.15, x1 - .05, .9, 1.1, mid + s * .62 - .2, mid + s * .62 + .2, green, .09)
        wheel(p, (x1 - .6, .55, mid + s * .68), .55, .34, 'z', yellow)
        wheel(p, (x0 + .42, .32, mid + s * .56), .32, .2, 'z', yellow)
    car_body(p, x0 + 1.05, x1 - .2, .5, .82, mid - .42, mid + .42, green, .07)
    p.box(x1 - .85, x1 - .4, .82, .96, mid - .25, mid + .25, PAINT, DARK, .06)
    p.box(x1 - .45, x1 - .3, .92, 1.38, mid - .25, mid + .25, PAINT, DARK, .06)
    p.tube([(x0 + 1.05, .85, mid), (x0 + 1.28, 1.2, mid)], .03, PAINT, DARK, 6)
    hoop(p, (x0 + 1.3, 1.23, mid), .19, .024, PAINT, DARK, 'x', 16)
    p.tube([(x0 + .8, 1.0, mid - .3), (x0 + .8, 1.4, mid - .3)], .05, PAINT, RUST, 8)
    a, b = tr[0] + .14, tr[1]
    p.box(a, b, .38, .5, z0 + .12, z1 - .12, PAINT, DARK, .02)
    for z in (z0 + .08, z1 - .16):
        car_body(p, a, b, .48, tr[3], z, z + .08, green, .02)
    for x in (a, b - .08):
        car_body(p, x, x + .08, .48, tr[3], z0 + .16, z1 - .16, green, .02)
    for z in (z0 + .02, z1 - .02):
        wheel(p, (a + (b - a) * .55, .3, z), .3, .18, 'z', yellow)
    for i in range(5):
        bush(p, (a + .35 + i * .34, .84 + (i % 2) * .05, mid + p.r.uniform(-.35, .35)), (.3, .2, .45), 60, None, .06)
    p.tube([(x1 - .1, .42, mid), (a + .05, .42, mid)], .045, PAINT, DARK, 6)


def piers(p, B):
    for x0, x1, _, h, z0, z1 in B:
        p.box(x0, x1, 0, .28, z0, z1, MARBLE, CREAM, .025)
        p.box(x0 + .14, x1 - .14, .28, h - .34, z0 + .14, z1 - .14, ASHLAR, CREAM, .012)
        for x in (x0 + .06, x1 - .34):
            for z in (z0 + .06, (z0 + z1) / 2 - .14, z1 - .34):
                p.box(x, x + .28, .28, h - .34, z, z + .28, MARBLE, CREAM, .02)
        p.box(x0 + .04, x1 - .04, h - .34, h - .18, z0 + .04, z1 - .04, MARBLE, CREAM, .02)
        p.box(x0, x1, h - .18, h, z0, z1, MARBLE, CREAM, .035)
        for _ in range(520):
            u, t = p.r.random(), p.r.random() ** .7
            y = h - .3 - t * t * (h - .5) * abs(math.sin(u * 17))
            side = p.r.randrange(4)
            if side < 2:
                q = (x0 + .1 if side == 0 else x1 - .1, y, z0 + u * (z1 - z0))
                n = (-1 if side == 0 else 1, 0, 0)
            else:
                q = (x0 + u * (x1 - x0), y, z0 + .1 if side == 2 else z1 - .1)
                n = (0, 0, -1 if side == 2 else 1)
            p.leaf(q, n, p.r.uniform(.07, .11), shade(GREENS[p.r.randrange(4)], p.r.uniform(.8, 1.3)))


def icecream(p, B):
    x0, x1, _, h, z0, z1 = B[0]
    pink, cream, mint = hexc(0xf0b8c0), (.97, .94, .86), (.55, .82, .74)
    mid = (x0 + x1) / 2
    p.box(x0 + .25, x1 - .25, .2, .45, z0 + .2, z1 - .2, PAINT, DARK, .03)
    car_body(p, x0 + .05, x1 - .05, .38, 1.15, z0, z1 - .06, pink, .14)
    car_body(p, x0 + .08, x1 - .08, 1.12, 2.12, z0 + .02, z1 - 1.25, cream, .16)
    prism(p, [(z1 - 1.3, 1.1), (z1 - .1, 1.1), (z1 - .5, 2.02), (z1 - 1.3, 2.08)], x0 + .12, x1 - .12, PAINT, cream, 'x')
    prism(p, [(z1 - .19, 1.2), (z1 - .5, 1.9), (z1 - .46, 1.9), (z1 - .15, 1.2)], x0 + .24, x1 - .24, PAINT, GLASS, 'x')
    for x in (x0 + .12, x1 - .12):
        p.box(x - .02, x + .02, 1.25, 1.82, z1 - 1.2, z1 - .7, PAINT, GLASS)
    p.box(x0 + .035, x1 - .035, 1.02, 1.14, z0 - .012, z1 - .05, PAINT, mint)
    # hatch and awning on the side facing the lawn
    p.box(x0 + .05, x0 + .12, 1.25, 1.85, z0 + .5, z0 + 2.5, PAINT, DARK)
    p.box(x0 - .06, x0 + .12, 1.18, 1.26, z0 + .42, z0 + 2.58, PAINT, CHROME, .012)
    for i in range(10):
        u = z0 + .4 + i * .22
        p.box(x0 - .24, x0 + .1, 1.93, 1.96, u, u + .22, FABRIC, (.9, .32, .42) if i % 2 == 0 else cream, rot=rot('Z', 20))
    for k, c in enumerate(((.95, .5, .55), (.98, .9, .6), (.5, .3, .2))):
        zz = z0 + 3.0
        p.lathe([(.13, 0), (.13, .02), (0, .02)], 16, PAINT, c, at=(x0 + .06, 1.75 - k * .2, zz + k * .08), rot=rot('Z', 90))
    # the giant cone
    at = (mid, 2.1, z0 + 1.4)
    p.lathe([(.02, 0), (.24, .26)], 12, TIMBER, (1, .72, .4), at=at)
    p.lathe([(.24, .24), (.3, .3), (.27, .42), (.14, .5), (0, .52)], 12, PAINT, (1, .72, .76), at=at)
    for x in (x0 + .35, x1 - .35):
        lamp(p, (x, .82, z1 - .12), r=.11, axis='z')
    p.box(x0 + .05, x1 - .05, .34, .52, z1 - .14, z1, PAINT, CHROME, .04)
    for x in (x0 + .12, x1 - .12):
        for z in (z0 + .85, z1 - .9):
            wheel(p, (x, .34, z), .42, .28, 'x', cream)


def flatbed(p, B):
    x0, x1, _, h, z0, z1 = B[0]
    blue = hexc(0x3f6f8f)
    cab = z0 + 1.55
    p.box(x0 + .4, x1 - .4, .35, .65, z0 + .2, z1 - .15, PAINT, DARK, .03)
    car_body(p, x0 + .03, x1 - .03, .55, 1.45, z0, cab, blue, .14)
    prism(p, [(z0 + .06, 1.4), (cab - .02, 1.4), (cab - .05, h), (z0 + .42, h - .06)], x0 + .1, x1 - .1, PAINT, blue, 'x')
    prism(p, [(z0 + .1, 1.52), (z0 + .37, h - .2), (z0 + .41, h - .2), (z0 + .14, 1.52)], x0 + .24, x1 - .24, PAINT, (.45, .52, .56), 'x')
    for x in (x0 + .1, x1 - .1):
        p.box(x - .02, x + .02, 1.55, h - .2, z0 + .55, cab - .2, PAINT, GLASS)
    for x in (x0 + .35, x1 - .35):
        lamp(p, (x, .95, z0 + .0), r=.12, axis='z')
    p.box(x0, x1, .45, .68, z0 - .03, z0 + .14, PAINT, CHROME, .05)
    for i in range(5):
        p.box(x0 + .6, x1 - .6, .9 + i * .09, .94 + i * .09, z0 - .012, z0 + .03, PAINT, DARK)
    # the bed and its load
    n = 9
    for i in range(n):
        a = x0 + i * (x1 - x0) / n
        p.box(a + .006, a + (x1 - x0) / n - .006, .8, .92, cab + .08, z1, TIMBER, shade(WOOD, p.r.uniform(.7, 1.0)), .008)
    p.box(x0 + .1, x1 - .1, .92, 1.85, cab + .08, cab + .16, PAINT, DARK)
    crate(p, x0 + .12, x0 + 1.12, .92, 1.9, cab + .25, cab + 1.25)
    crate(p, x1 - 1.0, x1 - .12, .92, 1.75, cab + .2, cab + 1.1)
    crate(p, x0 + .5, x1 - .5, .92, 1.7, z1 - 1.3, z1 - .15)
    crate(p, x0 + .7, x1 - .75, 1.7, 2.3, z1 - 1.15, z1 - .35, shade(WOOD, 1.1))
    for x, z in ((x0 + .42, cab + 1.65), (x1 - .42, cab + 1.45)):
        p.lathe([(.28, 0), (.33, .3), (.33, .6), (.28, .9), (0, .9)], 14, TIMBER + TURN, DARKWOOD, at=(x, .92, z))
        for y in (.18, .72):
            hoop(p, (x, .92 + y, z), .318, .018, PAINT, DARK)
    for x in (x0 + .13, x1 - .13):
        for z in (z0 + .85, z1 - .95, z1 - 1.9) if x < (x0 + x1) / 2 else (z0 + .85, z1 - .95):
            wheel(p, (x, .46, z), .46, .3, 'x', shade(blue, 1.3))
    wheel(p, (x1 + .25, .14, z1 - 2.0), .46, .28, 'y', shade(blue, 1.3))


# ------------------------------------------------------------------ beach
def speedboat(p, B):
    x0, x1, y0, y1, z0, z1 = B[0]
    mid, H = (z0 + z1) / 2, y1 - y0
    white, red = hexc(0xe8e6e0), (.82, .16, .12)
    st = [(x0 + .28, 1.0, .3, 1.12), (x0 + 1.4, 1.19, .08, 1.18), (x0 + 3.4, 1.19, .02, 1.2), (x0 + 5.0, .86, .14, 1.26), (x0 + 6.0, .45, .42, 1.33), (x1, .03, .95, 1.4)]
    rings = []
    for x, w, keel, deck in st:
        chine = keel + (deck - keel) * .42
        rings.append([(x, y0 + deck, mid + w), (x, y0 + chine, mid + w * .93), (x, y0 + keel, mid), (x, y0 + chine, mid - w * .93), (x, y0 + deck, mid - w)])
    loft(p, rings, PAINT, white)
    for k in (0, 4):
        p.tube([Vector(r[k]) + Vector((0, -.09, .012 if k == 0 else -.012)) for r in rings], .045, PAINT, red, 6)
        p.tube([Vector(r[k]) + Vector((0, .02, 0)) for r in rings], .03, PAINT, CHROME, 6)
    for k in (1, 3):
        p.tube([Vector(r[k]) for r in rings], .025, PAINT, hexc(0x2f6fae), 5)
    # cockpit
    p.box(x0 + .7, x0 + 3.3, y0 + 1.17, y0 + 1.25, mid - .85, mid + .85, DECK, (.95, .72, .5), .012)
    for x in (x0 + 1.0, x0 + 2.2):
        for s in (-1, 1):
            p.box(x, x + .55, y0 + 1.25, y0 + 1.5, mid + s * .42 - .3, mid + s * .42 + .3, FABRIC, (.93, .9, .82), .08)
            p.box(x - .1, x + .08, y0 + 1.3, y0 + 1.8, mid + s * .42 - .3, mid + s * .42 + .3, FABRIC, red, .07)
    wind = x0 + 3.55
    prism(p, [(wind + .3, y0 + 1.2), (wind - .1, y0 + 1.72), (wind - .04, y0 + 1.72), (wind + .38, y0 + 1.2)], mid - .8, mid + .8, PAINT, (.3, .45, .52))
    p.tube([(wind - .09, y0 + 1.74, mid - .82), (wind - .09, y0 + 1.74, mid + .82)], .028, PAINT, CHROME, 6)
    hoop(p, (wind - .28, y0 + 1.52, mid - .42), .17, .024, PAINT, DARK, 'x', 14)
    # outboard, tipped up out of the sand
    p.box(x0 - .02, x0 + .34, y0 + 1.25, y0 + H, mid - .24, mid + .24, PAINT, (.12, .13, .15), .1)
    p.box(x0 + .08, x0 + .26, y0 + .45, y0 + 1.3, mid - .08, mid + .08, PAINT, CHROME, .03)
    p.box(x0 - .03, x0 + .08, y0 + .45, y0 + .62, mid - .07, mid + .07, PAINT, RUST, .025)
    for i, (dy, dz) in enumerate(((0, 1), (-.87, -.5), (.87, -.5))):
        p.tube([(x0 + .06, y0 + .52, mid), (x0 + .02, y0 + .52 + dy * .24, mid + dz * .24)], .04, PAINT, CHROME, 5)
    for x, w in ((x0 + 1.1, 1.0), (x0 + 3.6, .9)):
        p.box(x - .09, x + .09, y0, y0 + .2, mid - w, mid + w, TIMBER, DARKWOOD, .03)


def rowing(p, B):
    for n, (x0, x1, y0, y1, z0, z1) in enumerate(B):
        mid, L, h = (z0 + z1) / 2, x1 - x0, y1 - y0
        col = hexc(0x2f7d8a) if n == 0 else hexc(0xc9772f)
        stern = .7 if n == 0 else -.7

        def ring(t):
            u = t if stern > 0 else 1 - t
            w = (z1 - z0) / 2 * min(1, max(.04, math.sin(math.pi * (u * .78 + .2)) ** .7)) * (1 if u < .97 else .3)
            top = h * (.78 + .22 * math.sin(math.pi * (u * .8 + .1)))
            x = x0 + L * t
            return [(x, y0 + top * math.sin(a) ** .8 if a not in (0, math.pi) else y0, mid + w * math.cos(a)) for a in (i / 10 * math.pi for i in range(11))]

        rings = [ring(i / 14) for i in range(15)]
        loft(p, rings, PAINT, col)
        for k in (2, 3, 7, 8):
            p.tube([r[k] for r in rings], .016, PAINT, shade(col, .65), 4)
        p.tube([Vector(r[5]) + Vector((0, .01, 0)) for r in rings], .05, TIMBER, WOOD, 6)
        for k in (0, 10):
            p.tube([Vector(r[k]) + Vector((0, .1, 0)) for r in rings], .045, TIMBER, (.95, .9, .8), 6)
        p.tube([(x0 + .2, y0 + .06, z1 + .12), (x1 - .5, y0 + .04, z1 + .35)], .032, TIMBER, WOOD, 6)
        p.box(x1 - .55, x1 - .1, y0, y0 + .04, z1 + .26, z1 + .44, TIMBER, WOOD, .012)


def boathouse(p, B):
    x0, x1, y0, y1, z0, z1 = B[0]
    wall, roof = (.32, .62, .64), (.98, .9, .85)
    deck, eave = y0 + .7, y0 + 2.12
    for x in (x0 + .18, (x0 + x1) / 2, x1 - .18):
        for z in (z0 + .18, z1 - .18):
            p.tube([(x, y0 - .1, z), (x, deck, z)], .11, TIMBER + TURN, DARKWOOD, 9)
    for z in (z0 + .18, z1 - .18):
        p.tube([(x0 + .18, y0 + .05, z), ((x0 + x1) / 2, deck - .1, z)], .045, TIMBER, DARKWOOD, 6)
        p.tube([((x0 + x1) / 2, deck - .1, z), (x1 - .18, y0 + .05, z)], .045, TIMBER, DARKWOOD, 6)
    p.box(x0, x1, deck, deck + .14, z0, z1, DECK, (.9, .75, .58), .015)
    n = 16
    for i in range(n):
        a = x0 + .15 + i * (x1 - x0 - .3) / n
        c = shade(wall, p.r.uniform(.82, 1.08))
        for z in (z0 + .15, z1 - .23):
            p.box(a + .008, a + (x1 - x0 - .3) / n - .008, deck + .14, eave, z, z + .08, TIMBER + TURN, c, .006)
    for i in range(11):
        a = z0 + .23 + i * (z1 - z0 - .46) / 11
        c = shade(wall, p.r.uniform(.82, 1.08))
        for x in (x0 + .15, x1 - .23):
            p.box(x, x + .08, deck + .14, eave, a + .008, a + (z1 - z0 - .46) / 11 - .008, TIMBER + TURN, c, .006)
    mid = (z0 + z1) / 2
    prism(p, [(z0 + .2, eave), (z1 - .2, eave), (mid, y1 - .08)], x0 + .2, x1 - .2, TIMBER, shade(wall, .9), 'x')
    slope = math.degrees(math.atan2(y1 - eave, (z1 - z0) / 2))
    half = math.hypot(y1 - eave, (z1 - z0) / 2)
    for s in (-1, 1):
        c = Vector((0, (eave + y1) / 2 - .02, mid + s * (z1 - z0) / 4))
        p.box(x0 - .08, x1 + .08, c.y - .04, c.y + .04, c.z - half / 2 - .06, c.z + half / 2 + .03, TILE, roof, .012, rot=rot('X', s * slope))
    p.tube([(x0 - .1, y1 - .02, mid), (x1 + .1, y1 - .02, mid)], .06, TIMBER, DARKWOOD, 8)
    # door, window and lifebuoy on the side facing the house
    p.box(x0 + .55, x0 + 1.35, deck + .14, eave - .1, z0 + .11, z0 + .16, TIMBER + TURN, (.95, .92, .86), .012)
    p.lathe([(.032, 0), (.028, .03), (0, .035)], 8, PAINT, CHROME, at=(x0 + 1.22, deck + .75, z0 + .11), rot=rot('X', -90))
    p.box(x1 - 1.55, x1 - .7, deck + .6, deck + 1.12, z0 + .12, z0 + .16, PAINT + GLOW, (.98, .72, .35))
    for x in (x1 - 1.55, x1 - 1.125, x1 - .7):
        p.box(x - .025, x + .025, deck + .57, deck + 1.15, z0 + .09, z0 + .13, TIMBER, (.95, .92, .86))
    for y in (deck + .57, deck + 1.1):
        p.box(x1 - 1.58, x1 - .67, y, y + .05, z0 + .09, z0 + .13, TIMBER, (.95, .92, .86))
    c = (x0 + 1.85, deck + .8, z0 + .09)
    hoop(p, c, .26, .065, PAINT, (.9, .28, .18), 'z', 24, 8)
    for a in range(4):
        q = a * math.pi / 2 + math.pi / 4
        p.lathe([(.075, -.06), (.075, .06)], 8, PAINT, (.95, .93, .88), at=(c[0] + math.cos(q) * .26, c[1] + math.sin(q) * .26, c[2]), rot=rot('Z', math.degrees(q)))
    for k in range(3):
        p.box(x0 - .02, x0 + .5, y0 + .2 + k * .2, y0 + .25 + k * .2, z0 - .06 - (2 - k) * .2, z0 + .14 - (2 - k) * .2, TIMBER, WOOD, .008)


def driftwood(p, B):
    for x0, x1, y0, y1, z0, z1 in B:
        mid, r = (z0 + z1) / 2, (z1 - z0) / 2
        col = (.82, .76, .66)
        pts = [(x0 + (x1 - x0) * i / 8, y0 + r * .8 + math.sin(i * 1.3) * .03, mid + math.sin(i * .8) * .07) for i in range(9)]
        p.tube(pts, lambda t: r * (1.15 - .45 * t), TIMBER, col, 9)
        for i, s in ((2, 1), (4, -1), (6, 1)):
            a = Vector(pts[i])
            p.tube([a, a + Vector((.25, .2, s * .22)), a + Vector((.55, .26, s * .5))], lambda t: r * .45 * (1 - t) + .012, TIMBER, shade(col, .9), 6)
        for k in range(3):
            a = Vector(pts[0])
            p.tube([a, a + Vector((-.22, .02 + k * .09, (k - 1) * .2))], lambda t: r * .4 * (1 - t) + .01, TIMBER, shade(col, .8), 5)


def smugglers(p, B):
    for x0, x1, y0, y1, z0, z1 in B:
        xm, step = (x0 + x1) / 2, y0 + .72
        crate(p, x0, xm - .01, y0, step, z0, z0 + .72, shade(WOOD, .85))
        crate(p, xm + .01, x1, y0, step, z0 + .1, z0 + .82, shade(WOOD, .75))
        crate(p, x0 + .06, x1 - .06, y0, step - .04, z1 - .56, z1, shade(WOOD, .95))
        crate(p, x0 + .25, x1 - .3, step, y1, z0 + .22, z1 - .25, WOOD)
        p.tube([(x0 + .5, y1 + .01, z0 + .2), (x0 + .52, y1 + .02, z1 - .25), (x0 + .55, step, z1 - .2)], .022, FABRIC, (.8, .68, .45), 5)
        for k in range(3):
            hoop(p, (x1 - .25, step + .02 + k * .028, z1 - .45), .17 - k * .018, .018, FABRIC, (.8, .68, .45))
        p.box(x0 + .45, x1 - .5, y0 + .9, y0 + 1.1, z0 + .2, z0 + .235, PAINT, (.15, .1, .08))


# ------------------------------------------------------------------ house
def potted(p, B):
    for x0, x1, y0, h, z0, z1 in B:
        cx, cz = (x0 + x1) / 2, (z0 + z1) / 2
        p.box(x0 + .08, x1 - .08, 0, .14, z0 + .08, z1 - .08, MARBLE, CREAM, .02)
        pot(p, (cx, .14, cz), .44, .86)
        hoop(p, (cx, .78, cz), .415, .03, CONC, shade(TERRACOTTA, 1.2))
        for k in range(11):
            a = k * 2.39996
            d = Vector((math.cos(a), 0, math.sin(a)))
            L = p.r.uniform(.7, 1.05)
            up = 1.1 - k * .07
            pts = [Vector((cx, .98, cz)) + d * (L * t * .75) + Vector((0, up * t - .75 * t * t * t, 0)) for t in (i / 6 for i in range(7))]
            c = shade(GREENS[k % 4], p.r.uniform(.8, 1.2))
            p.tube(pts, .012, LEAF, c, 3)
            side = Vector((-d.z, 0, d.x))
            for i in range(1, 14):
                t = i / 14
                j = min(5, int(t * 6))
                q = pts[j].lerp(pts[j + 1], t * 6 - j)
                for s in (-1, 1):
                    tip = q + side * s * .2 * (1 - t * .5) + d * .1 - Vector((0, .06, 0))
                    p.add([q - d * .025, tip, q + d * .025], [(0, 1, 2)], LEAF, shade(c, p.r.uniform(.85, 1.15)))


def dining(p, B):
    x0, x1, _, h, z0, z1 = B[0]
    cx, cz = (x0 + x1) / 2, (z0 + z1) / 2
    n0 = len(p.v)
    cloth(p, x1 - x0, z1 - z0, h, (.96, .94, .9), 2)
    for i in range(n0, len(p.v)):
        p.v[i] += Vector((cx, 0, cz))
    p.box(x0 + .08, x1 - .08, h + .001, h + .006, cz - .14, cz + .14, FABRIC, (.6, .12, .2))
    for i in range(5):
        x = x0 + .3 + i * (x1 - x0 - .6) / 4
        for z, s in ((z0 + .24, 1), (z1 - .24, -1)):
            p.lathe([(.06, 0), (.11, .012), (.115, .018), (.07, .012)], 12, PAINT, (.96, .95, .93), at=(x, h + .006, z))
            glass(p, x + .15, h + .006, z + s * .08, .95, p.r.random() < .6)
    for x in (cx - .7, cx + .7):
        p.lathe([(.09, 0), (.025, .04), (.018, .24), (.04, .26)], 10, PAINT, GOLD, at=(x, h, cz))
        for dx in (-.14, 0, .14):
            top = h + (.4 if dx == 0 else .34)
            if dx:
                p.tube([(x, h + .2, cz), (x + dx * .8, h + .21, cz), (x + dx, h + .27, cz)], .009, PAINT, GOLD, 5)
            p.lathe([(.012, 0), (.012, .1)], 6, PAINT, (.97, .95, .88), at=(x + dx, top - .1, cz))
            p.lathe([(.007, 0), (.012, .022), (0, .05)], 6, PAINT + GLOW, (1, .7, .25), at=(x + dx, top, cz))
    p.lathe([(.1, 0), (.19, .09), (.2, .1), (.17, .08)], 16, PAINT, GOLD, at=(cx, h, cz))
    for i in range(9):
        a = i * 2.4
        p.lathe([(0, -.045), (.038, -.02), (.042, .015), (0, .045)], 8, PAINT, ((.85, .12, .12), (.95, .62, .1), (.45, .12, .45))[i % 3],
                at=(cx + math.cos(a) * .08 * (i % 3), h + .11 + (i // 5) * .05, cz + math.sin(a) * .08 * (i % 3)))


def armour(p, B):
    steel, dim = (.68, .71, .76), (.42, .45, .5)
    for x0, x1, y0, y1, z0, z1 in B:
        cx, cz = (x0 + x1) / 2, (z0 + z1) / 2
        p.box(x0, x1, y0, y0 + .18, z0, z1, MARBLE, CREAM, .02)
        base = y0 + .18
        for s in (-1, 1):
            x = cx + s * .095
            p.box(x - .07, x + .07, base, base + .07, cz - .09, cz + .14, PAINT, dim, .025)
            p.lathe([(.055, .06), (.07, .28), (.05, .44), (.072, .48), (.052, .53), (.085, .8), (.07, .86)], 10, PAINT, steel, at=(x, base, cz))
            a = Vector((cx + s * .2, base + 1.34, cz))
            elbow = a + Vector((s * .05, -.3, .02))
            hand = elbow + Vector((-s * .02, -.22, .14))
            p.tube([a, elbow, hand], lambda t: .058 - .012 * t, PAINT, steel, 8)
            p.lathe([(0, -.07), (.085, -.035), (.1, .02), (.06, .075), (0, .09)], 10, PAINT, dim, at=a + Vector((s * .015, .02, 0)))
            p.lathe([(0, -.05), (.05, -.02), (.05, .03), (0, .05)], 8, PAINT, dim, at=hand)
        p.lathe([(.16, .84), (.13, .92), (.12, .98), (.175, 1.18), (.19, 1.34), (.13, 1.45), (.065, 1.48)], 12, PAINT, steel, at=(cx, base, cz))
        hoop(p, (cx, base + .93, cz), .135, .03, PAINT, GOLD)
        p.lathe([(.07, 1.47), (.11, 1.52), (.12, 1.62), (.085, 1.71), (0, 1.74)], 12, PAINT, steel, at=(cx, base, cz))
        p.box(cx - .085, cx + .085, base + 1.6, base + 1.63, cz + .09, cz + .125, PAINT, DARK)
        for k in range(5):
            p.lathe([(.02, 0), (.05, .06), (0, .11)], 6, FABRIC, (.8, .1, .12), at=(cx, base + 1.72 - k * .012, cz - .02 - k * .035), rot=rot('X', -k * 18))
        px = x1 - .03 if cx < 0 else x0 + .03
        p.tube([(px, base, cz + .14), (px, y1 - .1, cz + .14)], .017, TIMBER + TURN, DARKWOOD, 7)
        p.lathe([(.022, 0), (.05, .07), (0, .28)], 6, PAINT, steel, at=(px, y1 - .26, cz + .14))
        prism(p, [(px - .15, y1 - .46), (px, y1 - .4), (px, y1 - .24), (px - .14, y1 - .16)], cz + .128, cz + .152, PAINT, steel)


def fourposter(p, B):
    x0, x1, y0, y1, z0, z1 = B[0]
    wood, red, linen = DARKWOOD, (.62, .08, .14), (.96, .94, .89)
    p.box(x0 + .05, x1 - .05, y0 + .12, y0 + .44, z0 + .05, z1 - .05, TIMBER, wood, .025)
    p.box(x0 + .1, x1 - .1, y0 + .44, y1 - .12, z0 + .1, z1 - .1, FABRIC, linen, .08)
    p.box(x0 + .04, x1 - .04, y1 - .2, y1 - .01, z0 + .75, z1 - .03, FABRIC, red, .08)
    p.box(x0 + .05, x1 - .05, y1 - .1, y1 + .005, z0 + .68, z0 + .92, FABRIC, linen, .05)
    for x in (x0 + .55, x1 - .55):
        p.box(x - .42, x + .42, y1 - .13, y1 + .08, z0 + .14, z0 + .6, FABRIC, linen, .09)
    p.box(x0 + .08, x1 - .08, y0 + .3, y1 + .55, z0 + .02, z0 + .12, TIMBER, wood, .04)
    for x in (x0 + .09, x1 - .09):
        for z in (z0 + .09, z1 - .09):
            p.lathe([(.085, 0), (.085, .5), (.055, .58), (.075, .72), (.045, .9), (.04, 2.3), (.07, 2.38), (0, 2.48)], 10, TIMBER + TURN, wood, at=(x, y0, z))
            p.lathe([(.05, .95), (.12, 1.05), (.055, 1.5), (.09, 2.2)], 8, FABRIC, red, at=(x, y0, z))
    top = y0 + 2.3
    for z in (z0 + .09, z1 - .09):
        p.box(x0 + .09, x1 - .09, top - .05, top + .04, z - .04, z + .04, TIMBER, wood, .012)
        p.box(x0 + .12, x1 - .12, top - .24, top - .04, z - .012, z + .012, FABRIC, red)
    for x in (x0 + .09, x1 - .09):
        p.box(x - .04, x + .04, top - .05, top + .04, z0 + .09, z1 - .09, TIMBER, wood, .012)
        p.box(x - .012, x + .012, top - .24, top - .04, z0 + .12, z1 - .12, FABRIC, red)


def billiard(p, B):
    x0, x1, y0, y1, z0, z1 = B[0]
    wood, felt = (.55, .3, .18), (.1, .52, .28)
    for x in (x0 + .18, x1 - .18):
        for z in (z0 + .18, z1 - .18):
            p.lathe([(.09, 0), (.11, .06), (.07, .14), (.12, .4), (.08, .55)], 10, TIMBER + TURN, wood, at=(x, y0, z))
    p.box(x0 + .08, x1 - .08, y0 + .53, y1 - .08, z0 + .08, z1 - .08, TIMBER, wood, .03)
    p.box(x0 + .1, x1 - .1, y1 - .085, y1 - .045, z0 + .1, z1 - .1, FABRIC, felt)
    for z in (z0, z1 - .13):
        p.box(x0, x1, y1 - .09, y1, z, z + .13, TIMBER, wood, .025)
    for x in (x0, x1 - .13):
        p.box(x, x + .13, y1 - .09, y1, z0 + .13, z1 - .13, TIMBER, wood, .025)
    for x in (x0 + .12, (x0 + x1) / 2, x1 - .12):
        for z in (z0 + .12, z1 - .12):
            p.lathe([(.07, 0), (.065, .006), (0, .006)], 12, PAINT, (.02, .02, .02), at=(x, y1, z))
    cols = [(.95, .8, .1), (.1, .2, .7), (.8, .1, .1), (.45, .1, .5), (.95, .45, .1), (.05, .05, .05)]
    balls = [(x0 + 1.45 + i * .055, (z0 + z1) / 2 + (j - i / 2) * .062) for i in range(3) for j in range(i + 1)]
    for (x, z), c in zip(balls + [(x0 + .5, (z0 + z1) / 2 + .05)], cols + [(.96, .94, .86)]):
        p.lathe([(0, -.03), (.022, -.021), (.031, 0), (.022, .021), (0, .03)], 10, PAINT, c, at=(x, y1 - .015, z))
    p.tube([(x0 + .2, y1 + .015, z0 + .2), (x0 + 1.55, y1 + .015, z0 + .42)], lambda t: .017 - .009 * t, TIMBER, WOOD, 6)


def island(p, B):
    x0, x1, _, h, z0, z1 = B[0]
    paint = (.3, .45, .42)
    p.box(x0 + .1, x1 - .1, 0, .1, z0 + .1, z1 - .1, PAINT, DARK)
    p.box(x0 + .05, x1 - .05, .1, h - .08, z0 + .05, z1 - .05, PAINT, paint, .012)
    n = 3
    for i in range(n):
        a = x0 + .09 + i * (x1 - x0 - .18) / n
        b = a + (x1 - x0 - .18) / n - .04
        for z, s in ((z0 + .05, -1), (z1 - .05, 1)):
            for lo, hi in ((.16, .62), (.66, h - .12)):
                p.box(a, b, lo, hi, z - .02, z + .02, PAINT, shade(paint, 1.18), .014)
                p.tube([((a + b) / 2 - .09, hi - .07, z + s * .04), ((a + b) / 2 + .09, hi - .07, z + s * .04)], .012, PAINT, GOLD, 6)
    p.box(x0, x1, h - .08, h, z0, z1, MARBLE, (.97, .95, .91), .02)
    p.box(x0 + .25, x0 + .75, h, h + .03, z0 + .3, z0 + .75, TIMBER, WOOD, .008)
    for i in range(5):
        p.lathe([(0, -.04), (.035, -.018), (.035, .018), (0, .04)], 8, PAINT, (.95, .3, .12) if i % 2 else (.3, .6, .15), at=(x0 + .34 + i * .085, h + .07, z0 + .48 + (i % 2) * .1))
    for i, r in enumerate((.19, .14)):
        x = x1 - .35 - i * .42
        p.lathe([(r * .86, 0), (r, r * .25), (r, r * 1.1), (r * 1.04, r * 1.15), (r * .9, r * 1.1)], 16, PAINT, (.74, .45, .28), at=(x, h, z0 + .55))
        p.tube([(x + r, h + r * .9, z0 + .55), (x + r + .2, h + r * 1.05, z0 + .55)], .018, PAINT, DARK, 6)


def piano(p, B):
    x0, x1, _, h, z0, z1 = B[0]
    black = (.035, .035, .042)
    front = z1 - .26
    out = [(x0, front), (x1, front), (x1, front - .55), (x1 - .28, front - 1.05), (x1 - .68, z0), (x0 + .55, z0), (x0 + .2, z0 + .28), (x0, z0 + .65)]
    prism(p, out, .62, .94, PAINT, black, 'y')
    prism(p, out, .94, .955, PAINT, (.45, .3, .14), 'y')
    for i in range(12):
        u = x0 + .16 + i * .12
        p.tube([(u, .965, front - .12), (u + .1, .965, z0 + .35 + max(0, i - 6) * .14)], .004, PAINT, GOLD, 3)
    p.box(x0, x1, .62, .72, front - .02, z1 - .02, PAINT, black, .02)
    for x in (x0, x1 - .08):
        p.box(x, x + .08, .7, .84, front - .02, z1, PAINT, black, .02)
    n = 24
    w = (x1 - x0 - .18) / n
    for i in range(n):
        u = x0 + .09 + i * w
        p.box(u + .003, u + w - .003, .72, .75, front + .02, z1 - .02, PAINT, (.96, .94, .88))
        if i % 7 not in (2, 6) and i < n - 1:
            p.box(u + w * .7, u + w * 1.3, .75, .775, front + .02, front + .16, PAINT, black)
    for x, z in ((x0 + .14, front - .1), (x1 - .14, front - .1), (x0 + .7, z0 + .2)):
        p.lathe([(.035, .03), (.07, .5), (.085, .62)], 10, PAINT, black, at=(x, 0, z))
        p.lathe([(.035, 0), (.04, .02), (.03, .04)], 8, PAINT, GOLD, at=(x, 0, z))
    # lid propped open, hinged on the long side
    hinge = Vector((x0 + .02, .96, 0))
    turn = rot('Z', 24)
    n0 = len(p.v)
    prism(p, out, .96, .99, PAINT, black, 'y')
    for i in range(n0, len(p.v)):
        q = p.v[i] - hinge
        p.v[i] = hinge + turn @ Vector((q.x * .93, q.y, q.z))
    p.tube([(x1 - .35, .95, front - .5), (x0 + .02 + (x1 - x0 - .5) * .84, .97 + (x1 - x0 - .5) * .37, front - .5)], .012, PAINT, GOLD, 5)
    p.box((x0 + x1) / 2 - .35, (x0 + x1) / 2 + .35, .96, 1.26, front - .14, front - .11, PAINT, black, .01, rot=rot('X', -12))
    p.box((x0 + x1) / 2 - .24, (x0 + x1) / 2 + .24, 1.0, 1.22, front - .105, front - .1, PAINT, (.95, .92, .82), rot=rot('X', -12))


BOOKS = [(.55, .08, .1), (.1, .25, .45), (.12, .35, .2), (.7, .52, .15), (.35, .2, .12), (.88, .84, .72), (.4, .12, .4)]


def bookcases(p, B):
    x0, x1, _, h, z0, z1 = B[0]
    wood = DARKWOOD
    p.box(x1 - .05, x1, 0, h, z0, z1, TIMBER, shade(wood, .7))
    for z in (z0, z0 + (z1 - z0) / 3 - .025, z0 + 2 * (z1 - z0) / 3 - .025, z1 - .05):
        p.box(x0, x1, 0, h, z, z + .05, TIMBER + TURN, wood, .008)
    shelves = [.08, .5, .92, 1.34, 1.76]
    for y in shelves:
        p.box(x0 + .02, x1, y - .04, y, z0, z1, TIMBER, wood)
    p.box(x0 - .03, x1, h - .09, h, z0 - .03, z1 + .03, TIMBER, wood, .02)
    for y in shelves:
        z = z0 + .08
        while z < z1 - .12:
            t = p.r.uniform(.06, .12)
            if all(abs(z + t / 2 - (z0 + k * (z1 - z0) / 3)) > t / 2 + .03 for k in (1, 2)) and p.r.random() > .08:
                tall = p.r.uniform(.24, .36)
                c = BOOKS[p.r.randrange(len(BOOKS))]
                d = p.r.uniform(.06, .14)
                p.box(x0 + d, x1 - .06, y, y + tall, z, z + t - .006, PAINT, c)
                p.box(x0 + d - .002, x0 + d, y + tall * .72, y + tall * .8, z + .006, z + t - .012, PAINT, GOLD)
            z += t


def wardrobe(p, B):
    wood = (.95, .68, .46)
    x0, x1, y0, y1, z0, z1 = B[0]
    p.box(x0 + .03, x1 - .03, y0 + .12, y1 - .1, z0 + .02, z1 - .04, TIMBER + TURN, wood, .012)
    p.box(x0, x1, y1 - .12, y1, z0, z1, TIMBER, shade(wood, 1.15), .03)
    p.box(x0, x1, y0 + .06, y0 + .2, z0, z1, TIMBER, shade(wood, .85), .025)
    for x in (x0 + .09, x1 - .09):
        for z in (z0 + .09, z1 - .09):
            p.lathe([(.04, 0), (.065, .04), (.045, .08)], 8, TIMBER, wood, at=(x, y0, z))
    mid = (x0 + x1) / 2
    for a, b, k in ((x0 + .1, mid - .02, 1), (mid + .02, x1 - .1, -1)):
        p.box(a, b, y0 + .28, y1 - .2, z1 - .05, z1 - .01, TIMBER + TURN, shade(wood, 1.12), .014)
        p.box(a + .1, b - .1, y0 + .45, y1 - .38, z1 - .02, z1 + .004, TIMBER + TURN, shade(wood, .95), .012)
        p.lathe([(.015, 0), (.03, .03), (0, .045)], 8, PAINT, GOLD, at=((b - .07) if k > 0 else (a + .07), y0 + 1.05, z1), rot=rot('X', 90))
    x0, x1, y0, y1, z0, z1 = B[1]
    p.box(x0, x1, y1 - .08, y1, z0, z1, TIMBER, shade(wood, 1.1), .02)
    for a, b in ((x0 + .05, x0 + .55), (x1 - .55, x1 - .05)):
        p.box(a, b, y0, y1 - .08, z0 + .05, z1 - .06, TIMBER + TURN, wood, .012)
        for i in range(3):
            lo = y0 + .08 + i * .27
            p.box(a + .04, b - .04, lo, lo + .24, z1 - .07, z1 - .035, TIMBER, shade(wood, 1.15), .01)
            p.tube([((a + b) / 2 - .07, lo + .12, z1 - .015), ((a + b) / 2 + .07, lo + .12, z1 - .015)], .011, PAINT, GOLD, 5)
    p.box(x0 + .55, x1 - .55, y0 + .25, y1 - .08, z0 + .05, z0 + .09, TIMBER, shade(wood, .8))
    p.lathe([(.11, 0), (.09, .025), (.015, .04), (.015, .34)], 12, PAINT, GOLD, at=(x0 + .25, y1, z0 + .3))
    p.lathe([(.16, 0), (.09, .15), (0, .15)], 12, PAINT + GLOW, (1, .78, .45), at=(x0 + .25, y1 + .3, z0 + .3))
    for i in range(4):
        p.box(x0 + .65 + i * .13, x0 + .92 + i * .13, y1 + .001 + i * .002, y1 + .004 + i * .002, z0 + .35, z0 + .7, PAINT, (.95, .93, .85), rot=rot('Y', p.r.uniform(-25, 25)))
    for i in range(3):
        p.box(x1 - .45, x1 - .15, y1 + i * .05, y1 + .045 + i * .05, z0 + .2, z0 + .6, PAINT, BOOKS[i], .006, rot=rot('Y', i * 9 - 8))


def wine_racks(p, B):
    wood = (.6, .42, .28)
    for x0, x1, y0, y1, z0, z1 in B:
        n = 4
        for i in range(n + 1):
            z = z0 + i * (z1 - z0 - .08) / n
            for x in (x0, x1 - .08):
                p.box(x, x + .08, y0, y1, z, z + .08, TIMBER + TURN, wood, .008)
        shelves = [y0 + .12 + k * .49 for k in range(4)]
        for y in shelves:
            for x in (x0 + .02, x1 - .1):
                p.box(x, x + .08, y, y + .05, z0, z1, TIMBER, wood)
            z = z0 + .17
            while z < z1 - .12:
                if p.r.random() > .12:
                    s = 1 if (x0 + x1) < 0 else -1
                    base = x0 + .14 if s > 0 else x1 - .14
                    col = ((.07, .2, .08), (.22, .09, .03), (.3, .03, .06))[p.r.randrange(3)]
                    p.lathe([(.085, 0), (.085, .32), (.03, .46), (.03, .54)], 5, PAINT, col, at=(base, y + .12, z), rot=rot('Z', -90 * s))
                    p.lathe([(.036, 0), (.036, .06)], 4, PAINT, (.75, .1, .12) if p.r.random() < .5 else GOLD, at=(base + s * .52, y + .12, z), rot=rot('Z', -90 * s))
                z += .3
        p.box(x0, x1, y1 - .08, y1, z0, z1, TIMBER, wood, .015)


def barrels(p, B):
    for x0, x1, y0, y1, z0, z1 in B:
        cx, cz, H = (x0 + x1) / 2, (z0 + z1) / 2, y1 - y0
        R = (x1 - x0) / 2
        prof = [(R * .8, 0), (R * .93, H * .2), (R, H * .5), (R * .93, H * .8), (R * .8, H), (R * .74, H), (R * .72, H - .05), (0, H - .05)]
        p.lathe(prof, 22, TIMBER + TURN, (.95, .68, .44), at=(cx, y0, cz), flute=0)
        for i in range(22):
            a = (i + .5) / 22 * math.tau
            p.tube([(cx + math.cos(a) * r * 1.004, y0 + y, cz + math.sin(a) * r * 1.004) for r, y in prof[:5]], .007, PAINT, (.2, .12, .08), 3)
        for y, r in ((.07, .84), (.27, .955), (H - .27, .955), (H - .07, .84)):
            hoop(p, (cx, y0 + y, cz), R * r + .008, .022, PAINT, (.22, .22, .24), 'y', 28)
        for i in range(-2, 3):
            p.box(cx + i * R * .27 - .004, cx + i * R * .27 + .004, y1 - .052, y1 - .044, cz - R * .62, cz + R * .62, PAINT, (.2, .12, .08))
        d = 1 if cx < 0 else -1
        p.tube([(cx + d * R * .93, y0 + .35, cz), (cx + d * (R + .14), y0 + .35, cz), (cx + d * (R + .14), y0 + .27, cz)], .028, PAINT, GOLD, 8)


# ---------------------------------------------------------------- wreckage
def roof_slab(p, B):
    x0, x1, _, h, z0, z1 = B[0]
    L = x1 - x0
    tilt = math.degrees(math.atan2(h - .42, L))
    mid = Vector(((x0 + x1) / 2, .2 + (h - .42) / 2, (z0 + z1) / 2))
    turn = rot('Z', tilt)

    def slab(dx, dy, dz, sx, sy, sz, surf, col, bevel=.0):
        c = mid + turn @ Vector((dx, dy, dz))
        p.box(c.x - sx / 2, c.x + sx / 2, c.y - sy / 2, c.y + sy / 2, c.z - sz / 2, c.z + sz / 2, surf, col, bevel, rot=turn)

    slab(0, 0, 0, L - .1, .22, z1 - z0 - .06, CONC, (.86, .8, .72), .03)
    for i in range(11):
        u = -L / 2 + .2 + i * (L - .4) / 10
        for k in range(4):
            if p.r.random() < .14:
                continue
            slab(u + p.r.uniform(-.02, .02), .15 + k * .004, -(z1 - z0) / 2 + .2 + k * (z1 - z0 - .4) / 3, (L - .4) / 10 - .02, .06, (z1 - z0 - .3) / 4, TILE, (1, .92, .88), .02)
    for dz in (-.45, .05, .5):
        a = mid + turn @ Vector((L / 2 - .2, -.08, dz))
        p.tube([a, a + Vector((.55, .1 + p.r.random() * .2, p.r.uniform(-.1, .1)))], .055, TIMBER, DARKWOOD, 5)
    for i, (u, s) in enumerate(((.62, .95), (.82, 1.1), (.93, .7), (.45, .65))):
        x = x0 + L * u
        top = .2 + (h - .42) * u - .08
        p.rock((x, -.05, (z0 + z1) / 2 + (.25 if i % 2 else -.2)), (s * .75, max(.25, top), s), (.9, .84, .74), 20 + i, 2, ASHLAR)
    for i in range(12):
        p.rock((p.r.uniform(x0, x1), -.03, p.r.uniform(z0 - .3, z1 + .3)), (.2, .12, .18), (.85, .5, .38), 40 + i, 1, TILE)


def chimney(p, B):
    x0, x1, _, h, z0, z1 = B[0]
    mid, brick = (z0 + z1) / 2, (1, .66, .52)
    for i, (a, b, turn) in enumerate(((x0, x0 + 1.15, 4), (x0 + 1.2, x0 + 2.35, -5), (x0 + 2.42, x1 - .28, 7))):
        w = (z1 - z0) / 2 - .06
        p.box(a, b, 0, h - .1 - i * .06, mid - w, mid + w, ASHLAR, brick, .06, rot=rot('Y', turn))
    p.box(x0 - .04, x0 + .2, 0, h, z0, z1, MARBLE, CREAM, .03)
    for i, z in enumerate((mid - .28, mid + .28)):
        p.lathe([(.2, 0), (.16, .08), (.13, .5), (.16, .54), (.11, .54)], 12, CONC, TERRACOTTA, at=(x1 - .34, h * .55 - i * .25, z), rot=rot('Z', -82 - i * 8))
    for i in range(22):
        s = p.r.uniform(.09, .2)
        p.rock((p.r.uniform(x0 - .3, x1 + .4), -.03, mid + p.r.choice((-1, 1)) * p.r.uniform(.5, .95)), (s * 1.6, s * .8, s), brick, 60 + i, 1, ASHLAR)


def truss(p, B):
    left, span, right = B
    z0, z1, h, low = left[4], left[5], left[3], span[2]
    wood = (.56, .38, .25)
    mid = (z0 + z1) / 2
    for a in (left, right):
        cx = (a[0] + a[1]) / 2
        for z in (z0 + .14, z1 - .14):
            p.box(cx - .17, cx + .17, 0, h - .06, z - .13, z + .13, TIMBER + TURN, wood, .025)
        for y in (.35, 1.0, 1.65):
            p.box(cx - .14, cx + .14, y, y + .13, z0 + .1, z1 - .1, TIMBER, shade(wood, .85), .015)
        p.tube([(cx, .1, z0 + .2), (cx, 1.6, z1 - .2)], .07, TIMBER, wood, 5)
        for i in range(5):
            p.rock((cx + p.r.uniform(-.3, .3), -.03, mid + p.r.uniform(-.5, .5)), (.3, .2, .25), (.85, .5, .38), 80 + i, 1, TILE)
    x0, x1 = left[0] - .12, right[1] + .12
    for z in (z0 + .14, z1 - .14):
        p.box(x0, x1, low, low + .2, z - .1, z + .1, TIMBER, wood, .025)
        p.box(x0, x1, h - .2, h, z - .1, z + .1, TIMBER, wood, .025)
        n = 6
        for i in range(n):
            a, b = span[0] + (span[1] - span[0]) * i / n, span[0] + (span[1] - span[0]) * (i + 1) / n
            p.tube([(a, low + .1 if i % 2 else h - .1, z), (b, h - .1 if i % 2 else low + .1, z)], .065, TIMBER, shade(wood, 1.1), 5)
    # what is left of the tiles, still hanging on
    for i in range(14):
        x = span[0] + i * (span[1] - span[0]) / 13
        for k in range(3):
            if p.r.random() < .35:
                continue
            p.box(x - .11, x + .11, h - .01, h + .035, z0 + .02 + k * .4, z0 + .34 + k * .4, TILE, (1, .9, .85), .012, rot=rot('X', p.r.uniform(-8, 8)) @ rot('Y', p.r.uniform(-9, 9)))
        if i % 2 == 0:
            for k in range(2):
                p.box(x - .06, x + .06, low + .2 + k * .34, low + .5 + k * .34, mid - .02, mid + .02, TIMBER + TURN, shade(wood, p.r.uniform(.8, 1.2)), .006)
    p.box(span[0], span[1], low + .2, h - .2, mid - .015, mid + .015, FABRIC, (.8, .74, .62))


def time_machine(p, B):
    x0, x1, y0, y1, z0, z1 = B[0]
    cx, cz, R = (x0 + x1) / 2, (z0 + z1) / 2, (x1 - x0) / 2
    teal, brass, glow = hexc(0x37c2b4), (.9, .68, .28), (.45, 1, .92)
    p.lathe([(R, 0), (R, .1), (R * .92, .14), (R * .92, .2), (R * .8, .24), (0, .24)], 8, PAINT, (.3, .32, .36), at=(cx, y0, cz), rot=rot('Y', 22.5))
    hoop(p, (cx, y0 + .17, cz), R * .93, .028, PAINT + GLOW, glow, 'y', 32)
    p.lathe([(.5, .24), (.42, .34), (.36, .62), (.46, .68), (.46, .76), (.2, .82), (0, .82)], 16, PAINT, teal, at=(cx, y0, cz))
    for k in range(8):
        a = k * math.tau / 8
        p.lathe([(.05, 0), (.04, .025), (0, .03)], 8, PAINT + GLOW if k % 2 else PAINT, glow if k % 2 else brass,
                at=(cx + math.cos(a) * .42, y0 + .47, cz + math.sin(a) * .42), rot=rot('Z', -90) if k == 0 else rot('Y', -k * 45) @ rot('Z', -90))
    # a ring of brass round a glowing clock that reads both ways
    c = (cx, y0 + .9, cz)
    hoop(p, c, .43, .045, PAINT, brass, 'z', 32, 8)
    hoop(p, c, .33, .018, PAINT, brass, 'z', 28, 6)
    p.lathe([(.29, -.03), (.3, 0), (.29, .03)], 28, PAINT + GLOW, (.75, .95, .9), at=c, rot=rot('X', 90))
    for s in (-1, 1):
        for i in range(12):
            a = i / 12 * math.tau
            p.tube([(cx + math.cos(a) * .22, c[1] + math.sin(a) * .22, cz + s * .037), (cx + math.cos(a) * .27, c[1] + math.sin(a) * .27, cz + s * .037)], .008, PAINT, DARK, 4)
        p.tube([(cx, c[1], cz + s * .045), (cx + .02 * s, c[1] + .21, cz + s * .045)], .012, PAINT, DARK, 4)
        p.tube([(cx, c[1], cz + s * .05), (cx + .15 * s, c[1] - .05, cz + s * .05)], .014, PAINT, DARK, 4)
    for k in range(4):
        a = k * math.pi / 2 + math.pi / 4
        x, z = cx + math.cos(a) * R * .76, cz + math.sin(a) * R * .76
        p.tube([(x, y0 + .22, z), (x, y0 + 1.1, z)], .03, PAINT, brass, 8)
        for i in range(6):
            hoop(p, (x, y0 + .48 + i * .09, z), .065, .016, PAINT, (.75, .42, .2), 'y', 8, 4)
        p.lathe([(0, -.07), (.05, -.05), (.07, 0), (.05, .05), (0, .07)], 10, PAINT + GLOW, glow, at=(x, y0 + 1.18, z))
        p.tube([(x, y0 + .3, z), ((x + cx) / 2, y0 + .5, (z + cz) / 2), (cx + math.cos(a) * .36, y0 + .55, cz + math.sin(a) * .36)], .02, PAINT, DARK, 6)


BUILD = {
    'Fireworks truck, jackknifed': truck,
    'Tour bus on its side': bus,
    'Pickup in the ditch': pickup,
    'Cement mixer, overturned': mixer,
    'Concrete barriers': barriers,
    'Collapsed billboards': billboards,
    'Fallen lamp post': lamp_post,
    'Catering van': van,
    'Bins and crate stacks': bins,
    'Overturned golf buggy': buggy,
    'Broken generator': generator,
    'Statue plinth': plinth,
    'Horse trailer, axle snapped': trailer,
    'Collapsed potting shed': shed,
    'Log stack and stone pile': logs,
    'Lawn tractor and trailer': tractor,
    'Pergola piers': piers,
    'Ice-cream truck, flat tyres': icecream,
    'Crashed flatbed': flatbed,
    'Beached speedboat': speedboat,
    'Upturned rowing boats': rowing,
    'Stilt boathouse': boathouse,
    'Driftwood': driftwood,
    "Smugglers' crates": smugglers,
    'Garden room palms': potted,
    'Dining table laid for fifty': dining,
    'Suits of armour': armour,
    'Four-poster bed': fourposter,
    'Billiard table': billiard,
    'Kitchen island': island,
    'Grand piano': piano,
    'Bookcases': bookcases,
    'Wardrobe and desk': wardrobe,
    'Wine racks': wine_racks,
    'Wine barrels': barrels,
    'Slab of mansion roof': roof_slab,
    'Fallen chimney': chimney,
    'Torn roof truss': truss,
    'time machine': time_machine,
}
