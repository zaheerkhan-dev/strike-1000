"""The road vehicles, rebuilt into the boxes the game collides with."""
import math

import bmesh
from mathutils import Vector, noise

import details
import shapes as S

BUILD = {}


def add(obstacles, g):
    """Puts these in place of the first-pass models of the same name."""
    globals().update({k: v for k, v in vars(obstacles).items() if k[:1] != '_' and k not in globals()})
    globals().update({k: v for k, v in g.items() if k[:1] != '_' and k not in globals()})
    import machines
    machines.add(obstacles, g)
    BUILD.update(machines.BUILD)
    obstacles.REMADE.update(BUILD)


def vehicle(name):
    def keep(fn):
        BUILD[name] = fn
        return fn
    return keep


def skid(p, a, b, c, w=.07, n=14):
    """The rubber a tyre left behind, fading away: two thin ribs with broken ends."""
    a, b, c = (Vector((q[0], .006, q[1])) for q in (a, b, c))
    pts = [a.lerp(c, i / n).lerp(c.lerp(b, i / n), i / n) for i in range(n + 1)]
    for i in range(n):
        side = (pts[i + 1] - pts[i]).cross(Vector((0, 1, 0))).normalized()
        k0, k1 = w * (1 - (i / n) ** 3), w * (1 - ((i + 1) / n) ** 3)
        for off in (-1.3, .3):
            if p.r.random() < i / n * .5:
                continue
            p.add([pts[i] + side * k0 * off, pts[i + 1] + side * k1 * off, pts[i + 1] + side * k1 * (off + 1), pts[i] + side * k0 * (off + 1)],
                  [(0, 1, 2, 3)], FABRIC, (.02, .018, .017), up=True)


def suitcase(p, x, z, col, yaw, w=.55, h=.2, d=.38):
    turn = rot('Y', yaw)
    S.rbox(p, x - w / 2, x + w / 2, .0, h, z - d / 2, z + d / 2, FABRIC, col, r=.05, seg=3, rot=turn)
    c = Vector((x, h, z))
    p.tube([c + turn @ Vector((dx, dy, 0)) for dx, dy in ((-.09, 0), (-.07, .05), (.07, .05), (.09, 0))], .014, FABRIC, S.BLACK, 5)
    for dx in (-.16, .16):
        S.rbox(p, x - .025, x + .025, .004, h + .006, z - d / 2 - .004, z + d / 2 + .004, FABRIC, (.3, .18, .08), r=.006, rot=None,
               warp=lambda co, dx=dx: Vector((x, co.y, z)) + turn @ Vector((dx + co.x - x, 0, co.z - z)))


