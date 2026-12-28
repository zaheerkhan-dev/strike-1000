"""Models the outdoor map's props and packs them into one file.

    blender -b -P scripts/map/build-props.py -- public/models/estate/props.bin

The obstacles (`o:` names) go beside it in `obstacles.bin`.

Everything is y-up, in metres. A prop named after a box in the map is built to
that box's size around its base centre; the `party`, `ruin` and `always` sets are
already in plan coordinates (garden at 0). Each corner carries a texture layer
from `surfaces.ts` and a colour with baked corner shadows.
"""
import json
import math
import random
import struct
import sys
import zlib
from pathlib import Path

import bmesh
import bpy
import numpy as np
from mathutils import Matrix, Vector, noise
from mathutils.bvhtree import BVHTree

PAVING, STUCCO, ASHLAR, MOSAIC, LAWN, DECK, TILE, ROCK, ASPHALT, SAND, MARBLE, PATH, PAINT, FABRIC, TIMBER, LEAF, CONC = range(17)
TURN, GLOW = 32, 64
WHITE = (1, 1, 1)
CREAM = (.95, .9, .8)
GOLD = (.85, .6, .25)
DARK = (.03, .03, .035)
STEEL = (.62, .64, .67)


class Prop:
    """A mesh under construction: faces with a layer, a colour and a tint flag."""

    def __init__(self, seed=1):
        self.v, self.f, self.look = [], [], []
        self.fine, self.small = [], False
        self.r = random.Random(seed)

    def add(self, verts, faces, surf, col, at=(0, 0, 0), rot=None, tint=False, up=False):
        """`col` is one colour or one per face (itself one colour, or one per corner); `up` turns flat litter to face the sky."""
        m = Matrix.Translation(at) @ (rot.to_4x4() if rot else Matrix())
        n = len(self.v)
        self.v += [m @ Vector(p) for p in verts]
        for i, f in enumerate(faces):
            f = [n + k for k in f]
            if up and (self.v[f[1]] - self.v[f[0]]).cross(self.v[f[2]] - self.v[f[0]]).y < 0:
                f.reverse()
            self.f.append(f)
            self.fine.append(self.small)
            self.look.append((surf[i] if isinstance(surf, list) else surf, col[i] if isinstance(col, list) else col, tint))

    def box(self, x0, x1, y0, y1, z0, z1, surf, col, bevel=.0, **k):
        bm = bmesh.new()
        bmesh.ops.create_cube(bm, size=1)
        c = Vector(((x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2))
        for v in bm.verts:
            v.co = Vector((v.co.x * (x1 - x0), v.co.y * (y1 - y0), v.co.z * (z1 - z0)))
        if bevel:
            bmesh.ops.bevel(bm, geom=bm.edges[:], offset=bevel, segments=1, affect='EDGES')
        self.mesh(bm, surf, col, at=c, **k)

    def mesh(self, bm, surf, col, **k):
        bm.verts.index_update()
        self.add([v.co.copy() for v in bm.verts], [[v.index for v in f.verts] for f in bm.faces], surf, col, **k)
        bm.free()

    def lathe(self, prof, segs, surf, col, at=(0, 0, 0), rot=None, flute=0, **k):
        """Spin (radius, height) points round y."""
        vs, fs = [], []
        for r, y in prof:
            for i in range(segs):
                a = i / segs * math.tau
                q = r * (1 - (flute if i % 2 and .3 < y < 2.85 else 0))
                vs.append((math.cos(a) * q, y, math.sin(a) * q))
        for j in range(len(prof) - 1):
            for i in range(segs):
                a, b = j * segs + i, j * segs + (i + 1) % segs
                fs.append((a, a + segs, b + segs, b))
        if prof[0][0] > .001:
            fs.append(tuple(range(segs)))
        if prof[-1][0] > .001:
            fs.append(tuple(reversed(range(len(vs) - segs, len(vs)))))
        self.add(vs, fs, surf, col, at, rot, **k)

    def tube(self, path, r, surf, col, segs=6, **k):
        path = [Vector(p) for p in path]
        vs, fs = [], []
        for i, p in enumerate(path):
            t = (path[min(i + 1, len(path) - 1)] - path[max(i - 1, 0)]).normalized()
            u = t.cross(Vector((0, 1, 0)) if abs(t.y) < .9 else Vector((1, 0, 0))).normalized()
            w = t.cross(u)
            q = r(i / (len(path) - 1)) if callable(r) else r
            vs += [p + (u * math.cos(a) + w * math.sin(a)) * q for a in (j / segs * math.tau for j in range(segs))]
        for i in range(len(path) - 1):
            for j in range(segs):
                a, b = i * segs + j, i * segs + (j + 1) % segs
                fs.append((a, b, b + segs, a + segs))
        fs += [tuple(reversed(range(segs))), tuple(range(len(vs) - segs, len(vs)))]
        self.add(vs, fs, surf, col, **k)

    def leaf(self, p, n, size, col, surf=LEAF, long=1.7):
        """One folded leaf."""
        r = self.r
        n = (Vector(n) + Vector((r.uniform(-1, 1), r.uniform(-.6, 1), r.uniform(-1, 1))) * .8).normalized()
        u = n.cross(Vector((r.uniform(-1, 1), r.uniform(-1, 1), r.uniform(-1, 1)))).normalized()
        w = n.cross(u)
        p = Vector(p)
        L = size * long
        self.add([p - u * L / 2, p + w * size / 2 + n * size * .15, p + u * L / 2, p - w * size / 2 + n * size * .15],
                 [(0, 1, 2), (0, 2, 3)], surf, col)

    def rock(self, at, size, col, seed, detail=2, surf=ROCK):
        bm = bmesh.new()
        bmesh.ops.create_icosphere(bm, subdivisions=detail, radius=1)
        off = Vector((seed * 3.7, seed * 1.3, seed * 5.1))
        for v in bm.verts:
            p = v.co.copy()
            q = Vector([math.copysign(abs(c) ** .62, c) for c in p])
            d = noise.noise(p * 1.1 + off) * .28 + noise.noise(p * 2.6 + off) * .13
            q *= .92 + d
            v.co = Vector([max(-1, min(1, c)) for c in q])
            v.co = Vector((v.co.x * size[0] / 2, (v.co.y + 1) * size[1] / 2, v.co.z * size[2] / 2))
        self.mesh(bm, surf, col, at=at)


def shade(c, k):
    return tuple(max(0, min(1, v * k)) for v in c)


def rot(ax, deg):
    return Matrix.Rotation(math.radians(deg), 3, ax)


# ------------------------------------------------------------------ plants
GREENS = [(.62, .8, .4), (.8, .95, .5), (.5, .7, .36), (.72, .85, .42)]


def bush(p, c, s, count, flowers=None, size=.075):
    """A dark heart with leaves standing off it."""
    bm = bmesh.new()
    bmesh.ops.create_icosphere(bm, subdivisions=2, radius=1)
    for v in bm.verts:
        v.co *= .82 + noise.noise(v.co * 1.7 + Vector(c)) * .3
        v.co = Vector((v.co.x * s[0], v.co.y * s[1], v.co.z * s[2]))
    p.mesh(bm, LEAF, (.45, .5, .4), at=c)
    for _ in range(count):
        d = Vector((p.r.gauss(0, 1), p.r.gauss(.25, 1), p.r.gauss(0, 1))).normalized()
        q = Vector((d.x * s[0], d.y * s[1], d.z * s[2])) * p.r.uniform(.84, 1.02) + Vector(c)
        if flowers and p.r.random() < .16:
            p.leaf(q + d * .02, d, size * .9, flowers[int(p.r.random() * len(flowers))], PAINT, 1.1)
        else:
            p.leaf(q, d, size * p.r.uniform(.75, 1.3), shade(GREENS[p.r.randrange(4)], p.r.uniform(.8, 1.35)))


def planter():
    p = Prop(3)
    p.box(-1.3, 1.3, 0, .1, -.5, .5, MARBLE, CREAM, .02)
    p.box(-1.22, 1.22, .1, .56, -.43, .43, ASHLAR, CREAM, .015)
    p.box(-1.3, 1.3, .56, .68, -.5, .5, MARBLE, CREAM, .025)
    for x in (-.8, 0, .8):
        p.box(x - .3, x + .3, .18, .48, -.455, .455, MARBLE, CREAM, .012)
    p.box(-1.2, 1.2, .6, .69, -.4, .4, PATH, (.4, .3, .22))
    pink = [(.95, .25, .4), (1, .55, .62), (.98, .9, .86)]
    for i, x in enumerate((-.88, -.3, .32, .9)):
        bush(p, (x, .93 + .04 * (i % 2), .02 * (-1) ** i), (.4, .36, .42), 190, pink)
    for _ in range(26):  # trailing over the rim
        x, s = p.r.uniform(-1.2, 1.2), p.r.choice((-1, 1))
        for k in range(4):
            p.leaf((x + p.r.uniform(-.04, .04), .7 - k * .07, s * (.5 + .01 * k)), (0, .2, s), .06, shade(GREENS[k], 1.1))
    return p


def hedge():
    """A clipped, rounded run on its own stems, with a stone edge."""
    p = Prop(5)

    def shaped(c):
        q = Vector(c) * 2
        k = (abs(q.x) ** 7 + abs(q.y) ** 7 + abs(q.z) ** 7) ** (1 / 7)
        return q * (max(abs(q.x), abs(q.y), abs(q.z)) / k) if k else q

    def place(q, k=0.):
        return Vector((q.x * (.53 + k), .1 + (q.y + 1) * (.98 + k), q.z * (.36 + k)))

    bm = bmesh.new()
    bmesh.ops.create_cube(bm, size=1)
    bmesh.ops.subdivide_edges(bm, edges=bm.edges[:], cuts=8, use_grid_fill=True)
    for v in bm.verts:
        q = shaped(v.co)
        v.co = place(q, noise.noise(q * 2.3) * .045 + noise.noise(q * 5.5) * .025)
    p.mesh(bm, LEAF, (.5, .58, .42))
    for _ in range(560):
        side = p.r.random()
        u, w = p.r.uniform(-.5, .5), p.r.uniform(-.5, .5)
        c = (u, w, .5 if side < .4 else -.5) if side < .8 else (u, .5, w) if side < .9 else (.5 if side < .95 else -.5, u, w)
        q = shaped(c)
        n = Vector((q.x ** 5, q.y ** 5, q.z ** 5))
        p.leaf(place(q, .02), n, p.r.uniform(.045, .08), shade(GREENS[p.r.randrange(4)], p.r.uniform(.75, 1.35)))
    for x in (-.36, -.08, .22, .4):
        p.tube([(x, 0, .02), (x + .03, .2, -.02), (x - .02, .34, 0)], .028, TIMBER, (.5, .36, .24), 5)
        p.tube([(x + .02, .08, 0), (x + .12, .22, .08)], .014, TIMBER, (.5, .36, .24), 4)
    for s in (-1, 1):
        for i in range(5):
            p.box(-.55 + i * .22 + .004, -.33 + i * .22 - .004, 0, .07 + p.r.random() * .015, s * .375 - .035, s * .375 + .035, MARBLE, shade(CREAM, .86), .012)
    return p


def palm():
    p = Prop(8)
    H = 6.2
    lean = lambda t: Vector((.5 * t * t, H * t, .22 * t * t))
    p.tube([lean(i / 18) for i in range(19)], lambda t: .2 - .07 * t + (.02 if int(t * 18) % 2 else 0) + .1 * (1 - t) ** 8, TIMBER + TURN, (.72, .62, .52), 9)
    for i in range(2, 34):  # the scars old leaves left
        t = i / 36
        c, rr = lean(t), .2 - .07 * t + .1 * (1 - t) ** 8
        p.lathe([(rr * .98, -.03), (rr * 1.13, .025), (rr * .96, .04)], 9, TIMBER, (.6, .5, .4), at=c)
    top = lean(1)
    for k in range(11):  # dead fronds hanging under the crown
        a = k * .58
        d = Vector((math.cos(a), 0, math.sin(a)))
        side = Vector((-d.z, 0, d.x))
        L = p.r.uniform(.8, 1.35)
        spine = [top + d * (.12 + .42 * t - .12 * t * t) + Vector((0, -.12 - L * t * t, 0)) for t in (i / 6 for i in range(7))]
        p.tube(spine, .012, LEAF, (.66, .5, .28), 3)
        for i in range(1, 7):
            w = .13 * (1 - i / 8)
            for s in (-1, 1):
                p.add([spine[i - 1], spine[i] + side * s * w + Vector((0, -.14, 0)), spine[i]], [(0, 1, 2)], LEAF, shade((.82, .62, .34), p.r.uniform(.7, 1.1)))
    for i in range(9):
        a = i * .72
        p.rock((math.cos(a) * .34, -.02, math.sin(a) * .34), (.17, .1, .15), (.82, .78, .7), 120 + i, 1)
    for k in range(17):
        a = k * 2.39996
        up = 1.05 - k * .095
        d = Vector((math.cos(a), 0, math.sin(a)))
        side = Vector((-d.z, 0, d.x))
        L = p.r.uniform(2.2, 2.8)
        spine = []
        for i in range(9):
            t = i / 8
            spine.append(top + d * (L * t * (1 - .2 * t)) + Vector((0, 1, 0)) * (up * L * .55 * t - 1.5 * t * t * L * .55))
        dry = max(0, k - 13) * .3
        base = tuple(np.array((.72, .92, .4)) * (1 - dry) + np.array((.95, .72, .4)) * dry)
        p.tube(spine, lambda t: .028 * (1 - t) + .004, LEAF, shade(base, .9), 3)
        for i in range(1, 27):
            t = i / 27
            j = min(7, int(t * 8))
            c = spine[j].lerp(spine[j + 1], t * 8 - j)
            w = .62 * math.sin(math.pi * min(1, t * .86 + .13)) ** .7
            for s in (-1, 1):
                tip = c + side * s * w + d * w * .5 + Vector((0, -w * (.35 + .25 * t), 0))
                m = c.lerp(tip, .45) + Vector((0, .05, 0))
                q = d * .032
                p.add([c - q, m - q, tip, m + q, c + q], [(0, 1, 3, 4), (1, 2, 3)], LEAF, shade(base, p.r.uniform(.75, 1.2)))
    for k in range(7):
        a = k * .9
        p.lathe([(.0, -.1), (.09, -.04), (.1, .04), (0, .11)], 6, PAINT, (.35, .22, .1), at=top + Vector((math.cos(a) * .17, -.17, math.sin(a) * .17)))
    return p


# --------------------------------------------------------------- furniture
def glass(p, x, y, z, k=1., full=True):
    p.lathe([(.032 * k, 0), (.005 * k, .008), (.005 * k, .075 * k), (.026 * k, .1 * k), (.03 * k, .165 * k)], 7,
            PAINT, (1, .82, .45) if full else (.85, .92, .95), at=(x, y, z))


def bottle(p, x, y, z, col, h=.3):
    p.lathe([(.038, 0), (.04, h * .55), (.014, h * .74), (.014, h * .96), (.017, h)], 7, PAINT, col, at=(x, y, z))


def cloth(p, w, d, h, col, seed):
    n = 120
    vs, fs = [], []
    for row, y in enumerate((h, h - .02, h * .55, .015)):
        out = (0, .012, .02, .03)[row]
        for i in range(n):
            t = i / n * 4
            s, f = int(t), t - int(t)
            a = [(-1, -1), (1, -1), (1, 1), (-1, 1)]
            x = a[s][0] * (1 - f) + a[(s + 1) % 4][0] * f
            z = a[s][1] * (1 - f) + a[(s + 1) % 4][1] * f
            fold = math.sin(i * 1.05 + math.sin(i * .37 + seed) * 2) * (0, 0, .5, 1)[row] * .025
            vs.append((x * (w / 2 - .05 + out + fold), y, z * (d / 2 - .05 + out + fold)))
    for r in range(3):
        for i in range(n):
            a, b = r * n + i, r * n + (i + 1) % n
            fs.append((a, b, b + n, a + n))
    fs.append(tuple(reversed(range(n))))
    p.add(vs, fs, FABRIC, col)


def banquet():
    p = Prop(11)
    cloth(p, 2.4, .9, .8, (.97, .95, .9), 0)
    p.box(-1.16, 1.16, .801, .806, -.13, .13, FABRIC, (.12, .5, .5))
    for x in (-1, -.65, .4, .75, 1.05):
        for z in (-.3, .3):
            p.lathe([(.06, 0), (.12, .012), (.125, .018), (.08, .012)], 14, PAINT, (.96, .95, .93), at=(x, .8, z))
            glass(p, x + .15, .8, z * .62)
            p.box(x - .19, x - .175, .802, .808, z - .09, z + .09, PAINT, STEEL)
    y = .806
    for size in (4, 3, 2, 1):  # champagne tower
        for i in range(size):
            for j in range(size):
                glass(p, -.12 + (i - (size - 1) / 2) * .066, y, (j - (size - 1) / 2) * .066, 1.05)
        y += .165
    p.lathe([(.09, 0), (.11, .19), (.115, .2), (.1, .19)], 12, PAINT, STEEL, at=(.98, .806, 0))
    bottle(p, .97, .87, 0, (.05, .2, .08), .3)
    bush(p, (-.85, .93, 0), (.12, .11, .12), 60, [(1, .95, .9), (.98, .6, .5)], .04)
    return p


def dj_booth():
    p = Prop(12)
    p.box(-1.6, 1.6, 0, .08, -.45, .45, PAINT, DARK)
    p.box(-1.56, 1.56, .08, 1.0, -.4, .4, PAINT, (.07, .075, .09), .02)
    p.box(-1.6, 1.6, 1.0, 1.06, -.45, .45, TIMBER, (.75, .6, .5), .012)
    for i in range(9):  # slatted front with warm light behind it
        x = -1.4 + i * .35
        for s in (-1, 1):
            p.box(x - .13, x + .13, .16, .92, s * .43 - .02, s * .43 + .02, TIMBER + TURN, (.95, .8, .62), .008)
            if i < 8:
                p.box(x + .155, x + .195, .18, .9, s * .405 - .004, s * .405 + .004, PAINT + GLOW, (1, .5, .2))
    for x in (-.78, .78):
        p.box(x - .27, x + .27, 1.06, 1.12, -.2, .2, PAINT, (.1, .1, .11), .01)
        p.lathe([(.165, 0), (.165, .018), (.05, .02), (.05, .023), (.0, .023)], 24, PAINT, (.03, .03, .03), at=(x - .05, 1.12, 0))
        p.lathe([(.05, 0), (.05, .003), (0, .003)], 14, PAINT, (.9, .35, .15), at=(x - .05, 1.143, 0))
        p.tube([(x + .2, 1.16, -.14), (x + .19, 1.165, .06), (x + .1, 1.155, .11)], .007, PAINT, STEEL, 5)
    p.box(-.27, .27, 1.06, 1.13, -.2, .2, PAINT, (.14, .14, .16), .01)
    for i in range(5):
        for j in range(3):
            p.lathe([(.016, 0), (.013, .022), (0, .022)], 6, PAINT, STEEL if j else (1, .45, .2), at=(-.2 + i * .1, 1.13, -.13 + j * .08))
        p.box(-.215 + i * .1, -.185 + i * .1, 1.13, 1.145, .1, .125, PAINT, (.85, .85, .85))
    p.box(.98 + .2, 1.5, 1.06, 1.075, -.2, .05, PAINT, STEEL)
    p.box(.98 + .2, 1.5, 1.07, 1.28, .05, .062, PAINT, (.16, .17, .19))
    p.box(1.2, 1.48, 1.09, 1.27, .046, .05, PAINT + GLOW, (.35, .25, .55))
    return p


def column():
    p = Prop(13)
    p.box(-.25, .25, 0, .14, -.25, .25, MARBLE, CREAM, .012)
    p.lathe([(.235, .14), (.245, .18), (.235, .22), (.205, .24), (.205, .27), (.225, .3), (.195, .34), (.19, 1.4), (.165, 2.86), (.185, 2.9), (.165, 2.94), (.17, 3.0), (.235, 3.1)],
            32, MARBLE, CREAM, flute=.09)
    p.box(-.25, .25, 3.1, 3.3, -.25, .25, MARBLE, CREAM, .015)
    for x in (-.2, .2):
        for z in (-.215, .215):
            p.lathe([(0, -.02), (.06, -.02), (.06, .02), (.03, .03), (0, .03)], 12, MARBLE, CREAM, at=(x, 3.05, z), rot=rot('X', 90))
    return p


def lion():
    p = Prop(14)
    p.box(-.5, .5, 0, .1, -.5, .5, MARBLE, CREAM, .015)
    p.box(-.44, .44, .1, .46, -.44, .44, ASHLAR, CREAM, .01)
    p.box(-.5, .5, .46, .56, -.5, .5, MARBLE, CREAM, .02)
    parts = [((0, .22, -.2), (.25, .23, .27)), ((0, .36, -.03), (.2, .32, .24)), ((0, .42, .1), (.2, .27, .17)),
             ((0, .64, .1), (.24, .25, .2)), ((0, .69, .2), (.145, .15, .16)), ((0, .63, .34), (.08, .07, .09)),
             ((0, .69, .35), (.035, .03, .07)), ((0, .8, .21), (.12, .06, .1)), ((0, .48, .2), (.15, .16, .1))]
    for s in (-1, 1):
        parts += [((.12 * s, .19, .22), (.065, .24, .075)), ((.12 * s, .04, .3), (.08, .05, .13)), ((.25 * s, .06, .06), (.075, .065, .22)),
                  ((.22 * s, .2, -.12), (.1, .19, .2)), ((.13 * s, .86, .1), (.05, .055, .035)), ((.055 * s, .725, .335), (.025, .02, .02))]
    parts += [((.2 + .05 * i, .05 + .012 * i * i, -.34 + .075 * i), (.045, .045, .06)) for i in range(5)]
    for i in range(16):  # locks of the mane
        a = i / 16 * math.tau
        parts.append(((math.cos(a) * .2, .64 + math.sin(a) * .22, .15), (.06, .075, .07)))
    bm = bmesh.new()
    for c, s in parts:
        bmesh.ops.create_icosphere(bm, subdivisions=3, radius=1, matrix=Matrix.Translation(c) @ Matrix.Diagonal((*s, 1)))
    out = modified(bm, [('REMESH', dict(mode='VOXEL', voxel_size=.02)), ('SMOOTH', dict(iterations=2, factor=.4)), ('DECIMATE', dict(ratio=.13))])
    p.mesh(out, MARBLE, CREAM, at=(0, .55, -.05), rot=rot('Y', 0) * .86)
    return p


def modified(bm, mods):
    me = bpy.data.meshes.new('t')
    bm.to_mesh(me)
    bm.free()
    ob = bpy.data.objects.new('t', me)
    bpy.context.scene.collection.objects.link(ob)
    for kind, opts in mods:
        m = ob.modifiers.new(kind, kind)
        for k, v in opts.items():
            setattr(m, k, v)
    out = bmesh.new()
    out.from_mesh(ob.evaluated_get(bpy.context.evaluated_depsgraph_get()).to_mesh())
    bpy.data.objects.remove(ob)
    return out


BOTTLES = [(.05, .2, .08), (.35, .14, .04), (.7, .85, .85), (.55, .06, .08), (.75, .5, .12), (.1, .25, .4), (.9, .88, .8)]


def bar():
    p = Prop(15)
    p.box(-4, 4, 0, .12, -.42, .42, PAINT, (.1, .08, .07))
    p.box(-3.94, 3.94, .12, 1.24, -.36, .36, TIMBER, (.62, .45, .33))
    p.box(-4, 4, 1.24, 1.33, -.5, .5, MARBLE, (.96, .93, .88), .02)
    for i in range(10):
        x = -3.55 + i * .789
        for s in (-1, 1):
            p.box(x - .33, x + .33, .2, 1.1, s * .37 - .02, s * .37 + .02, TIMBER + TURN, (.9, .7, .52), .012)
            p.box(x - .24, x + .24, .3, 1.0, s * .385 - .02, s * .385 + .02, TIMBER, (.72, .53, .38), .012)
    p.tube([(-3.95, .2, .5), (3.95, .2, .5)], .025, PAINT, GOLD, 8)
    r = p.r
    for _ in range(16):
        glass(p, r.uniform(-3.8, 3.8), 1.33, r.uniform(-.4, .4), 1.1, r.random() < .6)
    for _ in range(6):
        bottle(p, r.uniform(-3.8, 3.8), 1.33, r.uniform(-.2, .3), BOTTLES[r.randrange(7)])
    p.lathe([(.12, 0), (.16, .16), (.17, .17), (.15, .15), (.1, .12)], 16, PAINT, STEEL, at=(1.2, 1.33, 0))
    for x in (-2.1, 2.7):  # bowl of lemons
        p.lathe([(.06, 0), (.16, .07), (.17, .08), (.14, .06)], 14, PAINT, (.85, .85, .8), at=(x, 1.33, .1))
        for i in range(5):
            p.lathe([(0, -.04), (.034, -.012), (.034, .012), (0, .04)], 6, PAINT, (.98, .78, .12), at=(x + math.cos(i * 1.26) * .07, 1.42, .1 + math.sin(i * 1.26) * .07), rot=rot('Z', 80))
    return p


def back_bar():
    p = Prop(16)
    p.box(-3, 3, 0, .9, -.24, .24, TIMBER, (.62, .45, .33), .01)
    p.box(-3, 3, .9, .95, -.25, .25, MARBLE, (.96, .93, .88), .01)
    p.box(-3, 3, .95, 2.3, -.05, .05, TIMBER, (.5, .36, .27))
    p.box(-3, 3, 2.3, 2.4, -.25, .25, TIMBER, (.8, .6, .44), .015)
    for x in (-2.95, -1, 1, 2.95):
        p.box(x - .05, x + .05, .95, 2.3, -.22, .22, TIMBER + TURN, (.8, .6, .44), .01)
    for y in (1.42, 1.86):
        p.box(-2.9, 2.9, y, y + .035, -.2, .2, TIMBER, (.85, .65, .48))
    r = p.r
    for y in (.95, 1.455, 1.895):
        for s in (-1, 1):
            x = -2.82
            while x < 2.84:
                if min(abs(x - 1), abs(x + 1)) > .1:
                    bottle(p, x, y, s * r.uniform(.1, .15), BOTTLES[r.randrange(7)], r.uniform(.22, .34))
                x += r.uniform(.16, .34)
    for i in range(5):
        for s in (-1, 1):
            p.box(-2.85 + i * 1.18, -1.85 + i * 1.18, .1, .8, s * .24 - .012, s * .24 + .012, TIMBER + TURN, (.88, .68, .5), .008)
    return p


def lounger():
    p = Prop(17)  # 0.75 wide, 1.9 long, head at -z
    for x in (-.34, .34):
        p.box(x - .025, x + .025, .14, .19, -.95, .95, TIMBER, (.9, .72, .55), .006)
        for z in (-.8, .8):
            p.box(x - .025, x + .025, 0, .15, z - .03, z + .03, TIMBER + TURN, (.9, .72, .55))
    for i in range(16):
        z = -.88 + i * .117
        p.box(-.33, .33, .185, .2, z - .04, z + .04, TIMBER, (.95, .78, .6))
    for z0, z1, y in ((-.93, -.32, .02), (-.3, .3, 0), (.32, .93, 0)):
        p.box(-.33, .33, .2, .29 + y, z0, z1, FABRIC, (.93, .9, .84), .035)
    p.box(-.22, .22, .3, .37, -.9, -.66, FABRIC, (.1, .52, .52), .03)
    p.box(-.34, .1, .285, .3, .45, .8, FABRIC, (.98, .5, .35), .006, rot=rot('Y', 8))
    return p


def parasol():
    p = Prop(18)
    p.lathe([(.26, 0), (.26, .05), (.06, .09), (.03, .11)], 16, CONC, (.8, .78, .75))
    p.tube([(0, .05, 0), (0, 2.75, 0)], .024, TIMBER + TURN, (.9, .72, .55), 8)
    n = 8
    cols = [(.96, .93, .86), (.1, .52, .52)]
    for i in range(n):
        a, b = i / n * math.tau, (i + 1) / n * math.tau
        vs = [(0, 2.72, 0)]
        for t in (.5, 1):
            for q in (a, (a + b) / 2, b):
                sag = 1 if q != (a + b) / 2 else .955
                vs.append((math.cos(q) * 1.45 * t * sag, 2.72 - .5 * t ** 1.4 - (.03 if sag < 1 else 0), math.sin(q) * 1.45 * t * sag))
        for q in (a, (a + b) / 2, b):
            sag = 1 if q != (a + b) / 2 else .955
            vs.append((math.cos(q) * 1.46 * sag, 2.05 - (.03 if sag < 1 else 0), math.sin(q) * 1.46 * sag))
        fs = [(0, 2, 1), (0, 3, 2), (1, 2, 5, 4), (2, 3, 6, 5), (4, 5, 8, 7), (5, 6, 9, 8)]
        p.add(vs, fs, FABRIC, cols[i % 2])
        p.tube([(0, 2.66, 0), (math.cos(a) * 1.44, 2.2, math.sin(a) * 1.44)], .009, TIMBER, (.9, .72, .55), 4)
    return p


# -------------------------------------------------------------------- cars
def car():
    """A sixties coupe, nose towards +x, that has had a very bad day."""
    p = Prop(19)
    st = [(-2.24, .74, .46, .8), (-2.16, .84, .36, .92), (-1.8, .895, .29, 1.0), (-1.1, .915, .25, .985), (-.3, .92, .23, .95), (.5, .92, .23, .935),
          (1.2, .905, .25, .92), (1.8, .885, .29, .885), (2.12, .84, .36, .82), (2.24, .74, .45, .72)]

    def at(x):
        for a, b in zip(st, st[1:]):
            if x <= b[0]:
                t = (x - a[0]) / (b[0] - a[0])
                t = t if a[0] in (-2.24, 2.12) else t * t * (3 - 2 * t)
                return [a[i] + (b[i] - a[i]) * t for i in range(1, 4)]
        return list(st[-1][1:])

    def ring(x, k, grow=0.):
        w, lo, hi = at(x)
        a = k * math.tau
        c, s = math.cos(a), math.sin(a)
        n = 2 / 4.2
        z = math.copysign(abs(c) ** n, c) * (w + grow)
        y = (lo + hi) / 2 + math.copysign(abs(s) ** n, s) * ((hi - lo) / 2 + grow)
        t = (y - lo) / (hi - lo)
        z *= 1 - .1 * max(0, t - .45) ** 1.3 - .05 * max(0, .3 - t)
        dent = 0
        if x > 1.5 and z > 0:  # it hit something, front left
            dent = (x - 1.5) * (z / .9) * (.2 + noise.noise(Vector((x * 4, y * 5, z * 4))) * .18)
        return (x - dent, y - dent * .15, z - dent * .55)

    N = 40
    xs = [-2.24, -2.2, -2.14, -2.0] + [-1.85 + i * .14 for i in range(27)] + [1.92, 2.02, 2.12, 2.19, 2.24]
    bm = bmesh.new()
    rows = [[bm.verts.new(ring(x, (k + .5) / N)) for k in range(N)] for x in xs]
    for a, b in zip(rows, rows[1:]):
        for k in range(N):
            bm.faces.new((a[k], a[(k + 1) % N], b[(k + 1) % N], b[k]))
    bm.faces.new(rows[0][::-1])
    bm.faces.new(rows[-1])
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces[:])
    WHEELS = [(-1.38, 1), (-1.38, -1), (1.36, 1), (1.36, -1)]
    cut = bmesh.new()
    for x, s in WHEELS:
        bmesh.ops.create_cone(cut, cap_ends=True, segments=24, radius1=.4, radius2=.4, depth=.62, matrix=Matrix.Translation((x, .34, s * .9)))
    cme = bpy.data.meshes.new('cut')
    cut.to_mesh(cme)
    cob = bpy.data.objects.new('cut', cme)
    bpy.context.scene.collection.objects.link(cob)
    body = modified(bm, [('BOOLEAN', dict(operation='DIFFERENCE', object=cob, solver='EXACT'))])
    bpy.data.objects.remove(cob)
    surf, col = [], []
    for f in body.faces:
        c = f.calc_center_median()
        arch = any(abs(math.hypot(c.x - x, c.y - .34) - .4) < .03 and abs(f.normal.z) < .5 for x, _ in WHEELS) or (abs(c.z) < .62 and c.y < .74 and abs(f.normal.z) > .9)
        rust = max(0, .52 - c.y) * 2.2 + noise.noise(c * 3) * .5
        surf.append(PAINT)
        col.append(DARK if arch or c.y < .27 else ((.45, .24, .13) if rust > .55 else shade(WHITE, 1 - max(0, rust) * .3)))
    body.verts.index_update()
    vs = [v.co.copy() for v in body.verts]
    fs = [[v.index for v in f.verts] for f in body.faces]
    paint = [i for i, c in enumerate(col) if c != DARK and c != (.45, .24, .13)]
    rest = [i for i in range(len(fs)) if i not in set(paint)]
    p.add(vs, [fs[i] for i in paint], PAINT, [col[i] for i in paint], tint=True)
    p.add(vs, [fs[i] for i in rest], PAINT, [col[i] for i in rest])
    body.free()

    # cabin: rounded rings stacked upwards, glass between the pillars
    lev = [(.9, -1.32, .98, .8), (.97, -1.25, .88, .79), (1.02, -1.18, .8, .775), (1.34, -.72, .22, .655), (1.38, -.66, .14, .64), (1.43, -.5, -.02, .55), (1.45, -.36, -.16, .4)]
    M = 48
    vs, fs, looks = [], [], []
    for y, a, b, w in lev:
        for k in range(M):
            t = (k + .5) / M * math.tau
            c, s = math.cos(t), math.sin(t)
            q = 2 / 5
            vs.append(((a + b) / 2 + math.copysign(abs(c) ** q, c) * (b - a) / 2, y + .02 * (1 - abs(s)) * (y > 1.4), math.copysign(abs(s) ** q, s) * w))
    for j in range(len(lev) - 1):
        for k in range(M):
            a, b = j * M + k, j * M + (k + 1) % M
            fs.append((a, a + M, b + M, b))
            t = ((k + 1) % M) / M * 360
            pillar = any(abs((t - d + 180) % 360 - 180) < 5 for d in (45, 135, 225, 315)) or any(abs((t - d + 180) % 360 - 180) < 3.5 for d in (100, 260))
            looks.append(j == 2 and not pillar)
    fs.append(tuple(reversed(range(len(vs) - M, len(vs)))))
    looks.append(False)
    g = [f for f, l in zip(fs, looks) if l]
    smash = [(.05, .065, .075) if p.r.random() > .12 else (.5, .56, .58) for _ in g]
    p.add(vs, g, PAINT, smash)
    p.add(vs, [f for f, l in zip(fs, looks) if not l], PAINT, WHITE, tint=True)

    for n, (x, s) in enumerate(WHEELS):
        flat = n == 2
        at0 = (x, .335 - (.04 if flat else 0), s * .79)
        r = rot('X', 90 * s)
        if flat:
            r = rot('Y', 22) @ r
        p.lathe([(.2, -.11), (.3, -.11), (.33, -.08), (.335, 0), (.33, .08), (.3, .11), (.21, .11), (.2, .07)], 22, PAINT, (.045, .045, .05), at=at0, rot=r)
        p.lathe([(.205, .07), (.19, .095), (.15, .075), (.07, .09), (.05, .12), (0, .125)], 14, PAINT, STEEL, at=at0, rot=r)
    for x in (-.98, .5):  # door gaps
        for s in (0, 1):
            p.tube([ring(x, k / 14 if s else .5 - k / 14, .001) for k in [i * .235 - .6 for i in range(9)]], .006, PAINT, DARK, 4)
    for s in (0, 1):
        p.tube([ring(-2.05 + i * .2, .058 if s else .442, .004) for i in range(20)], .009, PAINT, STEEL, 4)
        p.box(.02, .16, .765, .79, (.9 if s else -.92), (.92 if s else -.9), PAINT, STEEL, .005)
    for x, y in ((2.2, .43), (-2.22, .5)):
        c = 1 if x > 0 else -1
        pts = [(x - c * .3, y, -.93), (x - c * .02, y, -.84), (x + c * .03, y, -.4), (x + c * .035, y, 0), (x + c * .03, y, .4), (x - c * .12, y - .03, .8), (x - c * .4, y - .05, .9)]
        p.tube(pts, .045, PAINT, STEEL, 8)
    p.box(2.17, 2.25, .5, .66, -.46, .4, PAINT, DARK)
    for i in range(7):
        p.box(2.2, 2.262, .52 + i * .021, .528 + i * .021, -.44, .36, PAINT, STEEL)
    for z, ok in ((-.62, True), (.52, False)):
        x = 2.17 if ok else 2.03
        p.lathe([(.1, -.03), (.105, .02), (.085, .03)], 16, PAINT, STEEL, at=(x, .62, z), rot=rot('Z', -90))
        p.lathe([(.083, .024), (.05, .045), (0, .05)], 14, PAINT, (.95, .95, .88) if ok else (.12, .12, .12), at=(x, .62, z), rot=rot('Z', -90))
    for z in (-.6, .6):
        p.box(-2.27, -2.2, .62, .74, z - .15, z + .15, PAINT, (.55, .04, .03), .012)
    p.box(-2.262, -2.24, .54, .66, -.2, .2, PAINT, (.93, .93, .88))
    p.tube([(.75, .99, -.6), (.42, 1.2, -.2)], .007, PAINT, DARK, 4)
    p.tube([(.76, .99, -.05), (.44, 1.2, .3)], .007, PAINT, DARK, 4)
    for s in (-1, 1):
        p.box(.52, .62, .98, 1.06, s * .86 - .05, s * .86 + .05, PAINT, STEEL, .015)
    return p


