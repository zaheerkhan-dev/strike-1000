"""The small things all round the map, and the country beyond its walls.

Flat or ankle-high inside the play area, so none of it needs collision.
"""
import math

import bmesh
from mathutils import Vector, noise

import details
import ruins
import shapes as S
import vehicles
from estate import Parts

SEA_Y = -2.72
BEACH = -2.6
#: openings in the ground: pool, stairwells, the drain
HOLES = [(-8, 8, 4, 14), (-11, -6.85, -6.9, -4.9), (6.85, 11, -6.9, -4.9), (-16.4, -14.4, 7.5, 11.65), (14.4, 16.4, 7.5, 11.65), (-9, -8, 8, 10), (8, 9, 8, 10)]
#: buildings
ROOMS = [(-13, 13, -22, -4), (-27.5, -19, -11.5, 2), (19, 27.5, -11.5, 2), (-17, -11, 6, 13), (11, 17, 6, 13)]


def free(x, z, pad=.1):
    return not any(a - pad < x < b + pad and c - pad < z < d + pad for a, b, c, d in HOLES + ROOMS)


def small(p, on=True):
    p.small = on


def flat(p, pts, y, surf, col):
    p.add([(x, y, z) for x, z in pts], [tuple(range(len(pts)))], surf, col, up=True)


def strip(p, x0, x1, z0, z1, y, surf, col):
    flat(p, [(x0, z0), (x1, z0), (x1, z1), (x0, z1)], y, surf, col)


def leafs(p, x, z, spread, n, y=0.):
    for _ in range(n):
        a, L = p.r.uniform(0, math.tau), p.r.uniform(.028, .058)
        d, e = Vector((math.cos(a), 0, math.sin(a))), Vector((-math.sin(a), 0, math.cos(a)))
        c = Vector((x + p.r.gauss(0, spread), y + .012, z + p.r.gauss(0, spread)))
        if not free(c.x, c.z):
            continue
        col = [(1, .72, .3), (.95, .5, .22), (.85, .85, .4), (.75, .35, .18)][p.r.randrange(4)]
        p.add([c - d * L, c + e * L * .5 + Vector((0, .012, 0)), c + d * L, c - e * L * .5 + Vector((0, .008, 0))], [(0, 1, 2, 3)], LEAF, col, up=True)


def cone(p, x, z, lying=None):
    orange = (.98, .4, .05)
    turn = None if lying is None else rot('Y', lying) @ rot('Z', 96)
    at = (x, 0 if lying is None else .16, z)
    p.lathe([(.14, 0), (.14, .025), (.11, .03), (.078, .2), (.056, .31), (.036, .41), (.022, .47), (0, .48)], 10, PAINT, orange, at=at, rot=turn)
    p.lathe([(.082, .19), (.061, .3)], 10, PAINT, (.95, .95, .92), at=at, rot=turn)
    if lying is None:
        p.box(x - .17, x + .17, 0, .022, z - .17, z + .17, PAINT, (.06, .06, .07), .006)