# ------------------------------------------------------------ fireworks truck
@vehicle('Fireworks truck, jackknifed')
def truck(p, B):
    red, dred, gold = hexc(0xb93a2a), hexc(0x8a2a1f), (.96, .74, .22)
    cab_blue = hexc(0x2c4a7c)
    x0, x1, z0, z1 = B[0][0], B[2][1], B[0][4], B[0][5]
    deck, top, zm = B[1][2], B[1][3], (z0 + z1) / 2

    # the box trailer: skin, ribs, rails and corner posts
    S.rbox(p, x0 + .04, x1 - .04, deck + .1, top - .06, z0 + .07, z1 - .07, PAINT, red, r=.04, seg=2)
    for s, z in ((-1, z0 + .07), (1, z1 - .07)):
        for i in range(19):
            x = x0 + .25 + i * (x1 - x0 - .5) / 18
            S.rbox(p, x - .06, x + .06, deck + .18, top - .14, z - .03, z + .03, PAINT, shade(red, .93), r=.022)
        for y in (deck + .1, top - .1):
            S.rbox(p, x0 + .02, x1 - .02, y - .05, y + .06, z - .045, z + .045, PAINT + SHINY + TURN, S.STEEL, r=.016)
        for x in (x0 + .05, x1 - .05):
            S.rbox(p, x - .06, x + .06, deck + .05, top - .05, z - .05, z + .05, PAINT, dred, r=.02)
        S.bolts(p, [(x0 + .1 + i * .23, deck + .1, z + s * .046) for i in range(30)], (0, 0, s), .013)
        for i in range(9):  # red and white reflectors
            x = x0 + .3 + i * .8
            S.rbox(p, x, x + .24, deck + .125, deck + .16, z + s * .04 - .012, z + s * .04 + .012, PAINT + GLOW, (.45, .03, .02) if i % 2 else (.5, .5, .48), r=.006)
        # signboard
        face = z + s * .034
        S.rbox(p, x0 + .5, x1 - .5, 1.82, 2.55, face - .016, face + .016, PAINT, (.9, .86, .74), r=.012)
        details.word(p, 'FIREWORKS', (x0 + 3.55, 2.19, face + s * .017), (s, 0, 0), (0, 1, 0), .082, dred, lift=.004)
        for cx, cy, r in ((x0 + 1.05, 2.18, .3), (x1 - 1.05, 2.2, .3), (x0 + 1.55, 2.4, .11), (x1 - 1.6, 1.97, .13)):
            pts = [(cx + math.cos(i / 16 * math.tau) * (r if i % 2 == 0 else r * .36), cy + math.sin(i / 16 * math.tau) * (r if i % 2 == 0 else r * .36)) for i in range(16)]
            prism(p, pts, face + s * .012, face + s * .024, PAINT, gold)
    for i in range(1, 8):  # roof bows
        x = x0 + i * (x1 - x0) / 8
        S.rbox(p, x - .025, x + .025, top - .07, top - .035, z0 + .1, z1 - .1, PAINT, shade(red, .85), r=.012)
    # rear doors with their lock rods
    S.rbox(p, x0 - .005, x0 + .06, deck + .14, top - .1, z0 + .1, zm - .012, PAINT, dred, r=.02)
    S.rbox(p, x0 - .005, x0 + .06, deck + .14, top - .1, zm + .012, z1 - .1, PAINT, dred, r=.02)
    for z in (zm - .7, zm - .28, zm + .28, zm + .7):
        S.bar(p, (x0 - .03, deck + .18, z), (x0 - .03, top - .12, z), .018, METAL, S.CHROME)
        for y in (deck + .26, top - .2):
            S.rbox(p, x0 - .055, x0, y - .03, y + .03, z - .045, z + .045, PAINT + SHINY + TURN, S.STEEL, r=.01)
        p.tube([(x0 - .032, 2.0, z), (x0 - .06, 1.96, z), (x0 - .06, 1.96, z + (.2 if z < zm else -.2))], .013, METAL, S.CHROME, 5)
    for z in (z0 + .12, z1 - .12):
        for y in (deck + .45, 2.2, top - .45):
            S.rbox(p, x0 - .03, x0 + .02, y - .06, y + .06, z - .035, z + .035, PAINT + SHINY + TURN, S.STEEL, r=.012)
        S.lamp(p, (x0 - .01, deck - .02, z), (-1, 0, 0), .06, S.TAIL)

    # underframe: two beams and the members across them
    for z in (zm - .62, zm + .62):
        S.rbox(p, x0 + .3, x1 - .1, deck - .12, deck + .1, z - .06, z + .06, PAINT, S.IRON, r=.012)
        S.rbox(p, x0 + .3, x1 - .1, deck - .15, deck - .11, z - .1, z + .1, PAINT, S.IRON, r=.008)
    for i in range(9):
        x = x0 + .5 + i * .66
        S.rbox(p, x - .04, x + .04, deck - .02, deck + .1, z0 + .12, z1 - .12, PAINT, S.IRON, r=.008)
    for x in (.7, 1.05):  # landing gear, wound up
        for z in (zm - .7, zm + .7):
            S.rbox(p, x - .05, x + .05, deck - .42, deck - .1, z - .05, z + .05, PAINT, S.IRON, r=.012)
            S.rbox(p, x - .09, x + .09, deck - .46, deck - .42, z - .09, z + .09, PAINT + SHINY + TURN, S.STEEL, r=.008)
    # rear axle under the front of the trailer, twin wheels, mudguards and flaps
    wx = (B[2][0] + B[2][1]) / 2
    S.bar(p, (wx, .56, z0 + .2), (wx, .56, z1 - .2), .09, PAINT, S.IRON, 10)
    for s, z in ((-1, z0 + .24), (1, z1 - .24)):
        S.wheel(p, (wx, .56, z), .56, .3, 'z', 'steel', (.5, .5, .52), sides=(s,))
        S.flare(p, wx, .56, z, .66, .05, S.IRON, n=12)
        S.rbox(p, wx - .74, wx - .7, .12, .9, z - .17, z + .17, FABRIC, S.RUBBER, r=.012)
        S.rbox(p, wx - .752, wx - .742, .2, .36, z - .1, z + .1, PAINT, (.8, .78, .7), r=.004)

    # the cargo that slid out of the back
    for i, (cx, w) in enumerate(((x0 + .36, .66), (x0 + 1.03, .62))):
        crate(p, cx - w / 2, cx + w / 2, 0, .62, z0 + .1, z0 + 1.2, hexc(0xb78f56))
        crate(p, cx - w / 2, cx + w / 2, 0, .58, z1 - 1.2, z1 - .1, hexc(0xa37c48))
        crate(p, cx - .3, cx + .3, .62, 1.12, z0 + .5 + i * .3, z0 + 1.4 + i * .3, hexc(0xad8650))
        details.word(p, 'TNT', (cx, .32, z1 - .088), (1, 0, 0), (0, 1, 0), .034, dred)
    for i in range(16):
        x, z = x0 + p.r.uniform(-.7, .5), zm + p.r.uniform(-.9, 1.3)
        yaw = p.r.uniform(0, 6)
        turn = rot('Y', yaw) @ rot('Z', -90)
        col = (red, gold, hexc(0x2f6fae), (.9, .9, .86))[i % 4]
        p.lathe([(.036, -.16), (.036, .1), (.05, .1), (0, .2)], 9, PAINT, col, at=(x, .05, z), rot=turn)
        S.bar(p, Vector((x, .04, z)) - turn @ Vector((0, .16, 0)), Vector((x, .012, z)) - turn @ Vector((0, .46, 0)), .006, TIMBER, (.7, .55, .34), 4)
    S.pebbles(p, x0 - .6, x0 + .8, z0 - .1, z1 + .1, 22, .03, (.5, .34, .2))
    # mortars on the roof
    for i in range(6):
        x, z = .25 + i * .48, zm + (.25 if i % 2 else -.25)
        S.puck(p, (x, top - .06, z), (0, 1, 0), .17, .05, PAINT + SHINY + TURN, S.STEEL)
        p.lathe([(.13, 0), (.135, .36), (.145, .37), (.105, .38), (.1, .06), (0, .06)], 16, PAINT, (.1, .1, .12), at=(x, top - .04, z))
        p.lathe([(.075, 0), (.075, .25), (.09, .25), (0, .44)], 12, PAINT, gold if i % 3 == 0 else red, at=(x, top + .07, z))

    # ---------------- the cab, swung round to face down the lane
    a0, a1, _, h, c0, c1 = B[3]
    mid = (a0 + a1) / 2
    outline = S.fillet([(c0 + .08, .66, .08), (c0 + .08, h - .03, .22), (c1 - .66, h - .02, .42), (c1 - .28, h - .34, .16), (c1 - .07, 1.66, .1), (c1 - .045, .72, .12)]
                       + [(u, v) for u, v in S.arch(c1 - .68, .5, .6, 12)] + [(c0 + .2, .68)], 6)
    S.shell(p, outline, a0 + .1, a1 - .1, PAINT, cab_blue, r=.17, seg=4, axis='x')
    # windscreen in two panes, leaning back
    za, ya, zb, yb = c1 - .085, 1.74, c1 - .245, 2.34
    out = Vector((0, za - zb, yb - ya)).normalized()
    out = Vector((0, -(zb - za), (yb - ya))).normalized()
    for xa, xb in ((a0 + .24, mid - .035), (mid + .035, a1 - .24)):
        S.pane(p, [(xa, ya, za), (xb, ya, za), (xb, yb, zb), (xa, yb, zb)], out, seal=.022, lift=.012)
        p.tube([Vector((xa + .12, ya + .05, za)) + out * .045, Vector((xa + .62, ya + .24, za - .065)) + out * .045], .011, FABRIC, S.BLACK, 4)
    S.crack(p, (mid - .55, 2.08, (za + zb) / 2 - .02), out, (0, 1, 0), .26, 10)
    S.rbox(p, a0 + .14, a1 - .14, h - .28, h - .2, c1 - .36, c1 - .1, PAINT, shade(cab_blue, .7), r=.03, rot=rot('X', 24))
    for side, x in ((-1, a0 + .1), (1, a1 - .1)):
        S.pane(p, [(x, 1.7, c1 - 1.22), (x, 1.7, c1 - .36), (x, 2.3, c1 - .5), (x, 2.3, c1 - 1.22)], (side, 0, 0), seal=.022, lift=.008)
        S.seam(p, [(x + side * .002, .8, c1 - 1.34), (x + side * .002, 2.42, c1 - 1.34), (x + side * .002, 2.42, c1 - .54), (x + side * .002, 1.62, c1 - .26), (x + side * .002, 1.22, c1 - .22)], .006)
        S.handle(p, (x, 1.52, c1 - 1.15), (side, 0, 0), (0, 0, 1), .16)
        S.mirror(p, (x, 1.95, c1 - .3), side, cab_blue, .2, (.1, .42, .2), 'x')
        S.flare(p, c1 - .68, .5, x + side * .01, .62, .055, S.IRON, axis='x', surf=FABRIC)
        for y in (.46, .66):  # steps behind the front wheel
            S.rbox(p, min(x, x - side * .26), max(x, x - side * .26), y, y + .05, c1 - 1.75, c1 - 1.33, PAINT + SHINY + TURN, S.STEEL, r=.012)
        S.rbox(p, min(x, x + side * .012), max(x, x + side * .012), 1.1, 1.2, c0 + .14, c1 - .24, PAINT, (.9, .86, .74), r=.004)
    # grille, lamps, bumper, plate
    S.rbox(p, a0 + .56, a1 - .56, .86, 1.5, c1 - .09, c1 - .025, FABRIC, S.BLACK, r=.05)
    for i in range(8):
        S.bar(p, (a0 + .62, .92 + i * .072, c1 - .018), (a1 - .62, .92 + i * .072, c1 - .018), .016, METAL, S.CHROME)
    p.tube([(a0 + .56, .86, c1 - .025), (a1 - .56, .86, c1 - .025), (a1 - .56, 1.5, c1 - .025), (a0 + .56, 1.5, c1 - .025), (a0 + .56, .86, c1 - .025)], .026, METAL, S.CHROME, 6)
    for x in (a0 + .34, a1 - .34):
        S.lamp(p, (x, 1.02, c1 - .045), (0, 0, 1), .12)
        S.rbox(p, x - .1, x + .1, 1.2, 1.29, c1 - .08, c1 - .02, PAINT + GLOW, (.55, .26, .02), r=.025)
    S.rbox(p, a0 + .02, a1 - .02, .44, .72, c1 - .2, c1 + .005, PAINT + SHINY + TURN, S.STEEL, r=.1, seg=3)
    for x in (a0 + .5, a1 - .5):
        S.lamp(p, (x, .57, c1 + .002), (0, 0, 1), .06, (.95, .9, .7))
    S.plate(p, (mid, .58, c1 + .006), (0, 0, 1), .5, .13, 'SL-1000')
    for x in (a0 + .5, mid - .5, mid, mid + .5, a1 - .5):
        S.dome(p, (x, h - .05, c1 - .82), (0, 1, 0), .05, .045, PAINT + GLOW, (.6, .3, .03), 8)
    for x in (a0 + .55, a1 - .55):  # air horns
        S.bar(p, (x, h + .02, c0 + .5), (x, h + .025, c1 - 1.2), .035, METAL, S.CHROME, 8)
        p.lathe([(.04, 0), (.055, .08), (.095, .14), (.08, .14), (0, .1)], 12, METAL, S.CHROME, at=(x, h + .025, c1 - 1.22), rot=rot('X', 90))
    # chassis, tanks and wheels
    for x in (a0 + .7, a1 - .7):
        S.rbox(p, x - .08, x + .08, .42, .66, c0 + .15, c1 - .4, PAINT, S.IRON, r=.015)
    S.well(p, c1 - .68, .5, a0 + .42, a1 - .42, .58, axis='x')
    for side, x in ((-1, a0 + .24), (1, a1 - .24)):
        S.wheel(p, (x, .5, c1 - .68), .5, .3, 'x', 'steel', (.5, .5, .52), sides=(side,))
        S.wheel(p, (x, .48, c0 + .56), .48, .36, 'x', 'steel', (.5, .5, .52), sides=(side,))
        p.lathe([(.25, -.42), (.27, -.4), (.27, .4), (.25, .42), (0, .42)], 20, METAL, S.CHROME, at=(x + side * -.02, .54, c0 + 1.2), rot=rot('X', 90))
        for z in (c0 + .95, c0 + 1.45):
            S.ring(p, (x - side * .02, .54, z), (0, 0, 1), .275, .016, PAINT, S.IRON)
    S.bar(p, (a0 + .24, .5, c1 - .68), (a1 - .24, .5, c1 - .68), .07, PAINT, S.IRON, 9)
    S.bar(p, (a0 + .24, .48, c0 + .56), (a1 - .24, .48, c0 + .56), .09, PAINT, S.IRON, 9)
    # exhaust stack up the back corner
    S.bar(p, (a1 - .2, .6, c0 + .02), (a1 - .2, h + .06, c0 + .02), .075, METAL, S.CHROME, 12)
    S.bar(p, (a1 - .2, 1.5, c0 + .02), (a1 - .2, 2.4, c0 + .02), .105, PAINT, S.IRON, 12)
    # air lines to the trailer
    for k, col in enumerate(((.6, .06, .04), (.05, .2, .6), S.BLACK)):
        p.tube([(a0 + .5 + k * .2, 1.6, c0 + .1), (a0 - .15 + k * .1, 1.05 - k * .08, c0 - .12), (x1 - .25, 1.0 + k * .05, z1 - .06), (x1 - .5, 1.3, z1 - .06)], .022, FABRIC, col, 6)
    details.puddle(p, mid, c0 + 1.4, .8, .7, (.015, .012, .01), .006)
    S.glass_litter(p, a0 + .2, a1 - .2, c1 + .05, c1 + .7, 40)
    for side in (-1, 1):  # black skid marks where it swung round
        skid(p, (mid + side * .9, c0 - .1), (mid + side * 2.2, z1 + 2.4), (mid + side * 1.0, z1 + .9))