# ------------------------------------------------------------ world pieces
def sides(p, fn):
    """Build a piece twice, west and east."""
    for s in (-1, 1):
        fn(s)


def wire(p, a, b, sag, lit=True):
    a, b = Vector(a), Vector(b)
    n = max(6, int((b - a).length / .5))
    pts = [a.lerp(b, i / n) - Vector((0, sag * 4 * (i / n) * (1 - i / n), 0)) for i in range(n + 1)]
    p.tube(pts, .008, PAINT, DARK, 3)
    for i, q in enumerate(pts[1:-1]):
        p.lathe([(.013, 0), (.013, -.035)], 5, PAINT, DARK, at=q)
        p.lathe([(.012, -.035), (.036, -.075), (.03, -.105), (0, -.12)], 7, PAINT + (GLOW if lit else 0), (1, .66, .32) if lit else (.2, .18, .16), at=q)


def party():
    p = Prop(21)
    Z = -4.0
    def side(s):
        for x in (4.6, 8.0):
            estate.lantern(p, front, s * x, 2.3)
        estate.lantern(p, front, s * 1.1, 5.5)
        wire(p, (s * 6.95, 3.42, -.5), (s * 11.2, 3.0, 6.0), .35)
        wire(p, (s * 6.95, 3.42, -.5), (0, 3.42, -.5), .22)
        wire(p, (s * 11.2, 3.0, 13), (s * 14.1, 2.6, 18), .3)
        # climbing roses either side of the terrace doors
        for _ in range(420):
            t = p.r.random()
            x = 7.75 + p.r.gauss(0, .16 + .32 * t)
            y = t ** .8 * 3.2
            if 7.05 < x < 8.7 and not (abs(x - 8.0) < .16 and abs(y - 2.3) < .25):
                bloom = p.r.random() < .13 and y > .8
                p.leaf((s * x, y, Z + p.r.uniform(.02, .11)), (0, .1, 1), .06 if bloom else .075,
                       (.93, .3, .42) if bloom else shade(GREENS[p.r.randrange(4)], p.r.uniform(.75, 1.25)), PAINT if bloom else LEAF, 1.1 if bloom else 1.7)
    import estate
    front = estate.Face(('wall', -13, 13, 0, 7.1, Z - .5, Z), 1)
    sides(p, side)
    r = p.r
    # what a good party leaves on the floor
    fun = [(.98, .75, .2), (.95, .3, .38), (.12, .6, .6), (.95, .93, .9), (.95, .55, .2)]
    for _ in range(620):
        x, z = r.gauss(0, 5), r.uniform(-3.4, 3.8)
        if abs(x) > 12.6:
            continue
        a = r.random() * 3.2
        c, s = math.cos(a) * .014, math.sin(a) * .014
        p.add([(x - c, .008, z - s), (x + s, .012, z - c), (x + c, .009, z + s), (x - s, .014, z + c)], [(0, 1, 2, 3)], PAINT, fun[r.randrange(5)], up=True)
    for _ in range(9):
        x, z, a = r.uniform(-8.6, 8.6), r.uniform(-.2, 3.5), r.random() * 6
        q = [(math.cos(a + k * math.pi / 2) * .13, .012 + r.random() * .04, math.sin(a + k * math.pi / 2) * .13) for k in range(4)]
        p.add([(x + b[0], b[1], z + b[2]) for b in q] + [(x, .05, z)], [(0, 4, 1), (1, 4, 2), (2, 4, 3), (3, 4, 0)], FABRIC, (.97, .95, .92), up=True)
    for x, z, a in ((-3.6, 2.9, 20), (5.2, 3.1, 200), (2.2, -2.2, 80), (-8.9, -.4, 140)):
        p.lathe([(.032, 0), (.005, .008), (.005, .075), (.026, .1), (.03, .165)], 7, PAINT, (.85, .92, .95), at=(x, .03, z), rot=rot('Y', a) @ rot('Z', 86))
    for s in (-1, 1):  # wet feet, pool to lounger
        x, z = s * 8.35, 9.6
        for k in range(17):
            t = k / 16
            x, z = s * (8.35 + 3.0 * t), 9.6 - 5.6 * t + math.sin(t * 5) * .25
            d = Vector((s * 3.0, 0, -5.6)).normalized()
            e = Vector((-d.z, 0, d.x)) * (.09 if k % 2 else -.09)
            dry = .7 + t * .26
            for off, rx, rz in ((.05, .045, .075), (-.075, .032, .04)):
                pts = []
                for i in range(9):
                    a = i / 9 * math.tau
                    v = Vector((x, .006, z)) + e + d * (off + math.cos(a) * rz) + Vector((-d.z, 0, d.x)) * math.sin(a) * rx
                    pts.append(v)
                p.add(pts, [tuple(range(9))], PAVING, (dry, dry, dry), up=True)
    # pool edge
    for x0, x1, z0, z1 in ((-8.32, 8.32, 3.68, 4.03), (-8.32, -7.97, 4.03, 14), (7.97, 8.32, 4.03, 14)):
        L = max(x1 - x0, z1 - z0)
        n = round(L / .8)
        for i in range(n):
            a, b = i / n, (i + 1) / n
            q = (x0 + (x1 - x0) * a + .004, x0 + (x1 - x0) * b - .004, z0, z1) if x1 - x0 > z1 - z0 else (x0, x1, z0 + (z1 - z0) * a + .004, z0 + (z1 - z0) * b - .004)
            p.box(q[0], q[1], -.02, .035, q[2], q[3], MARBLE, shade(CREAM, r.uniform(.93, 1.05)), .014)
    for s in (-1, 1):
        for z in (5.0, 5.5):
            p.tube([(s * 8.42, .03, z), (s * 8.42, .62, z), (s * 8.34, .8, z), (s * 8.12, .86, z), (s * 7.94, .76, z), (s * 7.9, .5, z), (s * 7.9, -2.3, z)], .021, PAINT, STEEL, 8)
        for y in (-.35, -.75, -1.15, -1.55, -1.95):
            p.box(s * 7.9 - .05, s * 7.9 + .05, y, y + .025, 5.0, 5.5, PAINT, STEEL, .006)
    # a lost beach ball and two rubber rings, dry side
    for (x, z), c in (((9.4, 12.4), (.98, .5, .35)), ((-9.3, 13.2), (.1, .55, .55))):
        ringp = [(math.cos(i / 20 * math.tau) * .36, 0, math.sin(i / 20 * math.tau) * .36) for i in range(21)]
        n0 = len(p.f)
        p.tube([(x + q[0], .1, z + q[2]) for q in ringp], .095, PAINT, c, 9)
        for i in range(n0, len(p.f) - 2):
            if ((i - n0) // 9) % 5 < 2:
                p.look[i] = (PAINT, (.96, .94, .9), False)
    return p


def always():
    """Small stones, fallen leaves and weeds that survive anything."""
    p = Prop(22)
    r = p.r
    for _ in range(420):
        s = r.choice((-1, 1))
        k = r.random()
        if k < .4:
            x, z = s * r.uniform(13.0, 13.35), r.uniform(-4, 15.4)
        elif k < .7:
            x, z = s * r.uniform(8.6, 27), r.uniform(15.4, 16.2)
        else:
            x, z = s * r.uniform(1, 27), r.uniform(16, 21.3)
        if 11 < abs(x) < 17.2 and 5.8 < z < 13.2:
            continue
        d = r.uniform(.02, .07) * (1.5 if r.random() < .1 else 1)
        p.rock((x, -.01, z), (d * r.uniform(1, 1.6), d * .8, d * r.uniform(.9, 1.3)), shade((.92, .86, .78), r.uniform(.6, 1.1)), r.random() * 30, 1)
    for _ in range(260):
        s = r.choice((-1, 1))
        x, z = (s * r.uniform(8.6, 20), r.uniform(.4, 5.6)) if r.random() < .5 else (s * r.uniform(12.6, 24), r.uniform(12.8, 17))
        a = r.random() * 6
        L, w = r.uniform(.03, .055), r.uniform(.015, .025)
        d, e = Vector((math.cos(a), 0, math.sin(a))), Vector((-math.sin(a), 0, math.cos(a)))
        c = Vector((x, .012, z))
        p.add([c - d * L, c + e * w + Vector((0, .014, 0)), c + d * L, c - e * w + Vector((0, .01, 0))], [(0, 1, 2, 3)], LEAF,
              [(1, .72, .3), (.95, .5, .22), (.85, .85, .4)][r.randrange(3)], up=True)
    return p


def ruin():
    """The same terrace a second later."""
    p = Prop(23)
    r = p.r

    def shard(x, y, z, s, surf, c, flat=.18):
        n = r.randrange(4, 7)
        pts = sorted(r.random() * math.tau for _ in range(n))
        vs = [(math.cos(a) * s * r.uniform(.6, 1), 0, math.sin(a) * s * r.uniform(.6, 1)) for a in pts]
        vs += [(v[0] * .92, s * flat, v[2] * .92) for v in vs]
        fs = [tuple(range(n)), tuple(reversed(range(n, 2 * n)))] + [(i, i + n, (i + 1) % n + n, (i + 1) % n) for i in range(n)]
        m = rot('Y', r.random() * 360)
        if y > .3:
            m = m @ rot('X', r.uniform(-70, 70)) @ rot('Z', r.uniform(-70, 70))
        else:
            m = m @ rot('X', r.uniform(-9, 9))
        p.add(vs, fs, surf, c, at=(x, y, z), rot=m)

    kinds = [(TILE, WHITE), (ASHLAR, CREAM), (MARBLE, CREAM), (CONC, (.8, .74, .66)), (TILE, WHITE)]
    for _ in range(330):  # lying about, thicker near the crater
        a, d = r.uniform(0, math.pi), 7.5 + abs(r.gauss(0, 7))
        x, z = math.cos(a) * d, -11 + math.sin(a) * d
        if abs(x) > 19 or z < -3.8 or z > 15 or (abs(x) < 8.3 and z > 3.8) or (11 < abs(x) < 17 and 6 < z < 13):
            continue
        k = kinds[r.randrange(5)]
        shard(x, .01, z, r.choice((.05, .07, .1, .16)) * r.uniform(.8, 1.3), k[0], k[1])
    for _ in range(150):  # and still on its way
        a, d = r.uniform(.15, math.pi - .15), r.uniform(8, 21)
        x, z = math.cos(a) * d, -11 + math.sin(a) * d
        y = r.uniform(2.1, 6.5) if z > -3.6 else r.uniform(4.5, 7)
        if abs(x) > 18 or z < -4:
            continue
        k = kinds[r.randrange(5)]
        shard(x, y, z, r.uniform(.05, .2), k[0], k[1])
    for _ in range(26):  # plates, glasses and forks in the air
        x, y, z = r.uniform(-9, 9), r.uniform(1.95, 3.4), r.uniform(-2, 3.6)
        m = rot('Y', r.random() * 360) @ rot('X', r.uniform(-90, 90))
        k = r.random()
        if k < .4:
            p.lathe([(.06, 0), (.12, .012), (.125, .018), (.08, .012)], 14, PAINT, (.9, .88, .84), at=(x, y, z), rot=m)
        elif k < .75:
            p.lathe([(.032, 0), (.005, .008), (.005, .075), (.026, .1), (.03, .165)], 7, PAINT, (.85, .8, .7), at=(x, y, z), rot=m)
        else:
            p.tube([m @ Vector(q) + Vector((x, y, z)) for q in ((0, 0, -.09), (.01, 0, 0), (.0, .02, .06), (.01, .05, .09))], .006, PAINT, STEEL, 4)
    for _ in range(5):  # champagne, stretched into ribbons
        x, y, z = r.uniform(-7, 7), r.uniform(1.9, 2.6), r.uniform(-1, 3)
        path = [(x + i * .07, y + math.sin(i * .6) * .05 + i * .035 - i * i * .003, z + i * .05 + math.sin(i * .9) * .03) for i in range(12)]
        p.tube(path, lambda t: .018 * math.sin(math.pi * min(1, t + .06)) + .002, PAINT, (1, .74, .3), 5)

    def side(s):
        # what is left of the string lights
        for a, z0, L in ((11.2, 6.0, 1.4), (11.2, 13.0, 1.1)):
            wire(p, (s * a, 3.0, z0), (s * (a - .3), 3.0 - L, z0 + .5), .05, False)
        for x0, x1, z0, z1 in ((7.97, 8.32, 4.03, 14),):
            n = 12
            for i in range(n):
                if r.random() < .24:
                    continue
                a, b = z0 + (z1 - z0) * i / n, z0 + (z1 - z0) * (i + 1) / n
                q = (x0, x1) if s > 0 else (-x1, -x0)
                p.box(q[0], q[1], -.02, .035, a + .004, b - .004, MARBLE, shade(CREAM, .85), .014, rot=rot('Y', r.uniform(-1.6, 1.6)) @ rot('Z', r.uniform(-1.5, 1.5)))
    sides(p, side)
    return p


def rock_unit(seed):
    """A unit boulder: bedding lines, a crack or two, moss where the rain sits."""
    p = Prop(seed)
    bm = bmesh.new()
    bmesh.ops.create_icosphere(bm, subdivisions=4, radius=1)
    off = Vector((seed * 3.7, seed * 1.3, seed * 5.1))
    for v in bm.verts:
        n = v.co.copy()
        q = Vector([math.copysign(abs(c) ** .62, c) for c in n])
        q *= .92 + noise.noise(n * 1.1 + off) * .28 + noise.noise(n * 2.6 + off) * .13 + noise.noise(n * 6 + off) * .045
        band = math.sin(q.y * 13 + noise.noise(n * 1.7 + off) * 3.5)
        k = 1 + band * .035
        if abs(noise.noise(n * 1.9 - off)) < .045:
            k -= .06
        q = Vector((q.x * k, q.y, q.z * k))
        q = Vector([max(-1, min(1, c)) for c in q])
        v.co = Vector((q.x * .5, (q.y + 1) * .5, q.z * .5))
    bm.normal_update()
    cols = []
    for f in bm.faces:
        c = f.calc_center_median()
        if f.normal.y > .5 and noise.noise(c * 4.5 + off) > .06:
            cols.append(shade((.55, .7, .34), .85 + noise.noise(c * 14) * .4))
        else:
            cols.append(shade(WHITE, .9 + math.sin(c.y * 26 + noise.noise(c * 3 + off) * 3) * .07 + noise.noise(c * 9) * .08))
    bm.verts.index_update()
    p.add([v.co.copy() for v in bm.verts], [[v.index for v in f.verts] for f in bm.faces], ROCK, cols)
    bm.free()
    return p


# ----------------------------------------------------------------- packing
def finish(p, ground=True, floor=0.):
    """Triangles, smooth or sharp normals, and corner shadows baked into colour."""
    me = bpy.data.meshes.new('m')
    me.from_pydata([tuple(v) for v in p.v], [], p.f)
    me.validate(clean_customdata=False)
    assert len(me.polygons) == len(p.f), 'a face was dropped'
    me.shade_smooth()
    me.set_sharp_from_angle(angle=math.radians(38))
    me.calc_loop_triangles()
    nor = np.empty(len(me.loops) * 3, np.float32)
    me.corner_normals.foreach_get('vector', nor)
    nor = nor.reshape(-1, 3)
    co = np.array([tuple(v) for v in p.v], np.float32)
    lv = np.empty(len(me.loops), np.int32)
    me.loops.foreach_get('vertex_index', lv)
    tri = np.empty(len(me.loop_triangles) * 3, np.int32)
    me.loop_triangles.foreach_get('loops', tri)
    poly = np.empty(len(me.loops), np.int32)
    for q in me.polygons:
        poly[q.loop_start:q.loop_start + q.loop_total] = q.index
    # small things go last, so a slow machine can leave them off
    later = np.array(p.fine)[poly[tri[::3]]]
    order = np.argsort(later, kind='stable')
    tri = tri.reshape(-1, 3)[order].reshape(-1)
    base = int((~later).sum()) * 3
    surf = np.array([l[0] for l in p.look], np.uint8)[poly]
    col = np.array([c for l, f in zip(p.look, p.f) for c in (l[1] if isinstance(l[1], list) else [l[1]] * len(f))], np.float32)
    tint = np.array([l[2] for l in p.look])[poly]
    key = np.concatenate([np.round(co[lv] * 1000), np.round(nor * 127), np.round(np.clip(col, 0, 1) * 255), surf[:, None], tint[:, None]], 1).astype(np.int32)
    uniq, inv = np.unique(key, axis=0, return_inverse=True)
    inv = inv.reshape(-1)
    tree = BVHTree.FromPolygons([tuple(v) for v in co], p.f, epsilon=0)
    R = random.Random(4)
    dirs = []
    for k in range(20):
        y = 1 - (k + .5) / 20
        a = k * 2.39996
        q = math.sqrt(1 - y * y)
        dirs.append(Vector((math.cos(a) * q, y, math.sin(a) * q)))
    ao = np.ones(len(uniq), np.float32)
    for i, u in enumerate(uniq):
        if u[9] & GLOW:
            continue
        n = Vector((u[3] / 127, u[4] / 127, u[5] / 127)).normalized()
        o = Vector((u[0] / 1000, u[1] / 1000, u[2] / 1000)) + n * .004
        turn = Vector((0, 1, 0)).rotation_difference(n)
        hit = tot = 0
        for d in dirs:
            w = turn @ d
            tot += d.y
            q = tree.ray_cast(o, w, .45)
            if q[0] is not None:
                hit += d.y * (1 - q[3] / .45 * .7)
            elif ground and w.y < 0 and -o.y / w.y < .45:
                hit += d.y * .55
        ao[i] = max(floor, 1 - .85 * hit / tot)
    c = np.clip(uniq[:, 6:9] * ao[:, None], 0, 255)
    bpy.data.meshes.remove(me)
    # millimetres in 16 bits reach 32 m each way, so measure from the middle of the piece
    mid = np.round((uniq[:, :3].min(0) + uniq[:, :3].max(0)) / 2000).astype(np.int64)
    off = uniq[:, :3] - mid * 1000
    unit = max(1, int(math.ceil(np.abs(off).max() / 32000)))
    return dict(at=[unit, *mid.tolist()], pos=np.round(off / unit).astype('<i2'), nor=uniq[:, 3:6].astype('i1'), col=np.concatenate([c, uniq[:, 10:11] * 255], 1).astype('u1'),
                surf=uniq[:, 9].astype('u1'), idx=inv[tri].astype('<u4'), base=base)


KIT = dict(planter=planter, hedge=hedge, palm=palm, banquet=banquet, booth=dj_booth, column=column, lion=lion, bar=bar, backbar=back_bar,
           lounger=lounger, parasol=parasol, car=car, party=party, always=always, ruin=ruin,
           rock0=lambda: rock_unit(1), rock1=lambda: rock_unit(2), rock2=lambda: rock_unit(6))


def main(out):
    sys.path.insert(0, str(Path(__file__).parent))
    import cars
    import obstacles
    import shapes
    import vehicles
    shapes.add(globals())
    cars.add(globals())
    KIT.update(cars.KIT)
    obstacles.add(globals(), KIT)
    vehicles.add(obstacles, globals())
    import ruins
    ruins.add(obstacles, globals())
    for i, seed in enumerate((1, 2, 6)):
        KIT[f'rock{i}'] = lambda seed=seed: ruins.rock_unit(seed)
    import garden
    garden.add(obstacles, globals())
    import indoors
    indoors.add(obstacles, globals())
    import estate
    built_in = estate.add(globals())
    import scatter
    strewn = scatter.add(globals())
    built = {}
    import details
    for name, make in KIT.items():
        p = make()
        if name in details.ESTATE and name not in cars.KIT:
            details.ESTATE[name](p)
        m = finish(p, floor=getattr(p, 'floor', 0.))
        assert len(m['pos']) <= 65535, f'{name} has too many corners'
        built[name] = (m, getattr(p, 'origin', []))
        print(f"{name:30s} {len(m['pos']):6d} corners {len(m['idx']) // 3:6d} triangles", flush=True)
    # a few files, so that none outgrows what the host will take
    out = Path(out)
    rolling = set(cars.KIT) | {'o:' + n for n in vehicles.BUILD}
    inside = {'o:' + n for n in (*indoors.BUILD, *indoors.EXTRA)}
    pack(out, {k: v for k, v in built.items() if not k.startswith('o:') and k not in rolling | built_in | strewn})
    pack(out.with_name('arch.bin'), {k: v for k, v in built.items() if k in built_in})
    pack(out.with_name('scatter.bin'), {k: v for k, v in built.items() if k in strewn})
    pack(out.with_name('indoors.bin'), {k: v for k, v in built.items() if k in inside})
    pack(out.with_name('obstacles.bin'), {k: v for k, v in built.items() if k.startswith('o:') and k not in rolling | inside})
    pack(out.with_name('vehicles.bin'), {k: v for k, v in built.items() if k in rolling})


def pack(out, built):
    head, parts, v0, n = {}, [], 0, 0
    for name, (m, origin) in built.items():
        V, I = len(m['pos']), len(m['idx'])
        head[name] = [v0, V, n, I, m['base'], *origin]
        v0 += V
        n += I
        parts.append(m)
    cat = lambda k: np.concatenate([m[k] for m in parts]).tobytes()
    where = {name: m['at'] for name, (m, _) in built.items()}
    h = json.dumps(dict(corners=v0, indices=n, props=head, at=where)).encode()
    h += b' ' * (-(len(h) + 4) % 4)
    out.parent.mkdir(parents=True, exist_ok=True)
    idx = np.concatenate([m['idx'] for m in parts]).astype('<u2').tobytes()
    # deflated: the loader opens it with DecompressionStream
    out.write_bytes(zlib.compress(struct.pack('<I', len(h)) + h + cat('pos') + idx + cat('nor') + cat('col') + cat('surf'), 9))
    print(f'{out.name}: {out.stat().st_size // 1024} KB, {n // 3} triangles')


main(sys.argv[sys.argv.index('--') + 1])