# -------------------------------------------------------------------- road
def road(parts):
    white, yellow = (.92, .9, .84), (.95, .72, .12)
    iron = (.14, .14, .15)
    for seg in range(4):
        x0, x1 = -27.5 + seg * 13.75, -27.5 + (seg + 1) * 13.75
        p = parts((x0 + x1) / 2, -32)
        x = x0 + .4
        while x < x1 - 1.6:  # centre dashes, worn
            for k in range(8):
                if p.r.random() < .9:
                    strip(p, x + k * .2, x + k * .2 + .19, -32.07, -31.93 - p.r.uniform(0, .03), .005, PAINT, shade(white, p.r.uniform(.75, 1.0)))
            x += 3.1
        for z in (-36.95, -27.15):
            a = x0
            while a < x1 - .01:
                strip(p, a, min(x1, a + .9), z - .05, z + .05, .0045, PAINT, shade(yellow, p.r.uniform(.6, 1.0)))
                a += .91
        for z, lip in ((-37.42, -1), (-26.58, 1)):  # kerb stones and the gutter beside them
            a = x0
            while a < x1 - .2:
                S.rbox(p, a + .008, min(x1, a + .9) - .008, -.02, .055, z - .085, z + .085, CONC, shade((.92, .9, .86), p.r.uniform(.8, 1.1)), r=.022, seg=1)
                a += .9
            strip(p, x0, x1, z - lip * .09 - (.1 if lip > 0 else 0), z - lip * .09 + (0 if lip > 0 else .1), .004, CONC, (.55, .53, .5))
        # drain grates, a manhole, cat's eyes
        for x, z in ((x0 + 3.2, -27.0 + .22), (x0 + 9.6, -36.98 - .2)):
            strip(p, x - .28, x + .28, z - .13, z + .13, .006, PAINT, (.03, .03, .03))
            for i in range(8):
                p.box(x - .26 + i * .068, x - .23 + i * .068, .004, .016, z - .12, z + .12, PAINT, iron)
            for dz in (-.14, .12):
                p.box(x - .3, x + .3, .004, .018, z + dz, z + dz + .02, PAINT, iron)
        cx, cz = x0 + 6.4 + (seg % 2) * 1.5, -30.2 if seg % 2 else -34.1
        p.lathe([(0, .012), (.36, .012), (.4, .006), (.44, .004)], 24, PAINT, (.2, .2, .21), at=(cx, 0, cz))
        for r in (.12, .24, .33):
            S.ring(p, (cx, .012, cz), (0, 1, 0), r, .007, PAINT, iron, 24, 3)
        for i in range(8):
            a = i / 8 * math.tau
            S.bar(p, (cx + math.cos(a) * .12, .012, cz + math.sin(a) * .12), (cx + math.cos(a) * .33, .012, cz + math.sin(a) * .33), .007, PAINT, iron, 3)
        for i in range(5):
            x = x0 + 1.9 + i * 2.75
            p.box(x - .05, x + .05, 0, .024, -32.55, -32.47, PAINT, iron, .006)
            p.box(x - .03, x + .03, .006, .022, -32.475, -32.462, PAINT + GLOW, (1, .7, .15))
        # cracks, patches, skid marks, grit
        for _ in range(9):
            x, z, a = p.r.uniform(x0 + .5, x1 - .5), p.r.uniform(-36.8, -27.3), p.r.uniform(0, math.tau)
            pts = [Vector((x, .0045, z))]
            for _i in range(p.r.randrange(5, 10)):
                a += p.r.uniform(-.9, .9)
                pts.append(pts[-1] + Vector((math.cos(a) * .22, 0, math.sin(a) * .22)))
            p.tube(pts, lambda t: .012 * (1 - t) + .002, PAINT, (.035, .033, .032), 3)
        x, z = p.r.uniform(x0 + 1, x1 - 3), p.r.uniform(-35.5, -28.5)
        strip(p, x, x + p.r.uniform(1.0, 2.2), z, z + p.r.uniform(.6, 1.1), .0035, ASPHALT, (.62, .62, .66))
        vehicles.skid(p, (x0 + 2, -29.4 - seg % 2 * 3), (x0 + 8, -34.6 + seg % 2 * 5), (x0 + 6.5, -30.2), .09, 18)
        small(p)
        for _ in range(130):
            x, z = p.r.uniform(x0, x1), -36.9 + abs(p.r.gauss(0, .25)) if p.r.random() < .5 else -27.1 - abs(p.r.gauss(0, .25))
            p.rock((x, -.008, z), (p.r.uniform(.02, .05), .022, p.r.uniform(.02, .045)), shade((.75, .72, .68), p.r.uniform(.6, 1.1)), p.r.random() * 30, 1)
        leafs(p, x0 + 4, -36.9, .8, 40)
        leafs(p, x0 + 10, -27.2, .7, 30)
        for _ in range(6):
            x, z = p.r.uniform(x0, x1), p.r.uniform(-36.6, -27.4)
            details.can(p, x, z, p.r.uniform(0, 180), details.FUN[p.r.randrange(5)])
            a = p.r.uniform(0, math.tau)
            u, v = Vector((math.cos(a), 0, math.sin(a))) * .13, Vector((-math.sin(a), 0, math.cos(a))) * .09
            c = Vector((x + .4, .009, z + .3))
            p.add([c - u - v, c + u - v + Vector((0, .02, 0)), c + u + v, c - u + v + Vector((0, .012, 0))], [(0, 1, 2, 3)], PAINT, (.88, .85, .76), up=True)
        small(p, False)
    p = parts(0, -32)
    for x, z, lying in ((-19.6, -28.4, None), (-18.8, -27.8, 40), (9.6, -36.2, None), (10.4, -36.5, None), (12.1, -35.9, 200), (-3.2, -27.3, 115), (21.4, -28.1, None)):
        cone(p, x, z, lying)