# ----------------------------------------------------------------- tour bus
@vehicle('Tour bus on its side')
def bus(p, B):
    x0, x1, y0, y1, z0, z1 = B[0]
    blue, cream, under = hexc(0x2b66a3), (.9, .86, .74), (.17, .13, .1)
    face = z1 - .4
    A0, A1, R = x0 + 1.85, x1 - 2.0, .62

    def pit(cx):
        return [(cx - math.cos(a) * R, face - math.sin(a) * R) for a in (i / 12 * math.pi for i in range(13))]

    outline = S.fillet([(x0 + .04, z0 + .34, .42), (x0 + .02, face - .08, .2)] + pit(A0) + pit(A1) + [(x1 - .02, face - .05, .22), (x1 - .04, z0 + .3, .36)], 7)

    def paint(c, n):
        return (PAINT, under) if n.z > .5 and c.z > face - .75 else None

    S.shell(p, outline, .02, y1 - .06, PAINT, blue, r=.22, seg=4, axis='y', paint=paint, warp=S.dent(4, .018, 1.3))
    top = y1 - .058
    # what used to be a side is now the top: windows, pillars, stripe, door
    for i in range(7):
        a = x0 + .62 + i * 1.22
        broke = i in (1, 4, 5)
        loop = [(a, top, z0 + 1.24), (a + 1.06, top, z0 + 1.24), (a + 1.06, top, z0 + .44), (a, top, z0 + .44)]
        if broke:
            S.shards(p, loop, (0, 1, 0), 10)
            p.tube([(a + .3, top + .02, z0 + .5), (a + .42, top + .045, z0 + .9), (a + .7, top + .02, z0 + 1.32), (a + .9, top - .02, z0 + 1.5)], .045, FABRIC, (.55, .2, .16), 6)
        else:
            S.pane(p, loop, (0, 1, 0), seal=.024, lift=.008)
            S.seam(p, [(a + .02, top + .016, z0 + .66), (a + 1.04, top + .016, z0 + .66)], .008)
            if i == 2:
                S.crack(p, (a + .5, top + .008, z0 + .85), (0, 1, 0), (0, 0, -1), .34, 11)
    for z, col, w in ((z0 + 1.5, cream, .24), (z0 + 1.83, (.85, .55, .12), .07)):
        S.rbox(p, x0 + .3, x1 - .3, top - .006, top + .012, z - w / 2, z + w / 2, PAINT, col, r=.004)
    details.word(p, 'STRIKE TOURS', (x0 + 5.2, top + .012, z0 + 1.5), (1, 0, 0), (0, 0, -1), .04, hexc(0x1d4a78), lift=.003)
    z = face - .12
    S.seam(p, [(x0 + .55, top + .006, z), (x0 + .55, top + .006, z0 + .4), (x0 + 1.45, top + .006, z0 + .4), (x0 + 1.45, top + .006, z)], .012) if False else None
    S.bar(p, (x0 + .3, top + .02, face - .22), (x1 - .4, top + .02, face - .22), .018, METAL, S.CHROME)
    S.bolts(p, [(x0 + .4 + i * .42, top, z0 + .32) for i in range(22)], (0, 1, 0), .018)
    for x in (A0, A1):  # skirt lips over the wheel arches
        p.tube([(x - math.cos(a) * (R + .03), y1 - .09, face - math.sin(a) * (R + .03)) for a in (i / 14 * math.pi for i in range(15))], .038, FABRIC, S.BLACK, 6)

    # the wheels lie flat now, one of each pair on top and one against the road
    for x in (A0, A1):
        S.shell(p, [(x - math.cos(a) * (R - .03), face - math.sin(a) * (R - .03)) for a in (i / 10 * math.pi for i in range(11))], .3, y1 - .36, FABRIC, S.BLACK, r=0, axis='y')
        for y, s in ((y1 - .26, 1), (.24, -1)):
            S.wheel(p, (x, y, face), .53, .34, 'y', 'steel', (.55, .56, .58), sides=(s,))
        S.bar(p, (x, .3, face - .02), (x, y1 - .3, face - .02), .085, PAINT, S.IRON, 10)
    S.puck(p, (A1, y1 / 2 - .2, face - .02), (0, 1, 0), .2, .4, PAINT, S.IRON, 14, .7)

    # ---- the underside, towards the house
    for y in (.74, 1.66):
        S.rbox(p, x0 + .5, x1 - .4, y - .07, y + .07, face - .02, face + .13, CONC, (.3, .17, .09), r=.02)
        S.bolts(p, [(x0 + .8 + i * .55, y, face + .132) for i in range(15)], (0, 0, 1), .022, S.IRON)
    for x in (x0 + .7, x0 + 3.0, x0 + 4.3, x0 + 6.2, x1 - .7):
        S.rbox(p, x - .05, x + .05, .5, 1.9, face - .02, face + .09, PAINT, under, r=.015)
    # engine and gearbox at the back
    S.rbox(p, x1 - 1.45, x1 - .55, .55, 1.7, face - .02, face + .2, CONC, (.2, .18, .16), r=.07, seg=3)
    for i in range(6):
        S.rbox(p, x1 - 1.36 + i * .14, x1 - 1.29 + i * .14, .72, 1.54, face + .19, face + .27, PAINT, S.IRON, r=.015)
    S.puck(p, (x1 - 1.62, 1.13, face + .1), (-1, 0, 0), .2, .3, PAINT + SHINY + TURN, S.STEEL, 14, .6)
    S.bar(p, (x1 - 1.9, 1.15, face + .13), (x0 + 5.6, 1.22, face + .13), .055, PAINT, S.IRON, 10)
    for x in (x0 + 5.6, x1 - 1.9):
        S.puck(p, (x, 1.19, face + .13), (1, 0, 0), .095, .09, METAL, S.STEEL, 10, .5)
    # silencer, exhaust, fuel tank and pipes
    p.lathe([(.06, -.62), (.22, -.56), (.235, -.5), (.235, .5), (.22, .56), (.06, .62)], 18, CONC, (.34, .2, .11), at=(x0 + 5.3, 1.9, face + .2), rot=rot('Z', -90))
    p.tube([(x0 + 5.9, 1.9, face + .2), (x1 - 1.6, 2.0, face + .15), (x1 - .3, 2.12, face + .12), (x1 + .05, 2.12, face + .05)], .06, CONC, (.34, .2, .11), 9)
    p.tube([(x0 + 4.68, 1.9, face + .2), (x0 + 4.1, 1.6, face + .14), (x0 + 3.9, 1.2, face + .06)], .06, CONC, (.34, .2, .11), 9)
    S.rbox(p, x0 + 3.25, x0 + 4.75, .2, .62, face - .02, face + .22, PAINT + SHINY + TURN, S.STEEL, r=.09, seg=3)
    for x in (x0 + 3.55, x0 + 4.45):
        S.rbox(p, x - .03, x + .03, .18, .64, face - .02, face + .235, PAINT, S.IRON, r=.01)
    for k, col in enumerate(((.05, .05, .06), (.42, .2, .08), (.05, .05, .06))):
        p.tube([(x0 + .9, .95 + k * .22, face + .02), (x0 + 3, 1.0 + k * .2, face + .09), (x0 + 5.5, .85 + k * .3, face + .05), (x1 - 1.5, .9 + k * .24, face + .08)], .02, FABRIC, col, 5)

    # ---- the nose
    mid = y1 / 2
    for ya, yb in ((.2, mid - .05), (mid + .05, y1 - .22)):
        S.pane(p, [(x0 + .015, ya, z0 + .55), (x0 + .015, ya, z0 + 1.45), (x0 + .015, yb, z0 + 1.45), (x0 + .015, yb, z0 + .55)], (-1, 0, 0), seal=.026, lift=.014)
    S.crack(p, (x0 - .01, .75, z0 + .95), (-1, 0, 0), (0, 0, -1), .45, 12)
    for y in (.55, y1 - .62):
        p.tube([(x0 - .03, y, z0 + 1.48), (x0 - .045, y + .35, z0 + .95)], .014, FABRIC, S.BLACK, 4)
    S.rbox(p, x0 - .03, x0 + .03, .5, y1 - .55, z0 + .22, z0 + .45, FABRIC, S.BLACK, r=.012)
    details.word(p, 'SPECIAL', (x0 - .031, mid, z0 + .335), (0, 1, 0), (1, 0, 0), .028, (.98, .6, .12), PAINT + GLOW)
    for y in (.42, y1 - .48):
        S.lamp(p, (x0 + .0, y, face - .28), (-1, 0, 0), .13)
        S.lamp(p, (x0 + .0, y + .02, face - .56), (-1, 0, 0), .07, S.AMBER)
    S.rbox(p, x0 - .09, x0 + .06, .1, y1 - .16, face - .14, face + .04, FABRIC, S.BLACK, r=.06, seg=3)
    S.plate(p, (x0 - .001, mid, face - .46), (-1, 0, 0), .46, .13)
    for y in (.16, y1 - .2):  # wing mirrors, one snapped
        S.mirror(p, (x0 + .1, y, z0 + 1.5), -1, blue, .2 if y > 1 else .12, (.07, .3, .16), 'x')
    # ---- the tail
    S.pane(p, [(x1 - .03, .35, z0 + .5), (x1 - .03, .35, z0 + 1.3), (x1 - .03, y1 - .38, z0 + 1.3), (x1 - .03, y1 - .38, z0 + .5)], (1, 0, 0), seal=.026, lift=.014)
    for y in (.3, y1 - .36):
        S.lamp(p, (x1 - .02, y, face - .3), (1, 0, 0), .1, S.TAIL)
        S.lamp(p, (x1 - .02, y, face - .56), (1, 0, 0), .07, S.AMBER)
    for i in range(9):
        S.rbox(p, x1 - .04, x1 + .006, .6 + i * .14, .66 + i * .14, face - .6, face - .12, FABRIC, S.BLACK, r=.014)
    # ---- what came out of it, and the scrape it left
    for i, (dx, dz, col) in enumerate(((1.1, .7, (.6, .12, .1)), (1.9, .95, (.85, .6, .12)), (5.9, .75, (.1, .4, .42)), (6.6, 1.0, (.16, .16, .2)))):
        suitcase(p, x0 + dx, z1 - .2 + dz * .7, col, 20 + i * 57)
    S.glass_litter(p, x0 - .6, x0 + .2, z0, z1, 70)
    S.glass_litter(p, x0 + .6, x1 - .6, z0 - .5, z0, 60)
    S.pebbles(p, x0 - .5, x1 + .5, z1 - .25, z1 + .25, 60, .035, (.3, .3, .32))
    for k in range(4):
        z = z0 + .5 + k * .5
        skid(p, (x1 - .1, z), (x1 + 2.6, z + .5), (x1 + 1.4, z + .05))
    details.puddle(p, x1 - .8, z1 + .1, .9, .45, (.015, .012, .01), .006)


