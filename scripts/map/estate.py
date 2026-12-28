"""Architecture for the walls the map actually has.

`estate-solids.json` (written by dump-estate.mjs) lists every built box. Windows,
door frames, mouldings, gutters and the rest are worked out from those boxes, so
they line up with the collision walls by construction.
"""
import json
import math
from pathlib import Path

from mathutils import Matrix, Vector

import details
import shapes as S

STONE = (.96, .91, .8)
STONE2 = (.86, .8, .68)
TEAL = (.2, .44, .44)
WOOD = (.92, .9, .84)
IRON = (.1, .1, .11)
GOLD = (.86, .66, .28)

#: inside each building: x0, x1, z0, z1
ROOMS = [(-13, 13, -22, -4), (-27.5, -19, -11.5, 2), (19, 27.5, -11.5, 2), (-17, -11, 6, 13), (11, 17, 6, 13)]


def inside(x, z):
    return any(a + .01 < x < b - .01 and c + .01 < z < d - .01 for a, b, c, d in ROOMS)


class Parts:
    """Hands out meshes by district, so what is behind you is not drawn."""

    def __init__(self, Prop, tag, seed):
        self.Prop, self.tag, self.seed = Prop, tag, seed
        self.open, self.all = {}, {}

    def __call__(self, x, z):
        key = (int((x + 28) // 19), 0 if z < -22 else 1 if z < -4.2 else 2)
        p = self.open.get(key)
        if p is None or sum(len(f) for f in p.f) > 52000:
            p = self.Prop(self.seed + len(self.all))
            p.floor = .5
            self.open[key] = p
            self.all[f'{self.tag}{len(self.all)}'] = p
        return p


class Face:
    """One face of a wall: `u` runs along it, `v` is up, `d` comes out of it."""

    def __init__(self, box, side):
        _, x0, x1, y0, y1, z0, z1 = box
        self.box, self.side = box, side
        self.along_x = (x1 - x0) >= (z1 - z0)
        if self.along_x:
            self.u0, self.u1, self.at = x0, x1, z1 if side > 0 else z0
        else:
            self.u0, self.u1, self.at = z0, z1, x1 if side > 0 else x0
        self.y0, self.y1 = y0, y1
        mid = (self.u0 + self.u1) / 2
        probe = self.pt(mid, y0, .12)
        self.outer = not inside(probe.x, probe.z)
        self.n = self.pt(0, 0, 1) - self.pt(0, 0, 0)

    def pt(self, u, v, d=0.):
        a = self.at + self.side * d
        return Vector((u, v, a)) if self.along_x else Vector((a, v, u))

    def span(self, u0, u1, v0, v1, d0, d1):
        a, b = self.pt(u0, v0, d0), self.pt(u1, v1, d1)
        return (min(a.x, b.x), max(a.x, b.x), min(a.y, b.y), max(a.y, b.y), min(a.z, b.z), max(a.z, b.z))

    def box3(self, p, u0, u1, v0, v1, d0, d1, surf, col, r=.012):
        x0, x1, y0, y1, z0, z1 = self.span(u0, u1, v0, v1, d0, d1)
        least = min(x1 - x0, y1 - y0, z1 - z0)
        p.box(x0, x1, y0, y1, z0, z1, surf, col, min(r, least * .4) if least > .03 else 0)

    def mould(self, p, u0, u1, prof, surf, col, step=1.1):
        """A moulding: the (d, v) profile drawn along the wall."""
        if u1 - u0 < .02:
            return
        n = max(1, int(math.ceil((u1 - u0) / step)))
        k = len(prof)
        vs = [self.pt(u0 + (u1 - u0) * i / n, v, d) for i in range(n + 1) for d, v in prof]
        flip = (self.side > 0) == self.along_x
        fs = []
        for i in range(n):
            for j in range(k - 1):
                a = i * k + j
                q = (a, a + 1, a + k + 1, a + k)
                fs.append(q if flip else q[::-1])
        ends = (tuple(range(k)), tuple(range(n * k + k - 1, n * k - 1, -1)))
        fs += ends if not flip else tuple(e[::-1] for e in ends)
        p.add(vs, fs, surf, col)


def near(a, b, e=.02):
    return abs(a - b) < e


# ------------------------------------------------------------------ pieces
def lantern(p, f, u, v):
    M = PAINT
    f.box3(p, u - .055, u + .055, v - .13, v + .13, 0, .022, M, IRON, r=.012)
    for dv in (-.095, .095):
        S.dome(p, f.pt(u, v + dv, .022), f.n, .012, .008, METAL, GOLD, 5)
    p.tube([f.pt(u, v + .06, .02), f.pt(u, v + .17, .07), f.pt(u, v + .18, .15), f.pt(u, v + .12, .19)], .012, M, IRON, 4)
    p.tube([f.pt(u, v - .08, .02), f.pt(u, v - .02, .1), f.pt(u, v + .08, .09), f.pt(u, v + .06, .06)], .007, M, IRON, 3)
    c = f.pt(u, v - .06, .19)
    p.lathe([(.035, -.12), (.065, -.1), (.02, -.14), (0, -.17)], 6, M, IRON, at=c)
    p.lathe([(.055, -.095), (.082, .065)], 6, GLASSY, (1, .82, .55), at=c)
    p.lathe([(.022, -.08), (.032, -.03), (.018, .02), (0, .05)], 6, PAINT + GLOW, (1, .66, .28), at=c)
    for i in range(6):
        a = i / 6 * math.tau
        e = Vector((math.cos(a), 0, math.sin(a)))
        p.tube([c + e * .056 + Vector((0, -.095, 0)), c + e * .083 + Vector((0, .065, 0))], .006, M, IRON, 3)
    p.lathe([(.1, .065), (.105, .08), (.06, .125), (.025, .15), (.018, .17), (0, .18)], 6, M, IRON, at=c)
    S.ring(p, c + Vector((0, .065, 0)), (0, 1, 0), .085, .008, M, IRON, 6, 3)
    S.dome(p, c + Vector((0, .19, 0)), (0, 1, 0), .013, .018, METAL, GOLD, 5)


def window(p, f, u0, u1, floor, party, shutter_ok):
    v0, v1 = floor + 1.0, floor + 2.3
    mid = (u0 + u1) / 2
    # architrave with a moulded sill and a keystone
    for a, b in ((u0 - .13, u0), (u1, u1 + .13)):
        f.box3(p, a, b, v0, v1, 0, .055, MARBLE, STONE, r=.014)
        f.box3(p, a + .035, b - .035, v0 + .05, v1 - .05, .05, .068, MARBLE, STONE2, r=.006)
        f.box3(p, a - .02, b + .02, v0, v0 + .09, 0, .075, MARBLE, STONE, r=.014)
    f.mould(p, u0 - .2, u1 + .2, [(0, v1), (.06, v1), (.07, v1 + .1), (.1, v1 + .12), (.13, v1 + .17), (.13, v1 + .2), (0, v1 + .23)], MARBLE, STONE)
    S.shell(p, [(-.075, v1 - .02), (.075, v1 - .02), (.11, v1 + .25), (-.11, v1 + .25)], .0, .15, MARBLE, STONE2, r=.014,
            warp=lambda co: f.pt(mid + co.x, co.y, co.z))
    f.mould(p, u0 - .2, u1 + .2, [(0, v0 - .14), (.05, v0 - .13), (.07, v0 - .07), (.13, v0 - .055), (.14, v0 - .005), (.12, v0 + .012), (0, v0 + .02)], MARBLE, STONE)
    for u in (u0 - .06, u1 + .06):  # brackets under the sill
        S.shell(p, [(0, v0 - .13), (.085, v0 - .13), (.07, v0 - .17), (.025, v0 - .2), (0, v0 - .27)], -.035, .035, MARBLE, STONE2, r=.008,
                warp=lambda co, u=u: f.pt(u + co.z, co.y, co.x))
    if f.outer and shutter_ok:
        w = min(.62, (u1 - u0) / 2)
        for a, b in ((u0 - .15 - w, u0 - .15), (u1 + .15, u1 + .15 + w)):
            f.box3(p, a, b, v0 - .02, v1 + .02, .008, .024, PAINT, shade(TEAL, .6), r=.004)
            for x, y in ((a, a + .055), (b - .055, b)):
                f.box3(p, x, y, v0 - .02, v1 + .02, .022, .055, PAINT, TEAL, r=.008)
            for y in (v0 - .02, (v0 + v1) / 2 - .03, v1 - .04):
                f.box3(p, a, b, y, y + .06, .022, .057, PAINT, TEAL, r=.008)
            y = v0 + .06
            while y < v1 - .09:
                if abs(y + .02 - (v0 + v1) / 2) > .065:
                    mid_u = (a + b) / 2
                    p.add([f.pt(a + .05, y, .05), f.pt(b - .05, y, .05), f.pt(b - .05, y + .045, .022), f.pt(a + .05, y + .045, .022)],
                          [(0, 1, 2, 3) if (f.side > 0) == f.along_x else (3, 2, 1, 0)], PAINT, shade(TEAL, 1.15))
                y += .052
            hinge = b if b <= u0 else a
            for y in (v0 + .12, v1 - .14):
                f.box3(p, hinge - .08 if b <= u0 else hinge, hinge if b <= u0 else hinge + .08, y, y + .03, .05, .066, PAINT, IRON, r=.006)
        lantern_free = True
    if not f.outer:
        # curtains tied back, on a brass pole
        S.bar(p, f.pt(u0 - .3, v1 + .3, .12), f.pt(u1 + .3, v1 + .3, .12), .014, METAL, GOLD, 8)
        for u in (u0 - .32, u1 + .32):
            S.dome(p, f.pt(u, v1 + .3, .12), f.pt(1 if u > mid else -1, 0, 0) - f.pt(0, 0, 0), .03, .045, METAL, GOLD, 10)
        cloth = (.55, .07, .1)
        for side, edge in ((1, u0 - .24), (-1, u1 + .24)):
            rows = []
            for v, w in ((v1 + .3, .42), (v1 - .1, .36), (v0 + .42, .15), (v0 + .3, .09), (v0 + .16, .15), (v0 - .34 if party else v0 + .1, .3)):
                rows.append([f.pt(edge + side * w * i / 9, v, .1 + math.sin(i * 1.7) * .028) for i in range(10)])
            S.loft(p, rows, FABRIC, cloth, caps=False, closed=False)
            p.tube([r[-1] for r in rows], .012, FABRIC, GOLD, 5)
            f.box3(p, min(edge, edge + side * .14), max(edge, edge + side * .14), v0 + .28, v0 + .33, .06, .15, FABRIC, GOLD, r=.012)


def reveal(p, f, u0, u1, floor, thick):
    """Painted casement frame and a barred light inside the window's thickness."""
    v0, v1 = floor + 1.0, floor + 2.3
    d0, d1 = -thick / 2 - .03, -thick / 2 + .03
    for a, b in ((u0, u0 + .045), (u1 - .045, u1)):
        f.box3(p, a, b, v0, v1, d0, d1, TIMBER, WOOD, r=.008)
    for a, b in ((v0, v0 + .045), (v1 - .045, v1), (v1 - .3, v1 - .26)):
        f.box3(p, u0, u1, a, b, d0, d1, TIMBER, WOOD, r=.008)
    n = max(2, int((u1 - u0) / .3))
    for i in range(1, n):
        u = u0 + (u1 - u0) * i / n
        f.box3(p, u - .012, u + .012, v1 - .27, v1 - .04, d0 + .015, d1 - .015, TIMBER, WOOD, r=.004)


def doorway(p, f, u0, u1, floor, party):
    v1 = floor + 2.4
    top = f.box[4]
    room = min(top - v1, .5)
    for a, b in ((u0 - .15, u0), (u1, u1 + .15)):
        f.box3(p, a - .025, b + .025, floor, floor + .2, 0, .085, MARBLE, STONE2, r=.016)
        f.box3(p, a, b, floor + .2, v1 - .1, 0, .052, MARBLE, STONE, r=.012)
        for k in (.035, .075, .115):
            S.bar(p, f.pt(a + k, floor + .24, .052), f.pt(a + k, v1 - .14, .052), .009, MARBLE, STONE2, 3)
        f.box3(p, a - .015, b + .015, v1 - .1, v1 - .06, 0, .07, MARBLE, STONE2, r=.01)
        f.box3(p, a - .03, b + .03, v1 - .06, v1, 0, .095, MARBLE, STONE, r=.012)
    f.mould(p, u0 - .2, u1 + .2, [(0, v1), (.06, v1), (.065, v1 + .11), (.085, v1 + .12), (.09, v1 + .16), (.04, v1 + .165), (0, v1 + .17)], MARBLE, STONE)
    if room > .2:
        f.mould(p, u0 - .25, u1 + .25, [(0, v1 + .17), (.05, v1 + .175), (.12, v1 + .23), (.135, v1 + .27), (0, v1 + .3)], MARBLE, STONE)
    mid = (u0 + u1) / 2
    S.shell(p, [(-.08, v1 - .03), (.08, v1 - .03), (.12, v1 + min(.3, room)), (-.12, v1 + min(.3, room))], 0, .15, MARBLE, STONE2, r=.015,
            warp=lambda co: f.pt(mid + co.x, co.y, co.z))
    if f.outer:
        f.box3(p, u0 - .12, u1 + .12, floor, floor + .025, .0, .32, PAVING, (.8, .76, .7), r=.01)


def quoins(p, x, z, sx, sz, y0, y1):
    """Alternating corner stones. (sx, sz) point out of the corner."""
    y, k = y0, 0
    while y < y1 - .1:
        h = min(.285, y1 - y)
        wx, wz = (.56, .34) if k % 2 else (.34, .56)
        ax, bx = sorted((x + sx * .035, x - sx * wx))
        az, bz = sorted((z + sz * .035, z - sz * wz))
        S.rbox(p, ax, bx, y + .008, y + h - .012, az, bz, MARBLE, shade(STONE, .95 + (k % 3) * .03), r=.018, seg=1)
        y += .285
        k += 1


def plinth(p, f):
    u0, u1 = f.u0, f.u1
    f.mould(p, u0, u1, [(0, f.y0 + .5), (.03, f.y0 + .49), (.05, f.y0 + .43), (.06, f.y0 + .4), (.06, f.y0 - .01)], MARBLE, STONE2)
    n = max(1, int(round((u1 - u0) / .72)))
    for i in range(1, n):
        u = u0 + (u1 - u0) * i / n
        S.seam(p, [f.pt(u, f.y0, .062), f.pt(u, f.y0 + .4, .062)], .005, col=(.45, .41, .34))


def cornice(p, f, v, big):
    u0, u1 = f.u0, f.u1
    k = 1.0 if big else .72
    f.mould(p, u0, u1, [(0, v - .02), (.04 * k, v), (.05 * k, v + .07), (.11 * k, v + .11), (.12 * k, v + .16), (.18 * k, v + .2), (.19 * k, v + .27), (.16 * k, v + .29), (0, v + .31)], MARBLE, STONE)
    n = int((u1 - u0) / .3)
    for i in range(n):
        u = u0 + (i + .5) * (u1 - u0) / n
        f.box3(p, u - .055, u + .055, v - .1, v - .01, 0, .055 * k, MARBLE, STONE, r=0)


def skirting(p, f):
    f.mould(p, f.u0, f.u1, [(0, f.y0 + .15), (.012, f.y0 + .14), (.018, f.y0 + .11), (.028, f.y0 + .1), (.028, f.y0)], TIMBER, (.5, .32, .2))


def crown(p, f):
    v = f.y1
    f.mould(p, f.u0, f.u1, [(0, v - .16), (.02, v - .15), (.03, v - .1), (.08, v - .04), (.09, v), (0, v + .005)], MARBLE, (.97, .95, .9))


def painting(p, f, u, v, w, h, seed):
    r = __import__('random').Random(seed)
    for a, b, c, d in ((-w / 2, w / 2, h / 2 - .075, h / 2), (-w / 2, w / 2, -h / 2, -h / 2 + .075), (-w / 2, -w / 2 + .075, -h / 2, h / 2), (w / 2 - .075, w / 2, -h / 2, h / 2)):
        f.box3(p, u + a, u + b, v + c, v + d, 0, .05, METAL, GOLD, r=.018)
    for a in (-1, 1):
        for b in (-1, 1):
            S.dome(p, f.pt(u + a * (w / 2 - .038), v + b * (h / 2 - .038), .05), f.n, .03, .02, METAL, GOLD, 10)
    w2, h2 = w / 2 - .07, h / 2 - .07
    flip = (f.side > 0) != f.along_x

    def poly(pts, d, col):
        ids = tuple(range(len(pts)))
        # u runs one way or the other depending on the face: keep the front towards the room
        q = [f.pt(u + a, v + b, d) for a, b in pts]
        nrm = (q[1] - q[0]).cross(q[2] - q[0])
        p.add(q, [ids if nrm.dot(f.n) > 0 else ids[::-1]], PAINT, col)

    sky = ((.5, .68, .85), (.9, .6, .38), (.28, .3, .5))[seed % 3]
    poly([(-w2, -h2), (w2, -h2), (w2, h2), (-w2, h2)], .012, sky)
    sx, sy = r.uniform(-w2 * .6, w2 * .6), r.uniform(h2 * .2, h2 * .6)
    poly([(sx + math.cos(i / 14 * math.tau) * h2 * .2, sy + math.sin(i / 14 * math.tau) * h2 * .2) for i in range(14)], .014, (1, .86, .5))
    for layer, col in enumerate(((.34, .42, .52), (.2, .36, .24), (.12, .22, .12))):
        base = h2 * (.05 - layer * .34)
        pts = [(-w2, -h2), (w2, -h2)] + [(w2 - 2 * w2 * i / 7, max(-h2 * .95, base + r.uniform(-.22, .22) * h2 * 2 * .5)) for i in range(8)]
        poly(pts, .017 + layer * .003, col)


def rug(p, x, z, w, d, y, field=(.45, .06, .09), edge=(.1, .14, .3)):
    def quad(hw, hd, h, col):
        p.add([(x - hw, y + h, z - hd), (x + hw, y + h, z - hd), (x + hw, y + h, z + hd), (x - hw, y + h, z + hd)], [(0, 1, 2, 3)], FABRIC, col, up=True)

    def diamond(cx, cz, a, b, h, col):
        p.add([(cx - a, y + h, cz), (cx, y + h, cz - b), (cx + a, y + h, cz), (cx, y + h, cz + b)], [(0, 1, 2, 3)], FABRIC, col, up=True)

    cream = (.86, .74, .52)
    quad(w / 2, d / 2, .004, edge)
    quad(w / 2 - .09, d / 2 - .09, .0055, cream)
    quad(w / 2 - .13, d / 2 - .13, .007, field)
    quad(w / 2 - .34, d / 2 - .34, .0085, cream)
    quad(w / 2 - .37, d / 2 - .37, .01, field)
    for i, (k, col) in enumerate(((1.0, edge), (.72, cream), (.5, field), (.22, (.86, .66, .28)))):
        diamond(x, z, w * .24 * k, d * .24 * k, .0115 + i * .0012, col)
    for a in (-1, 1):
        for b in (-1, 1):
            diamond(x + a * (w / 2 - .26), z + b * (d / 2 - .26), .11, .11, .0115, edge)
    for i in range(int((w - .2) / .1)):
        diamond(x - w / 2 + .15 + i * .1, z - d / 2 + .235, .032, .05, .012, cream)
        diamond(x - w / 2 + .15 + i * .1, z + d / 2 - .235, .032, .05, .012, cream)
    n = int(d / .045)
    for i in range(n):
        zz = z - d / 2 + (i + .5) * d / n
        for s in (-1, 1):
            p.add([(x + s * w / 2, y + .004, zz - .008), (x + s * (w / 2 + .09), y + .003, zz), (x + s * w / 2, y + .004, zz + .008)], [(0, 1, 2)], FABRIC, cream, up=True)


def coping(p, f, thick, v):
    """Capping stones over the top of a free-standing wall."""
    d0, d1 = -thick - .06, .06
    n = max(1, int(round((f.u1 - f.u0) / .85)))
    for i in range(n):
        a, b = f.u0 + (f.u1 - f.u0) * i / n, f.u0 + (f.u1 - f.u0) * (i + 1) / n
        f.box3(p, a + .006, b - .006, v - .02, v + .085, d0, d1, MARBLE, shade(STONE, p.r.uniform(.9, 1.05)), r=.028)


def pier(p, f, u, top):
    f.box3(p, u - .27, u + .27, f.y0, f.y0 + .5, 0, .14, MARBLE, STONE2, r=.02)
    f.box3(p, u - .22, u + .22, f.y0 + .5, top - .2, 0, .09, ASHLAR, (.96, .9, .8), r=.02)
    f.box3(p, u - .27, u + .27, top - .2, top - .08, 0, .13, MARBLE, STONE, r=.02)
    S.dome(p, f.pt(u, top + .08, -.05), (0, 1, 0), .17, .2, MARBLE, STONE, 10)
    S.ring(p, f.pt(u, top + .09, -.05), (0, 1, 0), .17, .025, MARBLE, STONE2, 10, 4)


def creeper(p, f, u, top, seed):
    """A patch of ivy climbing a wall from the ground."""
    r = __import__('random').Random(seed)
    base = f.y0
    for k in range(4):
        a = u + r.uniform(-.5, .5)
        path = [f.pt(a, base, .015)]
        h = r.uniform(.5, 1.0) * (top - base)
        for i in range(1, 8):
            a += r.uniform(-.2, .2)
            path.append(f.pt(a, base + h * i / 7, .02))
        S.ivy(p, path, int(66 * h / 2), .15, .082, .008, out=tuple(f.n), flowers=[(.95, .93, .86)] if seed % 4 == 0 else None)


def baluster(p, at, h, col):
    p.lathe([(.045, 0), (.028, h * .12), (.062, h * .34), (.024, h * .74), (.045, h * .9), (.045, h)], 7, MARBLE, col, at=at)


def drainpipe(p, x, z, sx, sz, top, bottom=0.):
    a, b = x + sx * .08, z + sz * .08
    col = (.2, .24, .26)
    p.tube([(x + sx * .14, top, z + sz * .14), (a, top - .22, b), (a, bottom + .22, b), (x + sx * .2, bottom + .06, z + sz * .2)], .042, PAINT, col, 10)
    p.lathe([(.045, 0), (.085, .14), (.09, .17), (.07, .17)], 8, PAINT, col, at=(x + sx * .14, top - .06, z + sz * .14))
    y = bottom + .5
    while y < top - .4:
        S.ring(p, (a, y, b), (0, 1, 0), .05, .012, PAINT, (.12, .14, .15), 12, 5)
        y += .8


def eaves(parts, box):
    """Moulding, gutter and ridge tiles round a flat tiled roof."""
    _, x0, x1, y0, y1, z0, z1 = box
    sides = (('roof', x0, x1, y0, y1, z0, z0 + .01), ('roof', x0, x1, y0, y1, z1 - .01, z1), ('roof', x0, x0 + .01, y0, y1, z0, z1), ('roof', x1 - .01, x1, y0, y1, z0, z1))
    for i, b in enumerate(sides):
        f = Face(b, -1 if i in (0, 2) else 1)
        f.outer = True
        p = parts((b[1] + b[2]) / 2, (b[5] + b[6]) / 2)
        f.mould(p, f.u0, f.u1, [(0, y0 - .04), (.05, y0), (.07, y0 + .08), (.14, y0 + .13), (.14, y0 + .2), (.02, y0 + .24), (.02, y1)], MARBLE, STONE)
        # half-round gutter on brackets
        f.mould(p, f.u0 - .14, f.u1 + .14, [(.15, y0 + .2), (.2, y0 + .2), (.225, y0 + .13), (.2, y0 + .1), (.165, y0 + .1), (.145, y0 + .15)], PAINT, (.22, .27, .29))
        n = int((f.u1 - f.u0) / .9)
        for k in range(n + 1):
            u = f.u0 + .08 + k * (f.u1 - f.u0 - .16) / max(1, n)
            f.box3(p, u - .012, u + .012, y0 + .09, y0 + .12, .06, .22, PAINT, IRON, r=.004)
        u = f.u0
        while u < f.u1 - .1:  # half-round tiles along the edge
            w = min(.26, f.u1 - u)
            prof = [(math.cos(math.pi * j / 4), math.sin(math.pi * j / 4)) for j in range(5)]
            rows = [[f.pt(u + w / 2 + c * w * .46, y1 + s * .06 - k * .005, .05 - k * .26) for c, s in prof] for k in (0, 1)]
            S.loft(p, rows, TILE, shade(WHITE, p.r.uniform(.8, 1.1)), caps=False, closed=False)
            u += .26


def clock_tower(p, box, broken):
    _, x0, x1, y0, y1, z0, z1 = box
    cx, cz = (x0 + x1) / 2, (z0 + z1) / 2
    brass = (.86, .66, .28)
    face_y = y1 - 2.0
    for side, b in ((1, ('t', x0, x1, y0, y1, z1 - .2, z1)), (-1, ('t', x0, x1, y0, y1, z0, z0 + .2)), (-1, ('t', x0, x0 + .2, y0, y1, z0, z1)), (1, ('t', x1 - .2, x1, y0, y1, z0, z1))):
        f = Face(b, side)
        mid = (f.u0 + f.u1) / 2
        for u in (f.u0 + .2, f.u1 - .2):
            f.box3(p, u - .2, u + .2, y0, y1 - .1, 0, .09, MARBLE, STONE, r=.02)
        f.mould(p, f.u0 - .12, f.u1 + .12, [(0, y1 - .55), (.08, y1 - .5), (.11, y1 - .36), (.24, y1 - .22), (.26, y1 - .04), (.2, y1 + .02), (0, y1 + .04)], MARBLE, STONE)
        for i in range(12):
            u = f.u0 + .2 + i * (f.u1 - f.u0 - .4) / 11
            f.box3(p, u - .07, u + .07, y1 - .7, y1 - .56, 0, .09, MARBLE, STONE2, r=0)
        lo = max(y0 + .1, face_y - 1.9)
        f.mould(p, f.u0, f.u1, [(0, lo), (.09, lo + .03), (.11, lo + .16), (.04, lo + .2), (0, lo + .22)], MARBLE, STONE)
        # the clock
        u_axis = f.pt(1, 0) - f.pt(0, 0)

        def at(a, r, d, f=f, mid=mid):
            return f.pt(mid + math.sin(a) * r * (f.side if f.along_x else -f.side), face_y + math.cos(a) * r, d)

        c = f.pt(mid, face_y, .06)
        S.puck(p, c, f.n, 1.12, .1, MARBLE, STONE2, 40)
        S.puck(p, f.pt(mid, face_y, .12), f.n, .95, .03, PAINT, (.95, .92, .8), 40)
        S.ring(p, f.pt(mid, face_y, .14), f.n, 1.0, .07, METAL, brass, 40, 8)
        S.ring(p, f.pt(mid, face_y, .14), f.n, .66, .014, PAINT, IRON, 36, 4)
        for i in range(60):
            a = i / 60 * math.tau
            big = i % 5 == 0
            p.tube([at(a, .72 if big else .84, .145), at(a, .9, .145)], .022 if big else .007, PAINT, IRON, 4)
        p.tube([at(math.pi, .12, .17), at(-.1, .8, .17)], lambda t: .032 - .024 * t, PAINT, IRON, 6)
        p.tube([at(math.pi - .9, .1, .19), at(-.95, .52, .19)], lambda t: .045 - .032 * t, PAINT, IRON, 6)
        S.dome(p, f.pt(mid, face_y, .2), f.n, .08, .06, METAL, brass, 12)
    # a tiled spire with its vane
    over = .28
    base = [(x0 - over, z0 - over), (x1 + over, z0 - over), (x1 + over, z1 + over), (x0 - over, z1 + over)]
    tip = 2.6
    rows = 11
    for k in range(rows):
        a, b = k / rows, (k + 1) / rows
        for i in range(4):
            (ax, az), (bx, bz) = base[i], base[(i + 1) % 4]
            lower = [Vector((ax + (cx - ax) * a, y1 + tip * a, az + (cz - az) * a)), Vector((bx + (cx - bx) * a, y1 + tip * a, bz + (cz - bz) * a))]
            upper = [Vector((ax + (cx - ax) * b, y1 + tip * b, az + (cz - az) * b)), Vector((bx + (cx - bx) * b, y1 + tip * b, bz + (cz - bz) * b))]
            out = Vector(((ax + bx) / 2 - cx, 0, (az + bz) / 2 - cz)).normalized() * .05
            n = max(1, int(round((1 - a) * 12)))
            for j in range(n):
                if broken and p.r.random() < .12:
                    continue
                q = [lower[0].lerp(lower[1], j / n) + out, lower[0].lerp(lower[1], (j + .94) / n) + out,
                     upper[0].lerp(upper[1], (j + .94) / n), upper[0].lerp(upper[1], j / n)]
                nrm = (q[1] - q[0]).cross(q[3] - q[0])
                p.add(q, [(0, 1, 2, 3) if nrm.dot(out) > 0 else (3, 2, 1, 0)], TILE, shade(WHITE, p.r.uniform(.7, 1.1)))
    for bx, bz in base:
        p.tube([(bx, y1 + .02, bz), (cx, y1 + tip + .02, cz)], .055, TILE, shade(WHITE, .65), 6)
    p.lathe([(.14, 0), (.1, .14), (.04, .2), (.11, .34), (.03, .46), (.02, 1.2), (0, 1.22)], 12, METAL, brass, at=(cx, y1 + tip - .06, cz))
    for dx, dz in ((.3, 0), (0, .3)):
        S.bar(p, (cx - dx, y1 + tip + .72, cz - dz), (cx + dx, y1 + tip + .72, cz + dz), .012, METAL, brass, 5)
    S.shell(p, [(cx - .45, y1 + tip + .98), (cx - .28, y1 + tip + .9), (cx - .28, y1 + tip + .96), (cx + .24, y1 + tip + .96), (cx + .24, y1 + tip + .86), (cx + .48, y1 + tip + 1.0), (cx + .24, y1 + tip + 1.14), (cx + .24, y1 + tip + 1.04), (cx - .28, y1 + tip + 1.04), (cx - .28, y1 + tip + 1.1)], cz - .012, cz + .012, METAL, brass, r=.004)
    if broken:  # torn off below: beams, bricks and pipes left hanging
        for i in range(70):
            x, z = p.r.uniform(x0, x1), p.r.uniform(z0, z1)
            h = p.r.uniform(.08, .5) * (1.6 if i % 7 == 0 else 1)
            S.rbox(p, x - .13, x + .13, y0 - h, y0 + .02, z - .1, z + .1, ASHLAR if i % 3 else CONC, shade((.86, .66, .5), p.r.uniform(.7, 1.1)), r=.02, seg=1)
        for i in range(9):
            a = Vector((p.r.uniform(x0 + .3, x1 - .3), y0 + .1, p.r.uniform(z0 + .3, z1 - .3)))
            b = a + Vector((p.r.uniform(-.8, .8), -p.r.uniform(.7, 1.9), p.r.uniform(-.8, .8)))
            S.bar(p, a, b, .07 if i < 5 else .02, TIMBER if i < 5 else PAINT, (.4, .26, .15) if i < 5 else (.35, .2, .14), 5)
        for i in range(26):  # pieces still falling away
            q = (p.r.uniform(x0 - 1, x1 + 1), p.r.uniform(y0 - 3.2, y0 - .6), p.r.uniform(z0 - 1, z1 + 1))
            S.rbox(p, q[0] - .12, q[0] + .12, q[1] - .05, q[1] + .05, q[2] - .08, q[2] + .08, ASHLAR, shade((.86, .66, .5), p.r.uniform(.7, 1.1)), r=.012, seg=1,
                   rot=rot('X', p.r.uniform(-90, 90)) @ rot('Y', p.r.uniform(0, 180)))


def dome_frame(p, rim, pane, top):
    """Lead ribs over the glass, a cresting, and a little lantern on top."""
    x0, x1, z0, z1 = min(b[1] for b in rim), max(b[2] for b in rim), min(b[5] for b in rim), max(b[6] for b in rim)
    y0, y1, y2 = rim[0][3], rim[0][4], top
    lead, brass = (.28, .32, .34), (.86, .66, .28)
    for side, b in ((1, ('d', x0, x1, y0, y2, z1 - .2, z1)), (-1, ('d', x0, x1, y0, y2, z0, z0 + .2)), (-1, ('d', x0, x0 + .2, y0, y2, z0, z1)), (1, ('d', x1 - .2, x1, y0, y2, z0, z1))):
        f = Face(b, side)
        f.mould(p, f.u0 - .1, f.u1 + .1, [(0, y1 - .18), (.09, y1 - .14), (.11, y1 - .02), (.14, y1 + .03), (.02, y1 + .07), (0, y1 + .07)], MARBLE, STONE)
        f.mould(p, f.u0 - .08, f.u1 + .08, [(0, y2 - .16), (.07, y2 - .12), (.09, y2), (.13, y2 + .06), (.02, y2 + .12), (0, y2 + .12)], PAINT, lead)
        n = int(round((f.u1 - f.u0) / 1.05))
        for i in range(n + 1):
            u = f.u0 + .04 + i * (f.u1 - f.u0 - .08) / n
            f.box3(p, u - .035, u + .035, y1, y2 - .1, 0, .05, PAINT, lead, r=.012)
        f.box3(p, f.u0, f.u1, (y1 + y2) / 2 + .1, (y1 + y2) / 2 + .14, 0, .035, PAINT, lead, r=.008)
        n = int((f.u1 - f.u0) / .28)
        for i in range(n):
            u = f.u0 + (i + .5) * (f.u1 - f.u0) / n
            p.tube([f.pt(u - .1, y2 + .12, .03), f.pt(u, y2 + .3, .03), f.pt(u + .1, y2 + .12, .03)], .012, PAINT, lead, 4)
            S.dome(p, f.pt(u, y2 + .32, .03), (0, 1, 0), .024, .04, METAL, brass, 6)
    cx, cz = (x0 + x1) / 2, (z0 + z1) / 2
    for dx, dz in ((x1 - x0, 0), (0, z1 - z0)):
        for k in (-.3, 0, .3):
            ox, oz = (0, (z1 - z0) * k) if dx else ((x1 - x0) * k, 0)
            S.bar(p, (cx - dx / 2 + ox, y2 + .13, cz - dz / 2 + oz), (cx + dx / 2 + ox, y2 + .13, cz + dz / 2 + oz), .035, PAINT, lead, 6)
    p.lathe([(.75, 0), (.75, .12), (.62, .16), (.62, .75), (.74, .8), (.74, .9), (.62, .95), (.45, 1.22), (.2, 1.4), (.08, 1.45), (.14, 1.6), (.04, 1.72), (.02, 2.3), (0, 2.32)], 8, PAINT, lead, at=(cx, y2 + .13, cz))
    for i in range(8):
        a = (i + .5) / 8 * math.tau
        p.tube([(cx + math.cos(a) * .59, y2 + .35, cz + math.sin(a) * .59), (cx + math.cos(a) * .59, y2 + .82, cz + math.sin(a) * .59)], .1, PAINT + GLOW, (1, .82, .5), 4)
    S.dome(p, (cx, y2 + 1.74, cz), (0, 1, 0), .11, .12, METAL, brass, 12)


def high_roof(p, box):
    """Eaves, little arched windows and chimneys on the tall roof blocks."""
    _, x0, x1, y0, y1, z0, z1 = box
    for side, b in ((1, ('h', x0, x1, y0, y1, z1 - .2, z1)), (-1, ('h', x0, x1, y0, y1, z0, z0 + .2)), (-1, ('h', x0, x0 + .2, y0, y1, z0, z1)), (1, ('h', x1 - .2, x1, y0, y1, z0, z1))):
        f = Face(b, side)
        f.mould(p, f.u0 - .1, f.u1 + .1, [(0, y1 - .22), (.06, y1 - .18), (.1, y1 - .06), (.15, y1 - .02), (.15, y1 + .05), (0, y1 + .09)], MARBLE, STONE)
        f.mould(p, f.u0, f.u1, [(0, y0 + .24), (.04, y0 + .22), (.07, y0 + .12), (.07, y0)], MARBLE, STONE2)
        n = int((f.u1 - f.u0) / 2.7)
        for i in range(n):
            u = f.u0 + (i + .5) * (f.u1 - f.u0) / n
            arch = [(u - .34, y0 + .72), (u + .34, y0 + .72), (u + .34, y0 + 1.36)] + [(u + math.cos(t) * .34, y0 + 1.36 + math.sin(t) * .34) for t in (k / 8 * math.pi for k in range(1, 8))] + [(u - .34, y0 + 1.36)]
            p.add([f.pt(a, v, .012) for a, v in arch], [tuple(range(len(arch))) if (f.side > 0) == f.along_x else tuple(range(len(arch) - 1, -1, -1))], PAINT + GLOW, (.62, .45, .22))
            p.tube([f.pt(a, v, .03) for a, v in arch + arch[:1]], .045, MARBLE, STONE, 5)
            f.box3(p, u - .018, u + .018, y0 + .72, y0 + 1.68, .012, .05, TIMBER, WOOD)
            for v in (y0 + 1.02, y0 + 1.36):
                f.box3(p, u - .33, u + .33, v - .018, v + .018, .012, .048, TIMBER, WOOD)
            f.box3(p, u - .44, u + .44, y0 + .64, y0 + .72, 0, .12, MARBLE, STONE, r=.02)
    n = max(1, int((x1 - x0) * (z1 - z0) / 14))
    for i in range(n):
        along = x1 - x0 > z1 - z0
        x = x0 + (i + .5) * (x1 - x0) / n if along else (x0 + x1) / 2
        z = (z0 + z1) / 2 if along else z0 + (i + .5) * (z1 - z0) / n
        h = 1.0 + (i % 2) * .25
        p.box(x - .36, x + .36, y1, y1 + h, z - .24, z + .24, ASHLAR, (.86, .56, .42), .02)
        p.box(x - .44, x + .44, y1 + h, y1 + h + .12, z - .32, z + .32, MARBLE, STONE, .025)
        for dx in (-.18, .18):
            p.lathe([(.11, 0), (.085, .3), (.11, .33), (.1, .37), (.075, .36)], 8, CONC, (.82, .42, .26), at=(x + dx, y1 + h + .12, z))


def pool(p, party):
    x0, x1, z0, z1 = -8, 8, 4, 14
    low = -2.6
    navy, aqua, gold = (.05, .2, .45), (.2, .62, .72), (.92, .74, .32)
    # a band of tiles at the water line, round three sides
    for b, side in ((('p', x0 - .2, x0, low, 0, z0, z1), 1), (('p', x1, x1 + .2, low, 0, z0, z1), -1), (('p', x0, x1, low, 0, z0 - .2, z0), 1)):
        f = Face(b, side)
        step = .17
        n = int((f.u1 - f.u0) / step)
        for i in range(n):
            u = f.u0 + i * (f.u1 - f.u0) / n
            for row, v in enumerate((-.52, -.38, -.24)):
                col = gold if (i + row) % 7 == 0 else aqua if (i + row) % 2 else navy
                q = [f.pt(u + .012, v, .008), f.pt(u + step - .012, v, .008), f.pt(u + step - .012, v + .12, .008), f.pt(u + .012, v + .12, .008)]
                nrm = (q[1] - q[0]).cross(q[3] - q[0])
                p.add(q, [(0, 1, 2, 3) if nrm.dot(f.n) > 0 else (3, 2, 1, 0)], PAINT, col)
        f.mould(p, f.u0, f.u1, [(0, -.2), (.05, -.19), (.07, -.13), (.07, -.02), (0, -.02)], MARBLE, STONE)
        for i in range(int((f.u1 - f.u0) / 2.6)):
            u = f.u0 + 1.3 + i * 2.6
            S.ring(p, f.pt(u, -1.35, .02), f.n, .15, .025, METAL, (.75, .76, .8), 16, 5)
            S.dome(p, f.pt(u, -1.35, .01), f.n, .13, .04, PAINT + GLOW, (.75, 1, 1), 14)
    # lane lines, a drain, and depth painted on the edge
    for x in (-5.2, -1.75, 1.75, 5.2):
        for a, b, c, d in ((x - .09, x + .09, z0 + .5, 9.4), (x - .35, x + .35, z0 + .5, z0 + .68), (x - .35, x + .35, 9.22, 9.4)):
            p.add([(a, low + .006, c), (b, low + .006, c), (b, low + .006, d), (a, low + .006, d)], [(0, 1, 2, 3)], PAINT, navy, up=True)
    p.lathe([(0, .012), (.26, .012), (.3, 0)], 20, METAL, (.7, .72, .76), at=(0, low, 7))
    for i in range(7):
        p.box(-.2, .2, low + .012, low + .02, 6.83 + i * .056, 6.855 + i * .056, PAINT, IRON)
    for x in (-6.5, 6.5):
        details.word(p, '2 M', (x, .037, z0 - .16), (1, 0, 0), (0, 0, -1), .022, navy)
    if party:
        for x, z, a in ((-3.2, 6.4, 30), (4.6, 8.8, 200), (1.1, 5.2, 110), (-5.8, 9.6, 300)):
            turn = rot('Y', a)
            c = Vector((x, -.3, z))
            S.dome(p, c, (0, 1, 0), .16, .13, PAINT + SHINY, (1, .84, .08), 14)
            head = c + turn @ Vector((.11, .17, 0))
            for s in (1, -1):
                S.dome(p, head, (0, s, 0), .085, .085, PAINT + SHINY, (1, .84, .08), 12)
            p.tube([head + turn @ Vector((.07, -.005, 0)), head + turn @ Vector((.15, -.02, 0))], lambda t: .035 - .022 * t, PAINT, (.95, .45, .05), 7)
            for s in (-1, 1):
                S.dome(p, head + turn @ Vector((.055, .025, s * .055)), turn @ Vector((.6, .2, s)), .014, .008, PAINT, IRON, 6)
            p.tube([c + turn @ Vector((-.11, .05, 0)), c + turn @ Vector((-.2, .12, 0))], lambda t: .055 - .05 * t, PAINT, (1, .84, .08), 7)


# ------------------------------------------------------------------- build
def build_stage(Prop, boxes, party, tag, seed):
    parts = Parts(Prop, tag, seed)
    walls = [b for b in boxes if b[0] in ('wall', 'sill')]
    lintels, sills, used = [], [], set()
    for b in walls:
        name, x0, x1, y0, y1, z0, z1 = b
        wide, thin = max(x1 - x0, z1 - z0), min(x1 - x0, z1 - z0)
        if name != 'wall' or thin > .6 or not .8 < wide <= 4.6:
            continue
        for floor in (0, 3.6):
            if near(y0, floor + 2.3):
                pair = [s for s in walls if s[0] == 'sill' and s[1:3] == b[1:3] and s[5:7] == b[5:7] and near(s[3], floor)]
                if pair:
                    lintels.append((b, floor, 'w'))
                    used.update((id(b), id(pair[0])))
            elif near(y0, floor + 2.4):
                lintels.append((b, floor, 'd'))
                used.add(id(b))

    def covered(f, u, v):
        q = f.pt(u, v, -.05)
        return any(x0 <= q.x <= x1 and y0 <= q.y <= y1 and z0 <= q.z <= z1 for _, x0, x1, y0, y1, z0, z1 in walls)

    def clear(f, u, v):
        """Nothing built hard against the face at this point."""
        q = f.pt(u, v, .12)
        return not any(x0 <= q.x <= x1 and y0 <= q.y <= y1 and z0 <= q.z <= z1 for n, x0, x1, y0, y1, z0, z1 in boxes if n != 'ground')

    # openings
    for b, floor, kind in lintels:
        for side in (-1, 1):
            f = Face(b, side)
            p = parts(*f.pt((f.u0 + f.u1) / 2, 0).xz)
            hidden = near(b[5], -19.5) and near(b[2] - b[1], 1.2)  # the secret bookcase stays secret
            if hidden:
                continue
            thick = min(b[2] - b[1], b[6] - b[5])
            if kind == 'w':
                south = near(f.at, -4.0)
                w = min(.62, (f.u1 - f.u0) / 2)
                ok = all(covered(f, u, floor + 1.6) for u in (f.u0 - .15 - w, f.u1 + .15 + w)) and not south or south and floor > 1
                window(p, f, f.u0, f.u1, floor, party, ok)
                if side > 0:
                    reveal(p, f, f.u0, f.u1, floor, thick)
            elif thick > .2:
                doorway(p, f, f.u0, f.u1, floor, party)
                south = near(f.at, -4.0) and f.along_x
                if f.outer and not south:
                    for u in (f.u0 - .48, f.u1 + .48):
                        if covered(f, u, floor + 2.0) and clear(f, u, floor + 2.0):
                            lantern(p, f, u, floor + 2.02)

    # wall runs: plinths, mouldings, copings
    for b in walls:
        name, x0, x1, y0, y1, z0, z1 = b
        thin = min(x1 - x0, z1 - z0)
        wide = max(x1 - x0, z1 - z0)
        if wide < .25 or thin < .28:
            continue
        rail = name == 'sill' and id(b) not in used and near(y1 - y0, 1)
        freestanding = not inside((x0 + x1) / 2, (z0 + z1) / 2) and not any(a - .6 < (x0 + x1) / 2 < c + .6 and d - .6 < (z0 + z1) / 2 < e + .6 for a, c, d, e in ROOMS)
        for side in (-1, 1):
            f = Face(b, side)
            p = parts(*f.pt((f.u0 + f.u1) / 2, 0).xz)
            floor_level = near(y0, 0) or near(y0, 3.6)
            if f.outer and near(y0, 0) and name == 'wall':
                plinth(p, f)
            if f.outer and not freestanding and (near(y1, 3.3) or near(y1, 7.1) or near(y1, 2.8)):
                cornice(p, f, y1, y1 > 3)
            if not f.outer and floor_level and name == 'wall':
                skirting(p, f)
            if not f.outer and party and (near(y1, 3.3) or near(y1, 7.1)):
                crown(p, f)
        if (freestanding and name == 'wall' and near(y1, 2.6)) or rail:
            f = Face(b, 1)
            p = parts(*f.pt((f.u0 + f.u1) / 2, 0).xz)
            coping(p, f, thin, y1)
            if rail:  # the cliff rail: balusters standing proud of both faces
                for side in (-1, 1):
                    f = Face(b, side)
                    f.mould(p, f.u0, f.u1, [(0, y0 + .2), (.07, y0 + .19), (.09, y0)], MARBLE, STONE2)
                    n = int((f.u1 - f.u0) / .42)
                    for i in range(n):
                        baluster(p, f.pt(f.u0 + (i + .5) * (f.u1 - f.u0) / n, y0 + .2, .035), .72, STONE)

    # corners of the buildings
    for a, c, d, e in ROOMS:
        for x, sx in ((a, -1), (c, 1)):
            for z, sz in ((d, -1), (e, 1)):
                probe = (x - sx * .2, z - sz * .2)
                tops = sorted({(b[3], b[4]) for b in walls if b[1] <= probe[0] <= b[2] and b[5] <= probe[1] <= b[6]})
                p = parts(x, z)
                for y0, y1 in tops:
                    quoins(p, x, z, sx, sz, y0 + (.5 if near(y0, 0) else .02), y1 - (.1 if y1 > 2.5 else 0))
                if tops and abs(x) != 17:
                    top = max(y1 for _, y1 in tops)
                    if top > 2.5 and sz > 0:
                        drainpipe(p, x - sx * .75, z, 0, sz, min(top, 7.1))

    for b in boxes:
        if b[0] == 'clock tower':
            clock_tower(parts(0, b[5]), b, not party)
        elif b[0] == 'high roof':
            high_roof(parts((b[1] + b[2]) / 2, (b[5] + b[6]) / 2), b)
    pool(parts(0, 9), party)
    rim = [b for b in boxes if b[0] == 'dome rim']
    if rim:
        dome_frame(parts(0, -10), rim, None, 10.4)
    for b in boxes:
        name, x0, x1, y0, y1, z0, z1 = b
        cx, cz = (x0 + x1) / 2, (z0 + z1) / 2
        if name == 'lodge roof' and y1 - y0 > .2:
            eaves(parts, b)
        elif name == 'parapet':
            p = parts(cx, cz)
            for side in (-1, 1):
                f = Face(b, side)
                f.mould(p, f.u0, f.u1, [(0, y0 + .2), (.07, y0 + .19), (.09, y0 + .14), (.09, y0)], MARBLE, STONE)
                f.mould(p, f.u0, f.u1, [(0, y1 + .07), (.11, y1 + .06), (.13, y1), (.1, y1 - .06), (.03, y1 - .09), (0, y1 - .1)], MARBLE, STONE)
                n = int((f.u1 - f.u0) / .36)
                for i in range(n):
                    u = f.u0 + (i + .5) * (f.u1 - f.u0) / n
                    if i % 12 == 0:
                        f.box3(p, u - .14, u + .14, y0 + .2, y1 - .1, 0, .08, MARBLE, STONE2, r=.02)
                    else:
                        baluster(p, f.pt(u, y0 + .2, .03), y1 - y0 - .3, STONE)
            p.box(x0, x1, y1 + .001, y1 + .07, z0 - .1, z1 + .1, MARBLE, STONE, .02)
        elif name in ('garden wall', 'screen wall'):
            for side in (-1, 1):
                f = Face(b, side)
                p = parts(cx, cz)
                plinth(p, f)
                if side > 0:
                    coping(p, f, min(x1 - x0, z1 - z0), y1)
                creeper(p, f, f.u0 + (f.u1 - f.u0) * (.3 if side > 0 else .72), y1 - .1, int(abs(x0 * 7 + z0 * 3)) + side)
                for u in (f.u0 + .25, f.u1 - .25):
                    pier(p, f, u, y1)
        elif name == 'edge' and y1 - y0 > 3:
            inward = (-1 if cx > 0 else 1) if (x1 - x0) < (z1 - z0) else 1
            f = Face(b, inward)
            n = max(1, int(round((f.u1 - f.u0) / 4.6)))
            step = (f.u1 - f.u0) / n
            for i in range(n):
                u = f.u0 + i * step
                seg = (name, x0, x1, y0, y1, z0, z1)
                p = parts(*f.pt(u + step / 2, 0).xz)
                part = Face(seg, inward)
                part.u0, part.u1 = u, u + step
                plinth(p, part)
                coping(p, part, .5, y1)
                part.mould(p, u, u + step, [(0, y1 - .42), (.05, y1 - .4), (.06, y1 - .3), (0, y1 - .28)], MARBLE, STONE2)
                if i:
                    pier(p, f, u, y1)
                if i % 3 == 1:
                    creeper(p, f, u + step * .55, y1 - .3, i * 5 + int(abs(x0)))
                if i % 2 == 0 and clear(f, u + step / 2, 2.3):
                    lantern(p, f, u + step / 2, 2.35)
        elif name == 'balcony' and party:
            p = parts(cx, cz)
            for side, bb in ((1, ('b', x0, x1, y0, y1, z1 - .3, z1)), (-1, ('b', x0, x0 + .3, y0, y1, z0, z1)), (1, ('b', x1 - .3, x1, y0, y1, z0, z1))):
                f = Face(bb, side)
                f.mould(p, f.u0, f.u1, [(0, y0 - .06), (.05, y0 - .02), (.07, y0 + .08), (.14, y0 + .13), (.15, y1 - .02), (.12, y1 + .012), (0, y1 + .02)], MARBLE, STONE)
                n = int((f.u1 - f.u0) / 1.1)
                for i in range(n + 1):
                    u = f.u0 + .15 + i * (f.u1 - f.u0 - .3) / max(1, n)
                    S.shell(p, [(-.3, y0 - .02), (.11, y0 - .02), (.09, y0 - .1), (-.06, y0 - .14), (-.2, y0 - .28), (-.3, y0 - .3)], -.07, .07, MARBLE, STONE2, r=.015,
                            warp=lambda co, u=u, f=f: f.pt(u + co.z, co.y, co.x))
            for x in (x0 + .16, x1 - .16):
                p.lathe([(.12, 0), (.12, .06), (.05, .1), (.06, .16), (.16, .3), (.18, .42), (.15, .46), (.17, .5), (.14, .5), (0, .47)], 16, MARBLE, STONE, at=(x, y1, z1 - .16))
                S.tuft(p, x, z1 - .16, .24, 14, y=y1 + .46)

    # indoors: pictures, sconces and rugs
    if party:
        hung = 0
        taken = [(9.4, -11), (-9.6, -10.8), (8.5, -18.5)]
        for b in walls:
            name, x0, x1, y0, y1, z0, z1 = b
            if name != 'wall' or not (near(y0, 0) or near(y0, 3.6)) or max(x1 - x0, z1 - z0) < 2.6:
                continue
            for side in (-1, 1):
                f = Face(b, side)
                if f.outer:
                    continue
                u = (f.u0 + f.u1) / 2
                q = f.pt(u, y0, .3)
                if not inside(q.x, q.z) or not clear(f, u, y0 + 1.7) or any(math.hypot(q.x - a, q.z - c) < 1.4 for a, c in taken):
                    continue
                p = parts(q.x, q.z)
                painting(p, f, u, y0 + 1.75, 1.25 if f.u1 - f.u0 > 3.4 else .9, .85, hung)
                hung += 1
                for du in (-1, 1):
                    a = u + du * (.95 if f.u1 - f.u0 > 3.4 else .72)
                    if f.u0 + .15 < a < f.u1 - .15:
                        S.puck(p, f.pt(a, y0 + 1.85, .012), f.n, .06, .024, METAL, GOLD, 12)
                        p.tube([f.pt(a, y0 + 1.85, .02), f.pt(a, y0 + 1.79, .1), f.pt(a, y0 + 1.86, .15)], .011, METAL, GOLD, 6)
                        p.lathe([(.035, 0), (.012, .012), (.011, .1), (0, .1)], 8, PAINT, (.97, .94, .84), at=f.pt(a, y0 + 1.86, .15))
                        p.lathe([(0, .1), (.012, .125), (0, .17)], 6, PAINT + GLOW, (1, .72, .28), at=f.pt(a, y0 + 1.86, .15))
        p = parts(-11, -12)
        rug(p, -11.1, -12.05, 3.6, 2.4, 0)
        rug(parts(8.5, -18.5), 8.5, -18.5, 2.9, 2.7, 0, (.1, .2, .4), (.4, .06, .1))
        rug(parts(-6.4, -15.4), -6.4, -15.4, 3.2, 3.4, 3.6, (.12, .32, .3), (.45, .08, .1))
        rug(parts(9.6, -16.8), 9.6, -16.8, 3.1, 2.5, 3.6)
        rug(parts(-8.7, -10.8), -8.7, -9.6, 2.6, 1.8, 3.6, (.1, .2, .4), (.4, .06, .1))
        rug(parts(0, -19.6), 0, -19.6, 3.6, 2.2, 0, (.45, .06, .09), (.1, .14, .3))
    else:
        # the tops of the broken walls: loose bricks left standing
        for b in walls:
            name, x0, x1, y0, y1, z0, z1 = b
            if name != 'wall' or not near(y1, 5.6):
                continue
            f = Face(b, 1)
            p = parts((x0 + x1) / 2, (z0 + z1) / 2)
            thick = min(x1 - x0, z1 - z0)
            for course in range(4):
                u = f.u0 + (course % 2) * .12
                while u < f.u1 - .1:
                    if p.r.random() < .78 - course * .2:
                        S.rbox(p, *f.span(u + .008, min(u + .25, f.u1), y1 + course * .09, y1 + course * .09 + .082, -thick * p.r.uniform(.5, 1), -p.r.uniform(0, .1)),
                               ASHLAR if p.r.random() < .5 else CONC, shade((.86, .6, .46), p.r.uniform(.75, 1.15)), r=.012, seg=1)
                    u += .26
    return parts.all


def add(g):
    """Registers every district as its own model, under 'arch' (party) and 'wreck' (after)."""
    globals().update({k: v for k, v in g.items() if k[:1] != '_' and k not in globals()})
    data = json.loads((Path(__file__).parent / 'estate-solids.json').read_text())
    out = {}
    out.update(build_stage(g['Prop'], data['party'], True, 'arch', 300))
    out.update(build_stage(g['Prop'], data['frozen'], False, 'wreck', 400))
    g['KIT'].update({name: (lambda p=p: p) for name, p in out.items()})
    return set(out)