def alley(parts):
    """The strip between the garage wall and the house."""
    for seg in range(3):
        x0, x1 = -27.5 + seg * 55 / 3, -27.5 + (seg + 1) * 55 / 3
        p = parts((x0 + x1) / 2, -24)
        a = x0
        while a < x1 - .1:  # drainage channel
            strip(p, a, a + .46, -25.74, -25.56, .005, PAINT, (.06, .06, .065))
            for i in range(6):
                p.box(a + .03 + i * .07, a + .055 + i * .07, .003, .013, -25.73, -25.57, PAINT, (.3, .3, .32))
            a += .5
        for _ in range(5):
            x, z = p.r.uniform(x0 + 1, x1 - 1), p.r.uniform(-25.2, -22.6)
            details.puddle(p, x, z, p.r.uniform(.25, .7), p.r.uniform(.18, .4), (.12, .16, .2), .006, PAINT + SHINY)
        small(p)
        for _ in range(8):
            x = p.r.uniform(x0, x1)
            leafs(p, x, -26.2 if p.r.random() < .5 else -22.3, .3, 18)
        for _ in range(16):
            x, z, a = p.r.uniform(x0, x1), p.r.uniform(-26.2, -22.3), p.r.uniform(0, math.tau)
            u, v = Vector((math.cos(a), 0, math.sin(a))) * .1, Vector((-math.sin(a), 0, math.cos(a))) * .07
            c = Vector((x, .008, z))
            p.add([c - u - v, c + u - v, c + u + v + Vector((0, .018, 0)), c - u + v], [(0, 1, 2, 3)], PAINT, ((.9, .87, .78), (.8, .68, .48), (.62, .76, .9))[p.r.randrange(3)], up=True)
        S.glass_litter(p, x0 + 2, x0 + 3.2, -25.2, -24.2, 18)
        S.pebbles(p, x0, x1, -22.4, -22.1, 40, .03)
        for x in (x0 + p.r.uniform(1, 5), x1 - p.r.uniform(1, 6)):
            S.tuft(p, x, -26.3, .2, 14)
            S.tuft(p, x + .25, -26.32, .13, 9)
        small(p, False)


# ------------------------------------------------------------------ garden
def blooms(p, x, z, n, col, r=.35):
    for i in range(n):
        a, d = i * 2.39996, r * math.sqrt((i + .5) / n)
        fx, fz = x + math.cos(a) * d * p.r.uniform(.8, 1.2), z + math.sin(a) * d * p.r.uniform(.8, 1.2)
        if free(fx, fz, .02):
            S.flower(p, fx, fz, p.r.uniform(.08, .2), col)