# ------------------------------------------------------------------- pickup
@vehicle('Pickup in the ditch')
def pickup(p, B):
    green, dgreen = hexc(0x54734a), hexc(0x3c5436)
    bed, cab, hood = B
    x0, x1, z0, z1 = bed[0], hood[1], bed[4], bed[5]
    zm = (z0 + z1) / 2
    rx, fx, R = x0 + .78, x1 - .66, .43

    # the front half: doors, wings and bonnet in one pressing
    body = S.fillet([(bed[1], .42), (bed[1], 1.14), (x1 - 1.45, 1.13, .08), (x1 - 1.25, 1.04, .1), (x1 - .25, .99, .18), (x1 - .04, .85, .1), (x1 - .04, .46, .06), (x1 - .14, .42)]
                    + S.arch(fx, .44, .53, 12) + [(x1 - 1.3, .36)], 5)
    S.shell(p, body, zm - .91, zm + .91, PAINT, green, r=.11, seg=4)
    # cab
    zat = lambda y: .86 * (1 - max(0, y - 1.12) * .13)
    S.shell(p, S.fillet([(bed[1] + .04, 1.08), (bed[1] + .1, cab[3] - .02, .16), (cab[1] - .5, cab[3], .2), (cab[1] + .08, 1.1)], 5), -.86, .86, PAINT, green, r=.09, seg=3,
            warp=lambda co: Vector((co.x, co.y, zm + co.z * zat(co.y) / .86)))
    a, b = Vector((cab[1] + .03, 1.18, 0)), Vector((cab[1] - .39, 1.84, 0))
    out = Vector((b.y - a.y, a.x - b.x, 0)).normalized()
    S.pane(p, [(a.x, a.y, zm - zat(a.y) + .1), (a.x, a.y, zm + zat(a.y) - .1), (b.x, b.y, zm + zat(b.y) - .1), (b.x, b.y, zm - zat(b.y) + .1)], out, seal=.02, lift=.012)
    S.crack(p, (cab[1] - .2, 1.53, zm + .25), out, (0, 1, 0), .24, 9)
    S.pane(p, [(bed[1] + .065, 1.3, zm - .6), (bed[1] + .065, 1.3, zm + .6), (bed[1] + .09, 1.76, zm + .56), (bed[1] + .09, 1.76, zm - .56)], (-1, 0, 0), seal=.02)
    for s in (-1, 1):
        S.pane(p, [(x, y, zm + s * zat(y)) for x, y in ((bed[1] + .2, 1.24), (cab[1] - .14, 1.24), (cab[1] - .5, 1.8), (bed[1] + .22, 1.8))], (0, .15, s), seal=.018)
        face = zm + s * .912
        S.seam(p, [(bed[1] + .08, .5, face), (bed[1] + .08, 1.1, face), (x1 - 1.42, 1.09, face), (x1 - 1.32, .5, face), (bed[1] + .08, .5, face)], .006)
        S.handle(p, (bed[1] + .34, .94, face), (0, 0, s))
        S.mirror(p, (cab[1] - .02, 1.2, zm + s * .88), s, dgreen, .16 if s > 0 else .1, (.08, .2, .12))
        S.flare(p, fx, .44, zm + s * .9, .555, .06, S.IRON, surf=FABRIC)
        S.lamp(p, (x1 - .045, .76, zm + s * .58), (1, 0, 0), .11)
        S.lamp(p, (x1 - .05, .76, zm + s * .8), (1, 0, 0), .05, S.AMBER)
        # running boards
        S.rbox(p, bed[1] + .05, x1 - 1.3, .3, .38, zm + s * .98 - .09, zm + s * .98 + .09, PAINT + SHINY + TURN, S.STEEL, r=.03)
    for i in range(3):
        S.seam(p, [(x1 - 1.2 + i * .1, 1.075 - i * .006, zm - .5), (x1 - 1.2 + i * .1, 1.075 - i * .006, zm + .5)], .012)
    S.seam(p, [(x1 - 1.35, 1.1, zm - .62), (x1 - .3, .995, zm - .62), (x1 - .3, .995, zm + .62), (x1 - 1.35, 1.1, zm + .62)], .006)

    # the bed: two sides, a floor, a tailgate
    side = S.fillet([(x0 + .03, .52, .06), (x0 + .03, 1.14, .07), (bed[1] - .03, 1.15, .03), (bed[1] - .03, .38), (rx + .6, .38)] + S.arch(rx, .44, .53, 12) + [(x0 + .14, .46)], 4)
    for s in (-1, 1):
        a_, b_ = sorted((zm + s * .93, zm + s * .76))
        S.shell(p, side, a_, b_, PAINT, green, r=.045, seg=3)
        S.rbox(p, x0 + .06, bed[1] - .06, 1.135, 1.175, zm + s * .845 - .06, zm + s * .845 + .06, FABRIC, S.BLACK, r=.016)
        S.flare(p, rx, .44, zm + s * .93, .555, .06, S.IRON, surf=FABRIC)
        S.seam(p, [(x0 + .25, .93, zm + s * .935), (bed[1] - .18, .93, zm + s * .935)], .009, col=dgreen)
    S.rbox(p, x0 + .1, bed[1], .6, .72, zm - .78, zm + .78, PAINT, dgreen, r=.01)
    for i in range(9):
        S.rbox(p, x0 + .14, bed[1] - .06, .715, .74, zm - .72 + i * .18 - .03, zm - .72 + i * .18 + .03, PAINT, shade(dgreen, .85), r=.01)
    S.rbox(p, x0 - .005, x0 + .09, .58, 1.1, zm - .75, zm + .75, PAINT, green, r=.03)
    S.seam(p, [(x0 - .008, .66, zm - .66), (x0 - .008, 1.0, zm - .66), (x0 - .008, 1.0, zm + .66), (x0 - .008, .66, zm + .66), (x0 - .008, .66, zm - .66)], .01, col=dgreen)
    S.handle(p, (x0 - .006, .96, zm), (-1, 0, 0), (0, 0, 1), .18)
    details.word(p, 'RANCH', (x0 - .007, .83, zm), (0, 0, 1), (0, 1, 0), .042, (.82, .8, .7))
    for s in (-1, 1):
        S.rbox(p, x0 - .02, x0 + .05, .72, 1.02, zm + s * .84 - .06, zm + s * .84 + .06, PAINT, S.TAIL, r=.03)
    # roll bar
    p.tube([(bed[1] - .12, 1.12, zm - .8), (bed[1] - .14, 1.72, zm - .72), (bed[1] - .14, 1.78, zm - .4), (bed[1] - .14, 1.78, zm + .4), (bed[1] - .14, 1.72, zm + .72), (bed[1] - .12, 1.12, zm + .8)], .042, METAL, S.CHROME, 9)
    for s in (-.3, 0, .3):
        S.lamp(p, (bed[1] - .1, 1.84, zm + s), (1, 0, 0), .06, (1, .9, .6))

    # nose
    S.rbox(p, x1 - .075, x1 - .015, .56, .9, zm - .42, zm + .42, FABRIC, S.BLACK, r=.04)
    for i in range(5):
        S.bar(p, (x1 - .008, .6 + i * .062, zm - .4), (x1 - .008, .6 + i * .062, zm + .4), .012, METAL, S.CHROME)
    p.tube([(x1 - .012, .56, zm - .42), (x1 - .012, .56, zm + .42), (x1 - .012, .9, zm + .42), (x1 - .012, .9, zm - .42), (x1 - .012, .56, zm - .42)], .018, METAL, S.CHROME, 6)
    S.rbox(p, x1 - .14, x1 + .015, .36, .54, zm - .96, zm + .96, PAINT + SHINY + TURN, S.STEEL, r=.07, seg=3)
    S.rbox(p, x0 - .02, x0 + .1, .38, .5, zm - .9, zm + .9, PAINT + SHINY + TURN, S.STEEL, r=.05, seg=3)
    p.tube([(x1 - .02, .46, zm - .45), (x1 + .06, .46, zm - .45), (x1 + .06, .92, zm - .4), (x1 + .06, .92, zm + .4), (x1 + .06, .46, zm + .45), (x1 - .02, .46, zm + .45)], .03, PAINT, S.IRON, 7)
    S.plate(p, (x1 + .017, .45, zm), (1, 0, 0), .4, .11)

    # underneath and wheels; the near front one has burst
    S.rbox(p, x0 + .2, x1 - .25, .3, .46, zm - .5, zm + .5, PAINT, S.IRON, r=.04)
    for x in (rx, fx):
        S.well(p, x, .44, zm - .7, zm + .7, .52)
        S.bar(p, (x, R, zm - .8), (x, R, zm + .8), .055, PAINT, S.IRON, 8)
        for s in (-1, 1):
            S.wheel(p, (x, R, zm + s * .82), R, .28, 'z', 'steel', (.62, .6, .55), flat=.22 if (x == fx and s > 0) else 0, sides=(s,))
    S.wheel(p, (x1 - .2, .15, z1 + .35), .4, .26, 'y', 'steel', (.62, .6, .55))

    # load
    crate(p, x0 + .2, x0 + 1.0, .73, 1.3, zm - .7, zm + .05)
    p.lathe([(.27, 0), (.3, .02), (.3, .16), (.315, .18), (.3, .2), (.3, .38), (.315, .4), (.3, .42), (.3, .54), (.27, .56), (0, .56)], 18, CONC, (.36, .18, .09), at=(x0 + 1.45, .73, zm + .45))
    S.rbox(p, x0 + .25, x0 + .5, .73, 1.08, zm + .35, zm + .62, PAINT, (.55, .08, .05), r=.05, seg=3)
    p.tube([(x0 + .3, 1.08, zm + .42), (x0 + .3, 1.15, zm + .48), (x0 + .46, 1.15, zm + .48), (x0 + .46, 1.08, zm + .42)], .018, PAINT, (.55, .08, .05), 6)
    p.tube([(x0 + .15, .76, zm + .2), (x0 + .9, .8, zm + .66), (x0 + 1.7, .77, zm + .15)], .017, TIMBER, (.6, .42, .22), 6)
    S.rbox(p, x0 + 1.66, x0 + 1.9, .73, .76, zm + .04, zm + .3, PAINT + SHINY + TURN, S.STEEL, r=.012)
    # the ditch it went into
    for _ in range(26):
        x, z = p.r.uniform(x0 - .7, x1 + .9), zm + p.r.choice((-1, 1)) * p.r.uniform(.95, 1.55)
        S.tuft(p, x, z, p.r.uniform(.14, .34), 8, (.62, .7, .3))
    for _ in range(18):
        p.rock((x1 + p.r.uniform(-.3, .7), -.05, zm + p.r.uniform(-1.0, 1.0)), (p.r.uniform(.2, .45), p.r.uniform(.1, .24), p.r.uniform(.2, .45)), (.42, .29, .18), p.r.random() * 40, 2, SAND)
    S.glass_litter(p, x1 - .2, x1 + .5, zm - .7, zm + .7, 30)
    for s in (-.82, .82):
        skid(p, (x0 + .2, zm + s), (x0 - 2.8, zm + s * 1.9), (x0 - 1.2, zm + s * .8))


# ------------------------------------------------------------- cement mixer
@vehicle('Cement mixer, overturned')
def mixer(p, B):
    x0, x1, _, h, z0, z1 = B[0]
    orange, white, dorange = hexc(0xce7426), (.86, .83, .74), hexc(0x9c541a)
    zm = (z0 + z1) / 2
    wide = 2.2
    # ---- the cab on its side: roof towards the house, wheels to the cliff road
    cab = S.fillet([(x0 + .06, z0 + .55, .22), (x0 + .03, z1 - .9, .12), (x0 + .5, z1 - .22, .42), (x0 + 1.95, z1 - .18, .16), (x0 + 1.98, z0 + .55, .1),
                    (x0 + 1.66, z0 + .55)] + [(x0 + 1.05 + math.cos(a) * .6, z0 + .55 + math.sin(a) * .6) for a in (i / 10 * math.pi for i in range(11))] + [(x0 + .42, z0 + .55)], 6)
    S.shell(p, cab, .02, wide, PAINT, orange, r=.2, seg=4, axis='y', warp=S.dent(8, .02, 1.5))
    top = wide + .002
    S.pane(p, [(x0 + .42, top, z1 - .98), (x0 + .7, top, z1 - .46), (x0 + 1.55, top, z1 - .44), (x0 + 1.55, top, z1 - .98)], (0, 1, 0), seal=.022, lift=.01)
    S.crack(p, (x0 + 1.05, top + .005, z1 - .72), (0, 1, 0), (0, 0, 1), .28, 10)
    S.seam(p, [(x0 + .3, top, z0 + .7), (x0 + .3, top, z1 - .9), (x0 + .66, top, z1 - .32), (x0 + 1.7, top, z1 - .32), (x0 + 1.7, top, z0 + .7)], .009)
    S.handle(p, (x0 + 1.45, top, z1 - 1.18), (0, 1, 0), (1, 0, 0), .18)
    S.flare(p, x0 + 1.05, z0 + .55, top - .02, .63, .055, S.IRON, axis='y', surf=FABRIC)
    for ya, yb in ((.28, wide / 2 - .06), (wide / 2 + .06, wide - .28)):
        S.pane(p, [(x0 + .032, ya, z1 - 1.75), (x0 + .032, ya, z1 - 1.0), (x0 + .032, yb, z1 - 1.0), (x0 + .032, yb, z1 - 1.75)], (-1, 0, 0), seal=.024, lift=.012)
    for y in (.4, wide - .4):
        S.lamp(p, (x0 + .03, y, z0 + .9), (-1, 0, 0), .12)
        S.lamp(p, (x0 + .03, y, z0 + 1.2), (-1, 0, 0), .06, S.AMBER)
    for i in range(6):
        S.rbox(p, x0 - .002, x0 + .05, .7 + i * .15, .76 + i * .15, z0 + .78 + .5, z0 + .78 + .5, FABRIC, S.BLACK, r=0)
        S.bar(p, (x0 + .005, .72 + i * .15, z0 + 1.0), (x0 + .005, .72 + i * .15, z0 + 1.45), .02, METAL, S.CHROME)
    S.rbox(p, x0 - .08, x0 + .14, .08, wide - .08, z0 + .4, z0 + .68, PAINT + SHINY + TURN, S.STEEL, r=.09, seg=3)
    S.mirror(p, (x0 + .25, wide - .1, z1 - .95), -1, S.BLACK, .24, (.09, .34, .18), 'x')
    for y, s in ((wide - .28, 1), (.24, -1)):
        S.wheel(p, (x0 + 1.05, y, z0 + .55), .52, .34, 'y', 'steel', (.6, .5, .4), sides=(s,))
    S.bar(p, (x0 + 1.05, .3, z0 + .55), (x0 + 1.05, wide - .3, z0 + .55), .08, PAINT, S.IRON, 9)

    # ---- chassis, rear axle and the drum's cradle
    for y in (.5, 1.62):
        S.rbox(p, x0 + 1.9, x1 - .5, y - .09, y + .09, z0 + .42, z0 + .66, PAINT, S.IRON, r=.02)
        S.bolts(p, [(x0 + 2.2 + i * .4, y + .092, z0 + .54) for i in range(10)], (0, 1, 0), .022)
    for x in (x0 + 2.4, x0 + 3.9):
        S.rbox(p, x - .07, x + .07, .5, 1.62, z0 + .44, z0 + .62, PAINT, S.IRON, r=.02)
    for x in (x1 - 1.55, x1 - .55):
        for y, s in ((wide - .2, 1), (.22, -1)):
            S.wheel(p, (x, y, z0 + .55), .48, .32, 'y', 'steel', (.6, .5, .4), sides=(s,))
        S.bar(p, (x, .26, z0 + .55), (x, wide - .25, z0 + .55), .075, PAINT, S.IRON, 9)

    # ---- the drum, rolled half off: a clean spiral of white on orange
    ctr, turn = Vector((x0 + 2.12, 1.38, zm + .22)), rot('Y', -6) @ rot('Z', -90)
    keys = [(.55, 0), (.9, .25), (1.18, .7), (1.32, 1.3), (1.33, 1.75), (1.22, 2.3), (.98, 2.85), (.72, 3.3), (.56, 3.62), (.54, 3.75)]
    prof = []
    for (ra, ya), (rb, yb) in zip(keys, keys[1:]):
        prof += [(ra + (rb - ra) * k / 4, ya + (yb - ya) * k / 4) for k in range(4)]
    prof.append(keys[-1])
    segs = 48
    rows = []
    for r, y in prof:
        lead = y / 3.75 * 1.55
        rows.append([ctr + turn @ Vector((math.cos((i / segs - lead) * math.tau) * r, y, math.sin((i / segs - lead) * math.tau) * r)) for i in range(segs)])
    bm = bmesh.new()
    vs = [[bm.verts.new(v) for v in row] for row in rows]
    stripes = {}
    for j in range(len(rows) - 1):
        for i in range(segs):
            f = bm.faces.new((vs[j][i], vs[j + 1][i], vs[j + 1][(i + 1) % segs], vs[j][(i + 1) % segs]))
            stripes[len(stripes)] = white if i % 24 < 8 else orange
    ends = [bm.faces.new(vs[0]), bm.faces.new(vs[-1][::-1])]
    bm.verts.index_update()
    faces = [[v.index for v in f.verts] for f in bm.faces]
    p.add([v.co.copy() for v in bm.verts], faces, PAINT, [stripes.get(i, dorange) for i in range(len(faces))])
    bm.free()
    axis = turn @ Vector((0, 1, 0))
    for d, r in ((.62, 1.17), (2.72, 1.1)):
        S.ring(p, ctr + axis * d, axis, r + .03, .065, PAINT + SHINY + TURN, S.STEEL, 40, 8)
    S.ring(p, ctr + axis * .28, axis, .96, .05, PAINT, S.IRON, 36)
    for i in range(36):
        m = S.turn_to(axis)
        a = i / 36 * math.tau
        q = ctr + axis * .28 + m @ Vector((math.cos(a) * 1.02, 0, math.sin(a) * 1.02))
        S.puck(p, q, m @ Vector((math.cos(a), 0, math.sin(a))), .035, .07, PAINT, S.IRON, 6)
    mouth = ctr + axis * 3.75
    S.ring(p, mouth, axis, .55, .06, PAINT + SHINY + TURN, S.STEEL, 28, 8)
    S.puck(p, ctr + axis * 3.7, axis, .5, .02, FABRIC, (.02, .018, .016), 24)
    for i in range(3):  # inspection hatch and patches of set cement
        S.puck(p, ctr + axis * (1.5 + i * .012) + Vector((0, 1.33, 0)), (0, 1, 0), .26 - i * .06, .02 + i * .006, PAINT + SHINY + TURN, S.STEEL, 14)
    for _ in range(46):
        m = S.turn_to(axis)
        t, a = p.r.uniform(2.9, 3.7), p.r.uniform(0, math.tau)
        r = 1.0 - (t - 2.9) * .55
        q = ctr + axis * t + m @ Vector((math.cos(a) * r, 0, math.sin(a) * r))
        p.rock(q - Vector((0, .03, 0)), (p.r.uniform(.04, .13), .05, p.r.uniform(.04, .13)), (.55, .53, .49), p.r.random() * 30, 1, CONC)
    # chute, hanging from the mouth
    base = mouth + Vector((-.15, -.5, .15))
    path = [base, base + Vector((.3, -.3, .35)), Vector((x1 - .35, .36, zm + .95)), Vector((x1 - .05, .1, zm + 1.2))]
    rows = []
    for i, q in enumerate(path):
        t = (path[min(i + 1, len(path) - 1)] - path[max(0, i - 1)]).normalized()
        u = t.cross(Vector((0, 1, 0))).normalized()
        w = u.cross(t).normalized()
        rows.append([q + u * math.cos(a) * .24 - w * math.sin(a) * .18 for a in (k / 8 * math.pi for k in range(9))])
    S.loft(p, rows, METAL, S.STEEL, caps=False, closed=False)
    for side in (0, 8):
        p.tube([r[side] for r in rows], .022, PAINT, orange, 5)
    # ladder, water tank and pipes
    for z in (zm - 1.1, zm - .7):
        S.bar(p, (x0 + 2.2, .0, z), (x0 + 2.45, 2.45, z), .025, METAL, S.STEEL)
    for i in range(9):
        y = .2 + i * .26
        S.bar(p, (x0 + 2.2 + .25 * y / 2.45, y, zm - 1.1), (x0 + 2.2 + .25 * y / 2.45, y, zm - .7), .018, METAL, S.STEEL)
    p.lathe([(.3, -.5), (.36, -.46), (.36, .46), (.3, .5), (0, .5)], 20, PAINT, orange, at=(x1 - 1.05, 1.9, z0 + .55), rot=rot('X', 90))
    for z in (z0 + .25, z0 + .85):
        S.ring(p, (x1 - 1.05, 1.9, z), (0, 0, 1), .37, .02, PAINT, S.IRON)
    p.tube([(x1 - 1.05, 1.56, z0 + .7), (x1 - 1.3, 1.1, z0 + .8), (x1 - 2.2, .8, zm - .2), (x0 + 2.4, .75, z0 + .7)], .035, FABRIC, S.BLACK, 7)
    # the load it lost: a set slab with a ragged edge, lumps and splashes
    for k, (cx, cz, rx, rz, y) in enumerate(((x1 - .45, zm + .75, 1.0, .85, .03), (x1 - .15, zm + .15, .65, .7, .055), (x1 - .6, zm + 1.2, .55, .4, .045))):
        details.puddle(p, cx, cz, rx, rz, (.5 - k * .03, .48 - k * .03, .45 - k * .03), y, CONC)
    for i, (dx, dz, s) in enumerate(((-.5, .2, .55), (-.15, -.55, .42), (-.95, .85, .35), (-.2, .6, .3), (-.7, -.2, .22))):
        p.rock((x1 + dx, -.06, zm + dz), (s * 1.2, s * .6, s), (.56, .54, .5), 3 + i, 3, CONC)
    S.pebbles(p, x1 - 1.6, x1 + .6, zm - .6, z1 + .4, 60, .045, (.52, .5, .46))
    S.glass_litter(p, x0 - .5, x0 + .2, zm - .8, zm + .8, 40)
    details.puddle(p, x0 + 2.2, z0 + .7, .8, .6, (.015, .012, .01), .006)