def bed(p, x0, x1, z0, z1, seed):
    """A raised flower border: stone edging, dark soil, plants."""
    strip(p, x0, x1, z0, z1, .02, PATH, (.3, .21, .15))
    along = (x1 - x0) > (z1 - z0)
    L = x1 - x0 if along else z1 - z0
    n = max(1, int(L / .34))
    for i in range(n):
        a, b = i * L / n + .008, (i + 1) * L / n - .008
        for side in (0, 1):
            c = shade((.95, .9, .8), p.r.uniform(.8, 1.05))
            if along:
                z = z0 if side == 0 else z1
                S.rbox(p, x0 + a, x0 + b, 0, .09, z - .05, z + .05, MARBLE, c, r=.024, seg=1)
            else:
                x = x0 if side == 0 else x1
                S.rbox(p, x - .05, x + .05, 0, .09, z0 + a, z0 + b, MARBLE, c, r=.024, seg=1)
    cols = [(.95, .2, .3), (.98, .8, .15), (.9, .9, .95), (.55, .3, .85), (1, .5, .65)]
    n = max(2, int(L / .55))
    for i in range(n):
        t = (i + .5) / n
        x = x0 + (x1 - x0) * (t if along else .5) + p.r.uniform(-.08, .08)
        z = z0 + (z1 - z0) * (.5 if along else t) + p.r.uniform(-.08, .08)
        for k in range(26):  # a low mound of leaves
            q = Vector((x + p.r.gauss(0, .1), p.r.uniform(.04, .17), z + p.r.gauss(0, .1)))
            p.leaf(q, (0, 1, 0), .07, shade(GREENS[k % 4], p.r.uniform(.7, 1.15)), LEAF, 1.6)
        if i % 3 != 2:
            small(p)
            blooms(p, x, z, 6, cols[(seed + i // 2) % 5], .17)
            small(p, False)


def garden(parts, party):
    # borders under the estate walls and against the house
    runs = []
    for s in (-1, 1):
        for z0, z1 in ((-21.5, -16.6), (-13.8, -8.4), (3.4 - 8.6, -2.6), (2.4, 2.9), (6.6, 8.9), (11.8, 15.0)):
            runs.append((s * 27.42 - (.0 if s > 0 else -.0) - (.34 if s > 0 else 0), s * 27.42 + (0 if s > 0 else .34), z0, z1))
        runs.append((13.05 if s > 0 else -13.45, 13.45 if s > 0 else -13.05, -21.4, -13.2))
        runs.append((11.0 if s > 0 else -12.7, 12.7 if s > 0 else -11.0, -3.93, -3.5))
    for i, (x0, x1, z0, z1) in enumerate(runs):
        bed(parts((x0 + x1) / 2, (z0 + z1) / 2), x0, x1, z0, z1, i)
    # clumps, daisies and fallen leaves over the lawns
    for s in (-1, 1):
        for gz in range(4):
            p = parts(s * 20, -19 + gz * 10)
            z0, z1 = -21.5 + gz * 9.2, -21.5 + (gz + 1) * 9.2
            small(p)
            for _ in range(44):
                x, z = s * p.r.uniform(13.6, 27), p.r.uniform(z0, z1)
                if not free(x, z, .3) or (11 < abs(x) < 17.2 and 5.8 < z < 13.2):
                    continue
                k = p.r.random()
                if k < .5:
                    for _i in range(3):
                        S.tuft(p, x + p.r.gauss(0, .2), z + p.r.gauss(0, .2), p.r.uniform(.07, .15), 8)
                elif k < .7:
                    blooms(p, x, z, p.r.randrange(4, 9), ((.95, .95, .92), (1, .85, .2), (.8, .4, .9))[p.r.randrange(3)])
                elif k < .85:
                    leafs(p, x, z, .35, 16)
                else:
                    S.pebbles(p, x - .3, x + .3, z - .3, z + .3, 9, .035)
            # weeds where lawn meets wall
            for _ in range(10):
                x, z = s * p.r.uniform(27.0, 27.4), p.r.uniform(z0, z1)
                S.tuft(p, x, z, p.r.uniform(.14, .3), 12, (.42, .66, .24))
            small(p, False)
    # moss and weeds between the terrace stones
    for _ in range(170):
        x, z = parts.r.uniform(-12.8, 12.8), parts.r.uniform(-3.4, 15.2)
        if free(x, z, .15):
            p = parts(x, z)
            small(p)
            if p.r.random() < .6:
                S.tuft(p, x, z, p.r.uniform(.03, .07), 6, (.45, .66, .26))
            else:
                leafs(p, x, z, .15, 4)
            small(p, False)


# ------------------------------------------------------------------- beach
def shell_at(p, x, z, col, s):
    a0 = p.r.uniform(0, math.tau)
    c = Vector((x, BEACH + .006, z))
    n = 8
    rim = [c + Vector((math.cos(a0 + i / n * 2.4) * s, .006 + (i % 2) * s * .12, math.sin(a0 + i / n * 2.4) * s)) for i in range(n + 1)]
    top = c + Vector((math.cos(a0 + 1.2) * s * .35, s * .42, math.sin(a0 + 1.2) * s * .35))
    for i in range(n):
        p.add([c, rim[i], rim[i + 1]], [(0, 1, 2)], PAINT, col, up=True)
        p.add([c, top, rim[i + 1]], [(0, 1, 2)], PAINT, shade(col, .85 if i % 2 else 1.05), up=True)


def starfish(p, x, z, col, s):
    a0 = p.r.uniform(0, math.tau)
    c = Vector((x, BEACH, z))
    for i in range(5):
        a = a0 + i / 5 * math.tau
        d = Vector((math.cos(a), 0, math.sin(a)))
        p.tube([c + Vector((0, .02, 0)), c + d * s * .55 + Vector((0, .018, 0)), c + d * s + Vector((0, .006, 0))], lambda t: s * .2 * (1 - t) + .004, CONC, col, 6)


def beach(parts, party):
    weed = (.16, .24, .1)
    for seg in range(4):
        x0, x1 = -27 + seg * 13.5, -27 + (seg + 1) * 13.5
        p = parts((x0 + x1) / 2, 28)
        # the wrack line the last tide left
        for i in range(120):
            x = x0 + i * 13.5 / 120 + p.r.uniform(-.1, .1)
            z = 30.55 + math.sin(x * .55) * .32 + p.r.gauss(0, .13)
            a = p.r.uniform(0, math.tau)
            pts = [Vector((x, BEACH + .012, z))]
            for _k in range(3):
                a += p.r.uniform(-1, 1)
                pts.append(pts[-1] + Vector((math.cos(a) * .09, 0, math.sin(a) * .09)))
            p.tube(pts, lambda t: .016 * (1 - t) + .004, LEAF, shade(weed, p.r.uniform(.7, 1.6)), 3)
        for _ in range(9):
            x, z = p.r.uniform(x0, x1), p.r.uniform(24.6, 31)
            shell_at(p, x, z, ((.98, .9, .82), (.95, .7, .62), (.85, .76, .6))[p.r.randrange(3)], p.r.uniform(.07, .13))
        for _ in range(2):
            starfish(p, p.r.uniform(x0, x1), p.r.uniform(26, 30.6), ((.95, .42, .18), (.85, .2, .25))[p.r.randrange(2)], p.r.uniform(.14, .2))
        for _ in range(7):  # worn rocks sunk in the sand
            x, z = p.r.uniform(x0, x1), p.r.choice((p.r.uniform(22.4, 23.2), p.r.uniform(30.6, 31.4)))
            if not (-24.5 < x < -17.5 or 17.5 < x < 24.5):
                d = p.r.uniform(.12, .34)
                ruins.boulder(p, (x, BEACH - .06, z), (d * 1.5, d * .8, d * 1.2), p.r.randrange(999), moss=False, detail=2, col=(.86, .82, .76))
        small(p)
        for _ in range(150):
            x, z = p.r.uniform(x0, x1), 30.4 + p.r.gauss(0, .5)
            d = p.r.uniform(.015, .045)
            p.rock((x, BEACH - d * .3, z), (d * 1.5, d * .7, d), shade(((.85, .8, .72), (.5, .48, .46), (.75, .56, .42))[p.r.randrange(3)], p.r.uniform(.7, 1.15)), p.r.random() * 30, 1)
        for _ in range(5):  # tufts of marram at the cliff foot
            x = p.r.uniform(x0, x1)
            if not (-24.5 < x < -17.5 or 17.5 < x < 24.5 or -14 < x < -10.5 or 10.5 < x < 14):
                for _k in range(4):
                    S.tuft(p, x + p.r.gauss(0, .2), 22.3 + p.r.uniform(0, .3), p.r.uniform(.2, .42), 12, (.82, .8, .42), BEACH)
        small(p, False)
    # footprints from the stair to the water
    for s in (-1, 1):
        p = parts(s * 16, 27)
        for k in range(30):
            t = k / 29
            x, z = s * (18.2 - 6.4 * t) + math.sin(t * 7) * .3, 23.8 + 6.6 * t
            d = Vector((-s * 6.4, 0, 6.6)).normalized()
            e = Vector((-d.z, 0, d.x))
            c = Vector((x, 0, z)) + e * (.11 if k % 2 else -.11)
            for off, rx, rz in ((.05, .055, .085), (-.085, .038, .046)):
                flat(p, [(c.x + d.x * (off + math.cos(a) * rz) + e.x * math.sin(a) * rx, c.z + d.z * (off + math.cos(a) * rz) + e.z * math.sin(a) * rx)
                         for a in (i / 8 * math.tau for i in range(8))], BEACH + .005, SAND, (.66, .6, .52))
    # a sandcastle somebody was proud of, and their things
    p = parts(-19, 29)
    cx, cz = -19.4, 29.2
    sand = (1, .9, .7)
    for dx, dz, r, h in ((-.32, -.32, .14, .42), (.32, -.32, .14, .42), (-.32, .32, .14, .42), (.32, .32, .14, .42), (0, 0, .2, .62)):
        p.lathe([(r * 1.15, 0), (r, h * .15), (r * .86, h), (r * 1.0, h), (r * 1.0, h + .05), (0, h + .05)], 10, SAND, sand, at=(cx + dx, BEACH, cz + dz))
        for i in range(6):
            a = i / 6 * math.tau
            S.rbox(p, cx + dx + math.cos(a) * r * .78 - .025, cx + dx + math.cos(a) * r * .78 + .025, BEACH + h + .04, BEACH + h + .11, cz + dz + math.sin(a) * r * .78 - .025, cz + dz + math.sin(a) * r * .78 + .025, SAND, sand, r=.008, seg=1)
    for a, b in (((-.32, -.32), (.32, -.32)), ((.32, -.32), (.32, .32)), ((.32, .32), (-.32, .32)), ((-.32, .32), (-.32, -.32))):
        S.bar(p, (cx + a[0], BEACH + .1, cz + a[1]), (cx + b[0], BEACH + .1, cz + b[1]), .09, SAND, sand, 6)
    p.tube([(cx, BEACH + .66, cz), (cx, BEACH + .95, cz)], .006, TIMBER, (.6, .42, .25), 4)
    for face in ((0, 1, 2), (2, 1, 0)):
        p.add([(cx, BEACH + .95, cz), (cx + .2, BEACH + .9, cz), (cx, BEACH + .83, cz)], [face], FABRIC, (.9, .12, .1))
    p.lathe([(0, .02), (.1, 0), (.12, .02), (.15, .24), (.155, .26), (.14, .26), (.115, .05), (0, .05)], 14, PAINT, (.95, .25, .2), at=(cx + .85, BEACH, cz + .15))
    S.ring(p, (cx + .85, BEACH + .26, cz + .15), rot('Z', 30) @ Vector((1, 0, 0)), .14, .009, PAINT, (.95, .95, .9), 18, 4)
    p.tube([(cx + .5, BEACH + .02, cz + .6), (cx + .86, BEACH + .045, cz + .72)], .016, PAINT, (.15, .4, .8), 6)
    S.rbox(p, cx + .38, cx + .54, BEACH + .006, BEACH + .03, cz + .53, cz + .66, PAINT, (.15, .4, .8), r=.02, seg=1, rot=rot('Y', -20))
    for x, z, a, col in ((-17.2, 30.0, 14, (.9, .25, .3)), (19.3, 29.6, -30, (.12, .6, .62))):  # towels
        p = parts(x, z)
        turn = rot('Y', a)
        for i in range(8):
            q = [turn @ Vector((dx, 0, -.8 + (i + dz) * .2)) + Vector((x, BEACH + .014, z)) for dx, dz in ((-.45, 0), (.45, 0), (.45, 1), (-.45, 1))]
            p.add(q, [(0, 1, 2, 3)], FABRIC, col if i % 2 else (.96, .93, .86), up=True)


# ------------------------------------------------------------- cliff faces
def cliff(parts):
    """Rock standing proud of the drop from the terrace to the beach."""
    skip = [(-25.2, -18.2), (18.2, 25.2), (-16.4, -13.6), (13.6, 16.4), (-13.8, -10.7), (10.7, 13.8), (-3.6, 1.0), (-9.8, -5.8), (2.8, 9.8)]
    x = -27.4
    k = 0
    while x < 27.4:
        p = parts(x, 22)
        w = p.r.uniform(1.0, 2.1)
        if not any(a < x + w / 2 < b for a, b in skip):
            ruins.boulder(p, (x + w / 2, BEACH - .15, 22.02), (w, p.r.uniform(1.3, 2.3), .44), k * 7 + 3, moss=k % 3 == 0, detail=3, col=(.9, .84, .76))
        ruins.boulder(p, (x + w / 2, -.62, 21.99), (w * 1.1, .56, .3), k * 13 + 1, moss=True, detail=2, col=(.86, .8, .72))
        x += w * .9
        k += 1


# -------------------------------------------------------- beyond the walls
def lerp(a, b, t):
    return a + (b - a) * t


def smooth(t):
    t = max(0, min(1, t))
    return t * t * (3 - 2 * t)


def height(x, z):
    """The lie of the land: level at the walls, rolling inland, falling to the sea."""
    d = math.hypot(max(0, abs(x) - 28), max(0, -38 - z))
    h = -.06 + smooth(d / 34) * (2.6 + noise.noise(Vector((x * .045, z * .045, 1.7))) * 5.5) + smooth(d / 8) * noise.noise(Vector((x * .16, z * .16, 4.2))) * .9
    # the shore wanders
    edge = 19 + noise.noise(Vector((x * .09, 7.3, 0))) * 6 + noise.noise(Vector((x * .3, 1.1, 0))) * 2
    edge -= max(0, abs(x) - 46) * .5
    t = smooth((z - edge + 5) / 7)
    return lerp(h, SEA_Y - 1.4, t)


def land(parts, xs, zs):
    col = {}
    for i in range(len(xs) - 1):
        for j in range(len(zs) - 1):
            a, b, c, d = xs[i], xs[i + 1], zs[j], zs[j + 1]
            if a >= -28 and b <= 28 and c >= -38:
                continue
            q = [Vector((x, height(x, z), z)) for x, z in ((a, c), (b, c), (b, d), (a, d))]
            for tri in ((q[0], q[1], q[2]), (q[0], q[2], q[3])):
                n = (tri[1] - tri[0]).cross(tri[2] - tri[0])
                steep = 1 - abs(n.normalized().y) if n.length > 1e-6 else 0
                mid = (tri[0] + tri[1] + tri[2]) / 3
                if mid.y < SEA_Y - 1.2:
                    continue
                k = .86 + noise.noise(mid * .13) * .28
                if steep > .2:
                    surf, tint = ROCK, shade((.95, .9, .82), k)
                elif mid.y < SEA_Y + .7:
                    surf, tint = SAND, shade((.95, .88, .74), k)
                else:
                    dry = max(0, noise.noise(mid * .07 + Vector((9, 0, 0))))
                    surf, tint = LAWN, (k * (.95 + dry), k * (.95 + dry * .35), k * (.8 - dry * .2))
                parts(mid.x, mid.z).add(list(tri), [(0, 1, 2) if n.y > 0 else (2, 1, 0)], surf, tint)


def blob(p, at, rx, ry, col, leaves, detail=2):
    """A clump of foliage: a lumpy core with leaves breaking its outline."""
    at = Vector(at)
    bm = bmesh.new()
    bmesh.ops.create_icosphere(bm, subdivisions=detail, radius=1)
    seed = Vector((at.x, at.y, at.z))
    for v in bm.verts:
        d = v.co.copy()
        k = 1 + noise.noise(d * 1.9 + seed) * .42
        v.co = Vector((d.x * rx * k, d.y * ry * k, d.z * rx * k)) + at
    p.mesh(bm, LEAF, shade(col, .72))
    small(p)  # slower machines keep the clump and skip its outline
    for _ in range(leaves):
        d = Vector((p.r.gauss(0, 1), p.r.gauss(0, 1), p.r.gauss(0, 1))).normalized()
        q = at + Vector((d.x * rx, d.y * ry, d.z * rx)) * p.r.uniform(.95, 1.2)
        p.leaf(q, d, rx * .2, shade(col, p.r.uniform(.8, 1.3)), LEAF, 1.5)
    small(p, False)


def cypress(p, x, z, h):
    y = height(x, z) - .1
    p.tube([(x, y, z), (x, y + h * .2, z)], .12, TIMBER, (.45, .32, .22), 5)
    rows = 11
    rings = []
    for j in range(rows):
        t = j / (rows - 1)
        r = h * .13 * math.sin(math.pi * min(.97, t * .86 + .1)) ** .8 * (1 - t * .25)
        rings.append([Vector((x + math.cos(i / 9 * math.tau) * r * (1 + noise.noise(Vector((i * 1.7, j * .9, x))) * .4), y + h * (.08 + t * .92),
                              z + math.sin(i / 9 * math.tau) * r * (1 + noise.noise(Vector((i * 1.3, j * .9, z))) * .4))) for i in range(9)])
    col = (.28, .46, .26)
    S.loft(p, rings, LEAF, col, caps=True, closed=True)
    small(p)
    for _ in range(70):
        j, i = p.r.randrange(1, rows - 1), p.r.randrange(9)
        q = rings[j][i]
        out = Vector((q.x - x, .4, q.z - z)).normalized()
        p.leaf(q + out * .05, out, h * .035, shade(col, p.r.uniform(.8, 1.35)), LEAF, 2)
    small(p, False)


def oak(p, x, z, h, col):
    y = height(x, z) - .1
    top = Vector((x + p.r.uniform(-.2, .2), y + h * .45, z + p.r.uniform(-.2, .2)))
    bark = (.42, .31, .22)
    p.tube([(x, y, z), (x + p.r.uniform(-.1, .1), y + h * .22, z), top], lambda t: h * .05 * (1 - t * .5), TIMBER, bark, 6)
    for i in range(5):
        a = i * 2.4 + x
        end = top + Vector((math.cos(a) * h * .24, h * (.12 + .06 * (i % 3)), math.sin(a) * h * .24))
        p.tube([top, top.lerp(end, .55) + Vector((0, h * .06, 0)), end], lambda t: h * .024 * (1 - t) + .02, TIMBER, bark, 4)
        blob(p, end + Vector((0, h * .04, 0)), h * p.r.uniform(.17, .24), h * p.r.uniform(.13, .17), col, 34)
    blob(p, top + Vector((0, h * .36, 0)), h * .24, h * .18, col, 40)


def pine(p, x, z, h):
    """An umbrella pine."""
    y = height(x, z) - .1
    lean = p.r.uniform(-.7, .7)
    top = Vector((x + lean, y + h * .82, z))
    bark = (.5, .33, .22)
    p.tube([(x, y, z), (x + lean * .25, y + h * .4, z), top], lambda t: h * .038 * (1 - t * .55), TIMBER, bark, 6)
    for i in range(5):
        a = i / 5 * math.tau
        end = top + Vector((math.cos(a) * h * .26, h * .09, math.sin(a) * h * .26))
        p.tube([top - Vector((0, h * .1, 0)), end], h * .012, TIMBER, bark, 3)
        blob(p, end, h * .18, h * .075, (.3, .5, .28), 30)
    blob(p, top + Vector((0, h * .14, 0)), h * .24, h * .09, (.34, .55, .3), 40)


def shrub(p, x, z, r, col):
    y = height(x, z)
    blob(p, (x, y + r * .5, z), r, r * .72, col, 26)


GREEN = [(.42, .62, .28), (.56, .72, .34), (.34, .52, .28), (.66, .68, .32)]


def outland(g):
    Prop = g['Prop']
    parts = Parts(Prop, 'outland', 500)
    r = __import__('random').Random(502)
    xs = [-96, -76, -60, -48, -40, -34, -30, -28] + [-21, -14, -7, 0, 7, 14, 21] + [28, 30, 34, 40, 48, 60, 76, 96]
    far = [-104, -84, -68, -56, -48, -43, -40, -38]
    land(parts, xs, far)
    side_z = [-38, -31, -24, -17, -10, -3, 3, 8, 11, 14, 16.5, 19, 21.5, 24, 27, 30]
    land(parts, [v for v in xs if v <= -28], side_z)
    land(parts, [v for v in xs if v >= 28], side_z)

    # the belt of trees that shows over the walls
    for i in range(46):
        x = -46 + i * 2.05 + r.uniform(-.7, .7)
        z = -39.8 - r.uniform(0, 3.4)
        k = r.random()
        north = parts(x, z)
        if k < .4:
            cypress(north, x, z, r.uniform(5.2, 8.4))
        elif k < .75:
            oak(north, x, z, r.uniform(4.6, 7), GREEN[r.randrange(4)])
        else:
            shrub(north, x, z, r.uniform(1.2, 2.2), GREEN[r.randrange(4)])
    for i in range(34):
        x, z = r.uniform(-64, 64), r.uniform(-80, -46)
        (pine if i % 3 == 0 else oak)(parts(x, z), x, z, r.uniform(5.5, 9), *(() if i % 3 == 0 else (GREEN[r.randrange(4)],)))
    for s in (-1, 1):
        for i in range(24):
            z = -38 + i * 2.2 + r.uniform(-.8, .8)
            x = s * (29.8 + r.uniform(0, 3.2))
            if z > 13:
                continue
            k = r.random()
            p = parts(x, z)
            if k < .42:
                cypress(p, x, z, r.uniform(5, 8))
            elif k < .72:
                pine(p, x, z, r.uniform(5.6, 8))
            else:
                oak(p, x, z, r.uniform(4.4, 6.4), GREEN[r.randrange(4)])
        for i in range(22):
            x, z = s * r.uniform(36, 66), r.uniform(-44, 10)
            (cypress if i % 3 == 0 else shrub)(parts(x, z), x, z, r.uniform(4, 8) if i % 3 == 0 else r.uniform(1.2, 2.8), *(() if i % 3 == 0 else (GREEN[r.randrange(4)],)))
        # broken rock all along the shore
        for i in range(30):
            x = s * (28.6 + i * 1.35 + r.uniform(-.5, .5))
            edge = 19 + noise.noise(Vector((x * .09, 7.3, 0))) * 6 - max(0, abs(x) - 46) * .5
            d = r.uniform(1.4, 4.2)
            ruins.boulder(parts(x, edge), (x, SEA_Y - .7, edge + r.uniform(-2.6, 1.6)), (d * 1.3, d * r.uniform(.6, 1.1), d), i * 17 + (s + 2) * 101, moss=i % 4 == 0, detail=3, col=(.88, .82, .74))
        for i in range(6):  # and hard against the wall where it runs down to the beach
            ruins.boulder(parts(s * 28.9, 18 + i * 2.7), (s * 28.9, SEA_Y - .6, 18 + i * 2.7), (1.6, r.uniform(1.6, 3.4), 2.8), i * 31 + (s + 2) * 57, moss=i % 2 == 0, detail=3, col=(.86, .8, .72))

    # a lighthouse on its rock, and boats that have not noticed yet
    sea = parts(58, 92)
    at = Vector((58, SEA_Y, 92))
    for i, (dx, dz, d) in enumerate(((0, 0, 11), (-6, 3, 6), (5, -4, 7), (7, 5, 4), (-3, -6, 4.5))):
        ruins.boulder(sea, (at.x + dx, SEA_Y - 1.4, at.z + dz), (d * 1.3, d * .5 + 1, d), 700 + i, moss=i % 2 == 0, detail=3, col=(.8, .74, .68))
    base = at + Vector((0, 4.6, 0))
    for k in range(6):
        sea.lathe([(2.0 - k * .17, k * 2.0), (2.0 - (k + 1) * .17, (k + 1) * 2.0)], 16, CONC, (.95, .93, .88) if k % 2 == 0 else (.82, .16, .12), at=base)
    sea.lathe([(1.5, 12), (1.5, 12.25), (.98, 12.3), (.95, 12.35)], 16, PAINT, (.1, .11, .12), at=base)
    sea.lathe([(.85, 12.3), (.85, 13.7)], 12, PAINT + GLOW, (1, .9, .55), at=base)
    for i in range(8):
        a = i / 8 * math.tau
        sea.tube([base + Vector((math.cos(a) * .88, 12.3, math.sin(a) * .88)), base + Vector((math.cos(a) * .88, 13.7, math.sin(a) * .88))], .05, PAINT, (.1, .11, .12), 4)
    sea.lathe([(1.2, 13.7), (1.0, 14.1), (.4, 14.5), (.1, 14.7), (.05, 15.4), (0, 15.42)], 12, PAINT, (.82, .16, .12), at=base)
    for x, z, a, col in ((-34, 66, 30, (.95, .95, .92)), (8, 84, -55, (.95, .55, .2)), (-72, 40, 80, (.3, .6, .75)), (38, 52, 150, (.95, .95, .92))):
        sea = parts(x, z)
        turn = rot('Y', a)
        c = Vector((x, SEA_Y, z))

        def V(u, v, w, c=c, turn=turn):
            return c + turn @ Vector((u, v, w))

        rings = [[V(u, v, side * w) for side, v in ((-1, .7), (-.8, .15), (0, -.1), (.8, .15), (1, .7))] for u, w in ((-2.6, .7), (-1, 1.0), (.8, .95), (2.2, .55), (3.2, .03))]
        S.loft(sea, rings, PAINT, (.92, .9, .86), caps=True, closed=True)
        sea.tube([V(.3, .7, 0), V(.3, 8.2, 0)], .09, TIMBER, (.55, .38, .22), 5)
        for pts in (((.42, 1.6, 0), (.42, 8.0, 0), (-2.6, 1.7, .25)), ((.5, 7.4, 0), (3.0, 1.0, 0), (.6, 1.2, .2))):
            q = [V(*v) for v in pts]
            for face in ((0, 1, 2), (2, 1, 0)):
                sea.add(q, [face], FABRIC, col)
    for p in parts.all.values():
        p.floor = .7
    return parts.all


def add(g):
    """Registers the scatter, both stages, and everything outside the walls."""
    globals().update({k: v for k, v in g.items() if k[:1] != '_' and k not in globals()})
    parts = Parts(g['Prop'], 'scatter', 600)
    parts.r = __import__('random').Random(61)
    road(parts)
    alley(parts)
    garden(parts, True)
    beach(parts, True)
    cliff(parts)
    out = dict(parts.all)
    out.update(outland(g))
    g['KIT'].update({name: (lambda p=p: p) for name, p in out.items()})
    return set(out)