# --------------------------------------------------------------------- van
@vehicle('Catering van')
def van(p, B):
    x0, x1, _, h, z0, z1 = B[0]
    cream, red = hexc(0xe4dcc8), hexc(0xb8382c)
    front, back = z1 - .14, z0 + .05
    zm, hw = (front + back) / 2, (front - back) / 2
    rx, fx, R = x0 + .9, x1 - .74, .42
    body = S.fillet([(x0 + .02, .5, .1), (x0 + .02, h - .02, .26), (x1 - 1.14, h - .02, .5), (x1 - .46, 1.36, .2), (x1 - .04, 1.12, .2), (x1 - .02, .5, .1), (x1 - .14, .42)]
                    + S.arch(fx, .42, .52, 12) + [(x0 + 1.6, .42)] + S.arch(rx, .42, .52, 12) + [(x0 + .12, .42)], 6)
    S.shell(p, body, back, front, PAINT, cream, r=.17, seg=4)
    a, b = Vector((x1 - 1.02, 2.06, 0)), Vector((x1 - .53, 1.45, 0))
    out = Vector((a.y - b.y, b.x - a.x, 0)).normalized()
    S.pane(p, [(b.x, b.y, back + .2), (b.x, b.y, front - .2), (a.x, a.y, front - .2), (a.x, a.y, back + .2)], out, seal=.022, lift=.016)
    for z in (zm - .4, zm + .3):
        p.tube([Vector((b.x - .02, b.y + .04, z)) + out * .04, Vector((b.x - .32, b.y + .42, z + .3)) + out * .045], .012, FABRIC, S.BLACK, 4)
    for s, z in ((-1, back), (1, front)):
        S.pane(p, [(x1 - 1.56, 1.36, z), (x1 - .7, 1.36, z), (x1 - 1.12, 1.9, z), (x1 - 1.56, 1.9, z)], (0, 0, s), seal=.02, lift=.008)
        S.seam(p, [(x1 - 1.66, .5, z), (x1 - 1.66, 1.98, z), (x1 - 1.14, 1.98, z), (x1 - .6, 1.3, z), (x1 - .66, .72, z)], .006)
        S.handle(p, (x1 - 1.45, 1.16, z), (0, 0, s))
        S.mirror(p, (x1 - .56, 1.36, z), s, red, .12, (.08, .26, .1))
        S.flare(p, fx, .42, z, .54, .05, S.IRON, surf=FABRIC)
        S.flare(p, rx, .42, z, .54, .05, S.IRON, surf=FABRIC)
        for y, w, col in ((.93, .14, red), (1.06, .035, red)):
            S.rbox(p, x0 + .08, x1 - .1, y - w / 2, y + w / 2, z + s * .001 - .006, z + s * .001 + .006, PAINT, col, r=.003)
    # the serving hatch: opening, shelf, stock and the flap propped up as an awning
    a_, b_ = x0 + .5, x1 - 1.9
    S.rbox(p, a_, b_, 1.16, 1.86, front - .012, front + .012, FABRIC, (.015, .012, .012), r=.008)
    p.tube([(a_, 1.16, front + .014), (b_, 1.16, front + .014), (b_, 1.86, front + .014), (a_, 1.86, front + .014), (a_, 1.16, front + .014)], .026, METAL, S.CHROME, 6)
    for y in (1.46,):
        S.rbox(p, a_ + .06, b_ - .06, y, y + .02, front + .004, front + .045, PAINT + SHINY + TURN, S.STEEL, r=.006)
    for i in range(9):
        x = a_ + .18 + i * (b_ - a_ - .36) / 8
        p.lathe([(.035, 0), (.04, .02), (.04, .12), (.02, .17), (.016, .22), (.02, .23), (0, .235)], 10, PAINT,
                ((.6, .3, .05), (.12, .34, .12), (.7, .08, .06), (.85, .82, .7))[i % 4], at=(x, 1.482, front + .035))
    S.rbox(p, a_ - .08, b_ + .08, 1.08, 1.14, front - .02, z1 + .02, TIMBER, (.62, .44, .26), r=.02)
    for x in (a_ + .15, b_ - .15):
        p.tube([(x, .86, front), (x, 1.08, z1 - .02)], .018, PAINT, S.IRON, 5)
    for i in range(6):
        x = a_ + .14 + i * .34
        if i % 2:
            details.can(p, x, z1 + .05, 0, (.6, .1, .08)) if False else p.lathe([(.035, 0), (.04, .1), (.035, .11), (0, .11)], 10, PAINT, (.85, .82, .74), at=(x, 1.14, z1 - .06))
        else:
            p.lathe([(.03, 0), (.06, .02), (.07, .1), (.062, .1), (0, .08)], 12, PAINT, (.9, .55, .6), at=(x, 1.14, z1 - .07))
            S.dome(p, (x, 1.23, z1 - .07), (0, 1, 0), .062, .07, PAINT, (.94, .88, .76), 10)
            S.dome(p, (x, 1.3, z1 - .07), (0, 1, 0), .018, .02, PAINT, (.75, .05, .05), 6)
    n = 11
    step = (b_ - a_ + .2) / n
    for i in range(n):  # striped canvas with a scalloped hem
        u = a_ - .1 + i * step
        col = red if i % 2 == 0 else (.92, .9, .82)
        rows = []
        for k in range(6):
            t = k / 5
            y = 1.98 - .14 * t * t - .02 * t
            z = front + .02 + .42 * t
            rows.append([Vector((u, y - (.0), z)), Vector((u + step / 2, y + .006, z)), Vector((u + step, y, z))])
        S.loft(p, rows, FABRIC, col, caps=False, closed=False)
        e = rows[-1]
        p.add([e[0], e[2], e[2] + Vector((-step * .2, -.09, .004)), e[1] + Vector((0, -.12, .004)), e[0] + Vector((step * .2, -.09, .004))], [(0, 1, 2, 3, 4)], FABRIC, col)
    for x in (a_ - .08, b_ + .08):
        p.tube([(x, 1.2, front), (x, 1.82, front + .42)], .014, METAL, S.CHROME, 5)
    details.word(p, 'SWEET EATS', ((a_ + b_) / 2, 2.07, front + .004), (1, 0, 0), (0, 1, 0), .03, red)
    S.puck(p, (x0 + .28, 1.62, front), (0, 0, 1), .2, .03, PAINT, (.9, .52, .58), 24)
    S.puck(p, (x0 + .28, 1.62, front + .03), (0, 0, 1), .075, .006, PAINT, cream, 16)
    S.ring(p, (x0 + .28, 1.62, front + .032), (0, 0, 1), .135, .034, PAINT, (.92, .48, .55), 24, 8)
    for _ in range(26):
        an, rr = p.r.uniform(0, 6.3), p.r.uniform(.11, .165)
        c = Vector((x0 + .28 + math.cos(an) * rr, 1.62 + math.sin(an) * rr, front + .068))
        p.tube([c, c + Vector((p.r.uniform(-.025, .025), p.r.uniform(-.025, .025), 0))], .005, PAINT, ((.95, .9, .2), (.2, .6, .9), (.95, .95, .95))[p.r.randrange(3)], 4)
    S.rbox(p, b_ + .16, b_ + .52, 1.1, 1.72, front - .005, front + .022, TIMBER, (.32, .2, .11), r=.012)
    S.rbox(p, b_ + .19, b_ + .49, 1.13, 1.69, front + .018, front + .03, FABRIC, (.03, .035, .03), r=.004)
    details.word(p, 'MENU', (b_ + .34, 1.62, front + .031), (1, 0, 0), (0, 1, 0), .016, (.92, .9, .85))
    for i in range(5):
        S.bar(p, (b_ + .23, 1.5 - i * .075, front + .032), (b_ + .23 + p.r.uniform(.12, .2), 1.5 - i * .075, front + .032), .005, PAINT, (.8, .8, .76), 3)
    # nose and tail
    S.rbox(p, x1 - .05, x1 + .006, .72, .98, zm - .46, zm + .46, FABRIC, S.BLACK, r=.035)
    for i in range(5):
        S.bar(p, (x1 + .01, .75 + i * .052, zm - .43), (x1 + .01, .75 + i * .052, zm + .43), .01, METAL, S.CHROME)
    for s in (-1, 1):
        S.lamp(p, (x1 - .03, .84, zm + s * (hw - .26)), (1, 0, 0), .11)
        S.rbox(p, x0 - .012, x0 + .03, .72, 1.02, zm + s * (hw - .2) - .06, zm + s * (hw - .2) + .06, PAINT, S.TAIL, r=.024)
    S.rbox(p, x1 - .14, x1 + .02, .4, .62, back + .03, front - .03, PAINT + SHINY + TURN, S.STEEL, r=.08, seg=3)
    S.rbox(p, x0 - .02, x0 + .1, .4, .56, back + .03, front - .03, PAINT, S.IRON, r=.05, seg=3)
    S.plate(p, (x1 + .022, .5, zm), (1, 0, 0), .44, .12, 'EATS-1')
    S.plate(p, (x0 - .022, .66, zm), (-1, 0, 0), .44, .12, 'EATS-1')
    S.seam(p, [(x0 + .016, .6, zm), (x0 + .016, 1.95, zm)], .007)
    for z in (zm - .5, zm + .5):
        S.pane(p, [(x0 + .016, 1.3, z - .36), (x0 + .016, 1.3, z + .36), (x0 + .016, 1.85, z + .36), (x0 + .016, 1.85, z - .36)], (-1, 0, 0), seal=.018)
    # roof
    for x in (x0 + .9, x0 + 2.2):
        S.rbox(p, x - .24, x + .24, h - .03, h + .06, zm - .28, zm + .28, PAINT + SHINY + TURN, S.STEEL, r=.04, seg=3)
    for i in range(14):
        S.rbox(p, x0 + .35 + i * .22, x0 + .4 + i * .22, h - .028, h - .008, back + .25, back + .55, PAINT, shade(cream, .9), r=.008)
    # running gear
    S.rbox(p, x0 + .15, x1 - .2, .32, .5, back + .3, front - .3, PAINT, S.IRON, r=.03)
    for x in (rx, fx):
        S.well(p, x, .42, back + .2, front - .2, .51)
        S.bar(p, (x, R, back + .12), (x, R, front - .12), .05, PAINT, S.IRON, 8)
        S.wheel(p, (x, R, back + .15), R, .27, 'z', 'steel', (.78, .76, .7), hub=red, sides=(-1,))
        S.wheel(p, (x, R, front - .15), R, .27, 'z', 'steel', (.78, .76, .7), hub=red, sides=(1,))
    S.glass_litter(p, x0 + .3, x0 + 2.6, z1 + .05, z1 + .55, 26)
    details.litter(p, x0 - .4, x1 + .4, z1 - .1, z1 + .8, 40, .035, [(.92, .9, .82), (.8, .2, .15), (.95, .75, .2)])
