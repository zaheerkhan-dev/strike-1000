"""The smaller machines, the two tall trucks and the boats."""
import math

import bmesh
from mathutils import Vector, noise

import details
import shapes as S

BUILD = {}


def add(obstacles, g):
    globals().update({k: v for k, v in vars(obstacles).items() if k[:1] != '_' and k not in globals()})
    globals().update({k: v for k, v in g.items() if k[:1] != '_' and k not in globals()})


def vehicle(name):
    def keep(fn):
        BUILD[name] = fn
        return fn
    return keep


def tube_frame(p, pts, r, col, surf=None):
    """A bent pipe: the corners of `pts` are rounded off."""
    pts = [Vector(q) for q in pts]
    out = [pts[0]]
    for a, b, c in zip(pts, pts[1:], pts[2:]):
        k = min(.09, (a - b).length * .45, (c - b).length * .45)
        p0, p2 = b + (a - b).normalized() * k, b + (c - b).normalized() * k
        out += [p0 * (1 - t) ** 2 + b * 2 * t * (1 - t) + p2 * t * t for t in (0, .25, .5, .75, 1)]
    out.append(pts[-1])
    p.tube(out, r, PAINT if surf is None else surf, col, 9)


# --------------------------------------------------------------- golf buggy
@vehicle('Overturned golf buggy')
def buggy(p, B):
    x0, x1, _, h, z0, z1 = B[0]
    white, teal = (.86, .87, .84), hexc(0x1f7f86)
    zf = z1 - .42
    # the floor pan, standing on its edge, with the nose cowl at one end
    S.shell(p, S.fillet([(x0 + .1, .2, .1), (x0 + .1, h - .14, .16), (x0 + .62, h - .12, .1), (x0 + .7, .95, .08), (x1 - .7, .95, .08), (x1 - .62, h - .1, .12), (x1 - .28, h - .2, .2), (x1 - .02, .7, .25), (x1 - .28, .16, .2)], 6),
            zf - .12, zf, PAINT, white, r=.05, seg=3)
    S.shell(p, S.fillet([(x0 + .12, .22, .08), (x0 + .12, h - .22, .14), (x0 + .5, h - .2, .1), (x0 + .5, .22, .06)], 5), zf - .55, zf - .1, PAINT, white, r=.12, seg=4)
    S.shell(p, S.fillet([(x1 - .66, .2, .08), (x1 - .66, h - .2, .16), (x1 - .3, h - .3, .2), (x1 - .06, .7, .2), (x1 - .32, .18, .14)], 5), zf - .62, zf - .08, PAINT, white, r=.14, seg=4)
    for y in (.45, h - .38):
        S.lamp(p, (x1 - .09, y, zf - .36), (1, 0, 0), .085)
    S.rbox(p, x0 + .75, x1 - .75, .2, .92, zf - .09, zf - .05, FABRIC, (.06, .06, .065), r=.015)
    for i in range(12):
        x = x0 + .8 + i * .062
        S.bar(p, (x, .24, zf - .046), (x, .88, zf - .046), .008, FABRIC, S.BLACK, 4)
    # underneath, facing us: rails, motor, batteries and leads
    for y in (.34, h - .42):
        S.rbox(p, x0 + .2, x1 - .2, y - .035, y + .035, zf, zf + .07, PAINT, S.IRON, r=.015)
    for x in (x0 + .55, x1 - .52):
        S.bar(p, (x, .16, zf + .06), (x, h - .18, zf + .06), .035, PAINT, S.IRON, 9)
        for y, s in ((h - .2, 1), (.19, -1)):
            S.wheel(p, (x, y, zf + .08), .29, .18, 'y', 'steel', (.78, .78, .76), hub=teal, sides=(s,))
    p.lathe([(.05, -.26), (.14, -.22), (.155, -.2), (.155, .2), (.14, .22), (.05, .26)], 18, PAINT + SHINY + TURN, S.STEEL, at=(x1 - .75, .66, zf + .15), rot=rot('X', 0))
    for i in range(4):
        x = x0 + .82 + i * .17
        S.rbox(p, x - .07, x + .07, .42, .82, zf, zf + .15, FABRIC, (.05, .05, .055), r=.025)
        for y, col in ((.77, (.6, .05, .03)), (.48, (.1, .1, .11))):
            S.puck(p, (x, y, zf + .15), (0, 0, 1), .022, .025, METAL, col, 8)
        if i:
            p.tube([(x - .17, .77, zf + .17), (x - .1, .9, zf + .22), (x, .77, zf + .17)], .012, FABRIC, (.55, .04, .03), 5)
    p.tube([(x0 + .82, .48, zf + .17), (x0 + .9, .28, zf + .2), (x1 - .9, .3, zf + .16), (x1 - .75, .55, zf + .24)], .012, FABRIC, S.BLACK, 5)
    # the canopy lies out behind, on bent posts
    zr = z0 + .05
    S.rbox(p, x0 + .22, x1 - .62, .1, h - .08, zr, zr + .09, PAINT, teal, r=.042, seg=3, warp=S.dent(12, .012))
    for y in (.3, .62, .94):
        S.rbox(p, x0 + .3, x1 - .7, y - .016, y + .016, zr + .086, zr + .1, PAINT, shade(teal, .8), r=.006)
    for x in (x0 + .42, x1 - .85):
        for y in (.2, h - .18):
            tube_frame(p, [(x, y, zf - .1), (x + .02, y, zr + .55), (x - .06, y + .01, zr + .09)], .022, S.STEEL, METAL)
    # seats, wheel and pedals
    for y0, y1_ in ((.2, .62), (.72, 1.14)):
        S.rbox(p, x0 + .62, x0 + .8, y0, y1_, zf - .56, zf - .12, FABRIC, (.72, .66, .52), r=.07, seg=3)
        S.rbox(p, x0 + .45, x0 + .6, y0, y1_, zf - .72, zf - .36, FABRIC, (.72, .66, .52), r=.07, seg=3)
        S.seam(p, [(x0 + .625, (y0 + y1_) / 2, zf - .5), (x0 + .8, (y0 + y1_) / 2, zf - .5)], .006, col=(.3, .26, .18))
    S.bar(p, (x1 - .66, .9, zf - .14), (x1 - .9, .92, zf - .55), .022, PAINT, S.IRON)
    S.ring(p, (x1 - .9, .92, zf - .57), (.45, 0, .9), .16, .02, FABRIC, S.BLACK, 22, 6)
    for a in (0, 2.1, 4.2):
        S.bar(p, (x1 - .9, .92, zf - .57), (x1 - .9 + math.cos(a) * .14, .92 + math.sin(a) * .14, zf - .57 - math.cos(a) * .07), .011, PAINT, S.IRON, 5)
    details.word(p, 'SL-1000', (x0 + .36, h - .197, zf - .34), (1, 0, 0), (0, 0, -1), .02, teal)
    # the golf bag, spilled
    bag = hexc(0xa32e28)
    turn = rot('Y', 8) @ rot('Z', -90)
    c = Vector((x1 - .72, .15, z1 + .16))
    p.lathe([(0, -.45), (.12, -.44), (.135, -.4), (.14, .36), (.155, .4), (.155, .45), (.12, .45), (.11, .38), (0, .38)], 18, FABRIC, bag, at=c, rot=turn)
    for d in (-.28, .1, .32):
        S.ring(p, c + turn @ Vector((0, d, 0)), turn @ Vector((0, 1, 0)), .142, .016, FABRIC, (.85, .8, .66))
    for i, (dy, dz) in enumerate(((.0, .03), (.05, -.04), (-.02, -.06), (.07, .06), (-.05, .02))):
        a = c + turn @ Vector((dz, .4, 0)) + Vector((0, dy * .5, 0))
        b = a + Vector((.34 + i * .02, dy - .02, dz * 2.4))
        S.bar(p, a, b, .008, METAL, S.CHROME, 5)
        S.rbox(p, b.x - .02, b.x + .06, b.y - .025, b.y + .02, b.z - .05, b.z + .05, PAINT + SHINY + TURN, S.STEEL, r=.018)
    for _ in range(11):
        x, z = p.r.uniform(x0 + .2, x1 + .4), z1 + p.r.uniform(-.02, .45)
        S.dome(p, (x, .022, z), (0, 1, 0), .022, .022, PAINT, (.95, .95, .92), 10)
        S.dome(p, (x, .022, z), (0, -1, 0), .022, .022, PAINT, (.95, .95, .92), 10)
    for _ in range(14):
        S.tuft(p, p.r.uniform(x0 - .3, x1 + .3), z1 + p.r.uniform(-.1, .2), .07, 6, (.6, .6, .35))


# ---------------------------------------------------------------- generator
@vehicle('Broken generator')
def generator(p, B):
    x0, x1, _, h, z0, z1 = B[0]
    yellow, zm = hexc(0xd29a22), (z0 + z1) / 2
    # the carrying frame: two bent hoops and the rails between
    for z in (z0 + .12, z1 - .12):
        tube_frame(p, [(x0 + .08, .14, z), (x0 + .08, h - .04, z), (x1 - .08, h - .04, z), (x1 - .08, .14, z), (x0 + .08, .14, z), (x0 + .08, .4, z)], .042, S.IRON)
    for x in (x0 + .08, x1 - .08):
        for y in (.14, h - .04):
            S.bar(p, (x, y, z0 + .12), (x, y, z1 - .12), .038, PAINT, S.IRON, 9)
    for x in (x0 + .25, x1 - .25):
        for z in (z0 + .2, z1 - .2):
            S.rbox(p, x - .08, x + .08, 0, .11, z - .07, z + .07, FABRIC, S.RUBBER, r=.03)
    S.rbox(p, x0 + .14, x1 - .14, .15, .21, z0 + .2, z1 - .2, PAINT, S.IRON, r=.02)
    # fuel tank, domed, with a chrome cap and a gauge
    S.shell(p, S.fillet([(x0 + .2, .86, .06), (x0 + .2, 1.1, .16), (x0 + .5, h - .1, .2), (x1 - .5, h - .1, .2), (x1 - .2, 1.1, .16), (x1 - .2, .86, .06)], 7), z0 + .22, z1 - .22, PAINT, yellow, r=.13, seg=4, warp=S.dent(14, .012))
    p.lathe([(.11, 0), (.11, .035), (.09, .05), (0, .05)], 18, METAL, S.CHROME, at=(x0 + .66, h - .11, zm))
    for i in range(12):
        a = i / 12 * math.tau
        S.rbox(p, x0 + .66 + math.cos(a) * .105 - .012, x0 + .66 + math.cos(a) * .105 + .012, h - .1, h - .07, zm + math.sin(a) * .105 - .012, zm + math.sin(a) * .105 + .012, PAINT, S.IRON, r=.004)
    S.puck(p, (x1 - .7, h - .105, zm), (0, 1, 0), .07, .025, METAL, S.CHROME, 16)
    S.puck(p, (x1 - .7, h - .08, zm), (0, 1, 0), .055, .004, PAINT, (.9, .88, .8), 16)
    S.bar(p, (x1 - .7, h - .072, zm), (x1 - .665, h - .072, zm - .03), .006, PAINT, (.7, .05, .03), 4)
    # engine: finned barrel, head, flywheel guard
    ex = x0 + .62
    S.rbox(p, ex - .34, ex + .34, .22, .56, zm - .3, zm + .3, PAINT + SHINY + TURN, (.24, .25, .27), r=.07, seg=3)
    for i in range(9):
        y = .57 + i * .031
        S.rbox(p, ex - .26, ex + .26, y, y + .014, zm - .26, zm + .26, PAINT + SHINY + TURN, (.34, .35, .37), r=.006)
    S.rbox(p, ex - .2, ex + .2, .56, .85, zm - .18, zm + .18, PAINT, S.IRON, r=.04)
    S.rbox(p, ex - .28, ex + .28, .82, .86, zm - .28, zm + .28, PAINT + SHINY + TURN, S.STEEL, r=.015)
    S.puck(p, (ex, .52, zm + .29), (0, 0, 1), .27, .11, PAINT, yellow, 24, .5)
    for i in range(3):
        S.ring(p, (ex, .52, zm + .405), (0, 0, 1), .06 + i * .065, .008, FABRIC, S.BLACK, 24, 4)
    for i in range(10):
        a = i / 10 * math.tau
        S.bar(p, (ex + math.cos(a) * .05, .52 + math.sin(a) * .05, zm + .402), (ex + math.cos(a) * .21, .52 + math.sin(a) * .21, zm + .402), .009, FABRIC, S.BLACK, 4)
    S.ring(p, (ex, .52, zm + .41), (0, 0, 1), .045, .014, METAL, S.CHROME)
    p.tube([(ex - .12, .52, zm + .42), (ex - .28, .34, zm + .44)], .008, FABRIC, S.BLACK, 4)
    S.rbox(p, ex - .34, ex - .24, .3, .35, zm + .41, zm + .47, PAINT, (.6, .08, .05), r=.018)
    # the alternator and its cooling slots
    p.lathe([(.06, -.36), (.24, -.34), (.27, -.3), (.27, .28), (.24, .32), (.06, .34)], 24, PAINT, yellow, at=(x1 - .72, .5, zm), rot=rot('Z', -90))
    for i in range(14):
        a = i / 14 * math.tau
        y, z = .5 + math.cos(a) * .272, zm + math.sin(a) * .272
        S.bar(p, (x1 - .52, y, z), (x1 - .44, y, z), .012, FABRIC, S.BLACK, 4)
    for x in (x1 - 1.02, x1 - .62):
        S.ring(p, (x, .5, zm), (1, 0, 0), .275, .013, PAINT + SHINY + TURN, S.STEEL, 26, 4)
    # silencer with its slotted heat shield
    p.lathe([(.04, -.3), (.11, -.27), (.115, .27), (.04, .3)], 18, CONC, (.34, .2, .11), at=(x0 + .5, .94, z0 + .3), rot=rot('Z', -90))
    for i in range(7):
        x = x0 + .3 + i * .067
        S.ring(p, (x, .94, z0 + .3), (1, 0, 0), .127, .008, PAINT + SHINY + TURN, S.STEEL, 16, 4)
    p.tube([(x0 + .8, .94, z0 + .3), (x0 + .95, .9, z0 + .22), (x0 + .98, .9, z0 + .1)], .032, CONC, (.3, .17, .09), 9)
    # control panel on the front face
    S.rbox(p, x1 - 1.12, x1 - .3, .36, .82, z1 - .25, z1 - .18, PAINT, (.13, .14, .16), r=.022)
    for i, col in enumerate(((.15, .8, .2), (.95, .6, .05), (.8, .05, .04))):
        S.dome(p, (x1 - 1.02 + i * .09, .74, z1 - .18), (0, 0, 1), .022, .018, PAINT + GLOW if i else PAINT, col, 8)
    for x in (x1 - .66, x1 - .46):
        S.ring(p, (x, .7, z1 - .175), (0, 0, 1), .065, .012, METAL, S.CHROME)
        S.puck(p, (x, .7, z1 - .185), (0, 0, 1), .06, .008, PAINT, (.9, .88, .8), 16)
        S.bar(p, (x, .7, z1 - .172), (x + p.r.uniform(-.04, .04), .745, z1 - .172), .005, PAINT, S.BLACK, 4)
    for i in range(3):
        x = x1 - .98 + i * .17
        S.puck(p, (x, .53, z1 - .18), (0, 0, 1), .05, .015, FABRIC, S.BLACK, 14)
        for dx in (-.018, .018):
            S.puck(p, (x + dx, .53, z1 - .163), (0, 0, 1), .008, .004, METAL, S.STEEL, 6)
    details.word(p, 'POWER 1000', (x0 + .72, 1.02, z1 - .216), (1, 0, 0), (0, 1, 0), .019, (.05, .05, .06), lift=.006)
    for i in range(5):
        S.rbox(p, x1 - .42, x1 - .34, .39 + i * .045, .41 + i * .045, z1 - .184, z1 - .172, FABRIC, S.BLACK, r=.003)
    # leads lying where they were torn out, the far end still sparking
    path = [(x1 - .98, .53, z1 - .16), (x1 - .9, .2, z1 + .02), (x1 - .55, .03, z1 + .26), (x1 - .1, .028, z1 + .2), (x1 + .28, .028, z1 + .48), (x1 + .62, .03, z1 + .42)]
    p.tube(path, .024, FABRIC, (.85, .34, .05), 8)
    for _ in range(9):
        q = Vector(path[-1])
        d = Vector((p.r.uniform(.2, 1), p.r.uniform(0, 1), p.r.uniform(-.8, .8))).normalized() * p.r.uniform(.05, .13)
        p.tube([q, q + d], .004, PAINT + GLOW, (.7, .85, 1), 3)
    p.tube([(x0 + .9, .3, z1 - .2), (x0 + .6, .05, z1 + .1), (x0 - .05, .03, z1 + .18), (x0 - .35, .03, z1 - .2)], .016, FABRIC, S.BLACK, 6)
    details.puddle(p, x0 + .7, zm + .5, .5, .45, (.015, .012, .01), .006)
    S.rbox(p, x1 + .1, x1 + .4, 0, .36, z0 + .2, z0 + .62, PAINT, (.6, .08, .05), r=.07, seg=3)
    tube_frame(p, [(x1 + .14, .34, z0 + .3), (x1 + .16, .45, z0 + .36), (x1 + .32, .45, z0 + .36), (x1 + .34, .34, z0 + .3)], .018, (.6, .08, .05))
    S.puck(p, (x1 + .25, .36, z0 + .54), (0, 1, 0), .04, .04, FABRIC, S.BLACK, 10)


# ------------------------------------------------------------ horse trailer
@vehicle('Horse trailer, axle snapped')
def trailer(p, B):
    x0, x1, _, h, z0, z1 = B[0]
    maroon, cream = hexc(0x7a302a), (.88, .84, .72)
    zm = (z0 + z1) / 2
    back, front = z0 + .28, z1 - .28
    a, b = x0 + .42, x1 - .62
    body = S.fillet([(a, .52, .06), (a, 1.42, .2), (a + .14, 2.0, .34), (a + .9, h - .05, .5), (b - .12, h - .05, .2), (b, h - .24, .06), (b, .52, .06)], 7)
    # the lower body, then posts and the curved roof, leaving the windows open
    S.shell(p, S.fillet([(a, .52, .06), (a, 1.42, .1), (b, 1.42), (b, .52, .06)], 5), back, front, PAINT, maroon, r=.07, seg=3)
    S.shell(p, S.fillet([(a + .08, 1.9, .06), (a + .3, 2.14, .25), (a + .95, h - .04, .45), (b - .1, h - .04, .2), (b + .02, h - .24, .06), (b + .02, 1.98, .03)], 7), back - .03, front + .03, PAINT, cream, r=.13, seg=4)
    xs = [a + .06, a + .98, a + 1.9, a + 2.82, b - .1]
    for x in xs:
        for z in (back + .05, front - .05):
            S.rbox(p, x - .06, x + .06, 1.38, 2.0, z - .05, z + .05, PAINT, maroon, r=.022)
    S.rbox(p, a + .5, b - .06, .6, 1.4, zm - .04, zm + .04, TIMBER, (.45, .28, .16), r=.012)
    S.rbox(p, a + .1, b - .1, .55, .62, back + .1, front - .1, TIMBER, (.5, .36, .2), r=.012)
    for s, z in ((-1, back), (1, front)):
        for y in (1.6, 1.78):
            S.bar(p, (a + .12, y, z + s * -.03), (b - .14, y, z + s * -.03), .022, METAL, S.STEEL, 8)
        S.rbox(p, a - .01, b + .01, 1.38, 1.46, z - .03 + s * .02, z + .03 + s * .02, PAINT + SHINY + TURN, S.STEEL, r=.018)
        S.rbox(p, a + .06, b - .06, .92, 1.16, z + s * .001 - .012, z + s * .001 + .012, PAINT, cream, r=.006)
        for i in range(17):  # pressed ribs
            x = a + .18 + i * (b - a - .36) / 16
            for y0, y1_ in ((.6, .88), (1.2, 1.36)):
                S.rbox(p, x - .022, x + .022, y0, y1_, z - .014 + s * .008, z + .014 + s * .008, PAINT, shade(maroon, .92), r=.012)
        S.bolts(p, [(a + .1 + i * .22, .56, z + s * .002) for i in range(17)], (0, 0, s), .012)
    details.word(p, 'SHOW PONY', ((a + b) / 2, 1.04, front + .015), (1, 0, 0), (0, 1, 0), .034, maroon)
    details.word(p, 'SHOW PONY', ((a + b) / 2, 1.04, back - .015), (-1, 0, 0), (0, 1, 0), .034, maroon)
    for x in (a + .02, b - .02):
        for z in (back + .08, front - .08):
            S.lamp(p, (x, .66, z), (-1 if x < zm else 1, 0, 0), .05, S.TAIL) if x > (a + b) / 2 else None
    # the ramp, down at the back
    ramp = [Vector((b + .03, .55, 0)), Vector((x1 - .03, .06, 0))]
    d = ramp[1] - ramp[0]
    tilt = rot('Z', math.degrees(math.atan2(d.y, d.x)))
    mid = (ramp[0] + ramp[1]) / 2 + Vector((0, 0, zm))
    S.rbox(p, -d.length / 2, d.length / 2, -.045, .045, back + .08 - zm, front - .08 - zm, TIMBER, (.52, .35, .2), r=.016, rot=tilt, warp=lambda co: co + mid + Vector((0, 0, 0)))
    for k in range(6):
        q = ramp[0] + d * (.12 + k * .15)
        S.rbox(p, q.x - .025, q.x + .025, q.y + .04, q.y + .075, back + .14, front - .14, TIMBER, (.36, .22, .12), r=.01)
    for z in (back + .1, front - .1):
        p.tube([(b, 1.3, z), (b + .34, .34, z)], .012, METAL, S.STEEL, 5)
    # the A-frame, jockey wheel and coupling
    for z in (zm - .5, zm + .5):
        S.bar(p, (a + .06, .58, z), (x0 + .09, .52, zm), .04, PAINT, S.IRON, 9)
    S.rbox(p, x0 + .0, x0 + .17, .48, .57, zm - .07, zm + .07, PAINT + SHINY + TURN, S.STEEL, r=.03)
    S.bar(p, (x0 + .28, .15, zm + .14), (x0 + .28, .8, zm + .14), .03, METAL, S.STEEL, 9)
    S.wheel(p, (x0 + .28, .13, zm + .14), .13, .07, 'z', 'steel', (.6, .6, .62))
    p.tube([(x0 + .1, .5, zm - .05), (x0 + .25, .3, zm - .2), (x0 + .4, .5, zm - .3)], .008, METAL, S.STEEL, 4)
    # tandem wheels; the rear axle has snapped and its wheel lies by the ramp
    for s, z in ((-1, z0 + .2), (1, z1 - .2)):
        S.wheel(p, (a + 1.55, .42, z), .42, .24, 'z', 'steel', (.75, .72, .64), sides=(s,))
        if s < 0:
            S.wheel(p, (a + 2.47, .4, z), .42, .24, 'z', 'steel', (.75, .72, .64), sides=(s,))
        for cx in (a + 1.55, a + 2.47):
            S.flare(p, cx, .44, z, .485, .06, S.IRON, n=14)
    S.wheel(p, (b - .5, .14, z1 + .12), .42, .24, 'y', 'steel', (.75, .72, .64))
    S.bar(p, (a + 2.47, .42, back + .1), (a + 2.5, .14, front + .02), .045, PAINT, S.IRON, 9)
    for x in (a + .9, a + 2.0, a + 3.0):
        S.rbox(p, x - .05, x + .05, .42, .54, back + .08, front - .08, PAINT, S.IRON, r=.015)
    # roof vents, rail and what belongs to a pony
    for x in (a + 1.4, a + 2.9):
        S.rbox(p, x - .18, x + .18, h - .09, h + .0, zm - .2, zm + .2, PAINT + SHINY + TURN, S.STEEL, r=.04, seg=3)
    for x, z in ((b - .25, z1 + .02), (x1 - .15, z0 + .5)):
        S.rbox(p, x - .34, x + .34, .0, .36, z - .19, z + .19, FABRIC, (.83, .66, .26), r=.07, seg=3, warp=S.dent(21, .025, 6))
        for dx in (-.16, .16):
            S.seam(p, [(x + dx, .005, z - .2), (x + dx, .375, z - .2), (x + dx, .375, z + .2), (x + dx, .005, z + .2)], .008, col=(.3, .18, .08))
    for _ in range(420):
        x, z = p.r.gauss(b, .7), p.r.gauss(z1, .4)
        yaw = p.r.uniform(0, math.pi)
        dx, dz = math.cos(yaw) * .07, math.sin(yaw) * .07
        y = .006 + p.r.random() * .02
        p.add([(x - dx, y, z - dz), (x + dx, y + .006, z + dz), (x + dx + .006, y, z + dz + .006)], [(0, 1, 2)], PAINT, shade((.86, .68, .25), p.r.uniform(.7, 1.15)), up=True)
    S.ring(p, (a + 1.75, 1.3, front + .05), (0, 0, 1), .15, .018, TIMBER, (.75, .6, .38), 24, 5)
    S.ring(p, (a + 1.75, 1.26, front + .065), (0, 0, 1), .13, .018, TIMBER, (.7, .55, .34), 24, 5)


# ------------------------------------------------------------------ tractor
def lugs(p, c, R, w, n=18):
    for i in range(n):
        a = i / n * math.tau
        for s in (-1, 1):
            a0, a1 = a + .0, a + .19
            pts = [Vector((c[0] + math.cos(t) * R, c[1] + math.sin(t) * R, c[2] + z)) for t, z in ((a0, s * w * .46), (a1, s * w * .02))]
            p.tube(pts, .026, FABRIC, S.RUBBER, 4)


@vehicle('Lawn tractor and trailer')
def tractor(p, B):
    (x0, x1, _, h, z0, z1), (_, x2, _, th, _, _) = B
    green, yellow = hexc(0x35722f), (.95, .7, .08)
    zm = (z0 + z1) / 2
    # bonnet, rounded, tapering to the nose at the west end
    S.shell(p, S.fillet([(x0 + .1, .5, .1), (x0 + .1, .96, .22), (x0 + .55, 1.08, .3), (x0 + 1.25, 1.06, .06), (x0 + 1.25, .5, .06)], 7), zm - .38, zm + .38, PAINT, green, r=.17, seg=4,
            warp=lambda co: Vector((co.x, co.y, zm + (co.z - zm) * (.82 + .18 * min(1, (co.x - x0) / .9)))))
    S.rbox(p, x0 + .085, x0 + .13, .56, .9, zm - .24, zm + .24, FABRIC, S.BLACK, r=.02)
    for i in range(7):
        S.bar(p, (x0 + .082, .6 + i * .045, zm - .22), (x0 + .082, .6 + i * .045, zm + .22), .009, METAL, S.CHROME, 4)
    for s in (-1, 1):
        S.lamp(p, (x0 + .14, .92, zm + s * .26), (-1, .1, 0), .065)
        for i in range(5):
            S.rbox(p, x0 + .5 + i * .1, x0 + .54 + i * .1, .66, .9, zm + s * .372 - .012, zm + s * .372 + .012, FABRIC, S.BLACK, r=.006)
        S.seam(p, [(x0 + .2, .96, zm + s * .382), (x0 + 1.22, .97, zm + s * .382)], .006)
    details.word(p, '1000', (x0 + .75, 1.084, zm), (0, 0, -1), (1, 0, 0), .026, yellow)
    # exhaust with its flap
    S.bar(p, (x0 + 1.0, 1.0, zm - .2), (x0 + 1.0, h + .18, zm - .2), .045, CONC, (.3, .17, .09), 12)
    S.bar(p, (x0 + 1.0, 1.08, zm - .2), (x0 + 1.0, 1.34, zm - .2), .062, PAINT, S.IRON, 12)
    S.rbox(p, x0 + .95, x0 + 1.11, h + .18, h + .2, zm - .25, zm - .15, PAINT, S.IRON, r=.006, rot=rot('Z', 20))
    # engine block and belly
    S.rbox(p, x0 + .35, x0 + 1.5, .28, .55, zm - .28, zm + .28, PAINT, S.IRON, r=.07, seg=3)
    for i in range(6):
        S.rbox(p, x0 + .5 + i * .07, x0 + .53 + i * .07, .32, .5, zm - .31, zm + .31, PAINT + SHINY + TURN, S.STEEL, r=.008)
    S.rbox(p, x0 + 1.2, x1 - .25, .4, .66, zm - .42, zm + .42, PAINT, green, r=.09, seg=3)
    # seat, column, levers
    S.rbox(p, x1 - .85, x1 - .45, .74, .84, zm - .22, zm + .22, FABRIC, S.BLACK, r=.045, seg=3)
    S.rbox(p, x1 - .47, x1 - .35, .8, 1.3, zm - .22, zm + .22, FABRIC, S.BLACK, r=.055, seg=3, rot=rot('Z', -10))
    S.bar(p, (x1 - .65, .62, zm), (x1 - .65, .76, zm), .05, PAINT, S.IRON)
    S.bar(p, (x0 + 1.3, .9, zm), (x1 - 1.02, 1.2, zm), .025, PAINT, S.IRON)
    S.ring(p, (x1 - 1.0, 1.23, zm), (.55, .83, 0), .18, .022, FABRIC, S.BLACK, 24, 6)
    for a in (0, 2.1, 4.2):
        S.bar(p, (x1 - 1.0, 1.23, zm), (x1 - 1.0 + math.cos(a) * .15, 1.23 - math.cos(a) * .1, zm + math.sin(a) * .17), .01, PAINT, S.IRON, 4)
    for s in (-.3, .3):
        S.bar(p, (x1 - .95, .64, zm + s), (x1 - 1.02, .96, zm + s * 1.1), .012, METAL, S.STEEL, 5)
        S.dome(p, (x1 - 1.02, .96, zm + s * 1.1), (0, 1, 0), .03, .035, PAINT, (.75, .05, .04), 8)
    # wheels: big ones behind with chevron lugs, little ones in front
    bx, fx = x1 - .58, x0 + .42
    for s in (-1, 1):
        z = zm + s * .7
        S.wheel(p, (bx, .56, z), .55, .34, 'z', 'steel', yellow, sides=(s,))
        lugs(p, (bx, .56, z), .555, .34, 20)
        S.wheel(p, (fx, .3, zm + s * .6), .3, .2, 'z', 'steel', yellow, sides=(s,))
        # mudguard hugging the big wheel
        arc = [(bx + math.cos(math.radians(t)) * R, .56 + math.sin(math.radians(t)) * R) for R, seq in ((.72, range(30, 171, 14)), (.64, range(170, 29, -14))) for t in seq]
        S.shell(p, arc, zm + s * .5, zm + s * .9, PAINT, green, r=.035, seg=3)
        S.lamp(p, (bx + .6, .9, z), (1, .3, 0), .05, S.TAIL)
    S.bar(p, (bx, .56, zm - .6), (bx, .56, zm + .6), .07, PAINT, S.IRON, 10)
    S.bar(p, (fx, .3, zm - .5), (fx, .3, zm + .5), .045, PAINT, S.IRON, 8)
    # trailer: planked sides in an iron frame, full of clippings
    a, b = x1 + .12, x2 - .05
    S.bar(p, (x1 - .28, .5, zm), (a + .1, .5, zm), .045, PAINT, S.IRON, 9)
    S.rbox(p, a, b, .42, .5, z0 + .12, z1 - .12, TIMBER, (.42, .28, .16), r=.015)
    for k, y in enumerate((.51, .67, .83)):
        col = shade(green, .95 + k * .05)
        for z in (z0 + .12, z1 - .17):
            S.rbox(p, a, b, y, y + .145, z, z + .05, TIMBER, col, r=.014)
        for x in (a, b - .05):
            S.rbox(p, x, x + .05, y, y + .145, z0 + .17, z1 - .17, TIMBER, col, r=.014)
    for x in (a + .03, (a + b) / 2, b - .03):
        for z in (z0 + .1, z1 - .1):
            S.rbox(p, x - .035, x + .035, .42, th + .02, z - .025, z + .025, PAINT, S.IRON, r=.01)
            S.bolts(p, [(x, y, z + (.026 if z > zm else -.026)) for y in (.55, .72, .9)], (0, 0, 1 if z > zm else -1), .012)
    for s, z in ((-1, z0 + .04), (1, z1 - .04)):
        S.wheel(p, ((a + b) / 2 + .2, .33, z), .33, .18, 'z', 'steel', yellow, sides=(s,))
        S.flare(p, (a + b) / 2 + .2, .34, z, .39, .03, S.IRON)
    bm = bmesh.new()
    bmesh.ops.create_grid(bm, x_segments=14, y_segments=12, size=.5)
    for v in bm.verts:
        u, w = v.co.x + .5, v.co.y + .5
        lump = math.sin(math.pi * u) ** .5 * math.sin(math.pi * w) ** .5 if 0 < u < 1 and 0 < w < 1 else 0
        x, z = a + .07 + u * (b - a - .14), z0 + .19 + w * (z1 - z0 - .38)
        v.co = Vector((x, .84 + .2 * lump + noise.noise(Vector((x * 7, 0, z * 7))) * .05, z))
    S.finish_bm(p, bm, LEAF, (.5, .66, .3))
    for _ in range(330):
        x, z = p.r.uniform(a + .05, b - .05), p.r.uniform(z0 + .18, z1 - .18)
        y = .86 + .2 * math.sin(math.pi * (x - a) / (b - a)) * math.sin(math.pi * (z - z0) / (z1 - z0))
        k = p.r.uniform(.8, 1.4)
        p.leaf((x, y + p.r.uniform(0, .05), z), (0, 1, 0), .045, (.55 * k, .75 * k, .3 * k))
    S.bar(p, (a + .3, 1.0, z0 + .35), (b + .25, 1.12, z1 - .55), .018, TIMBER, (.7, .52, .3))
    for i in range(7):
        S.bar(p, (b + .22 + i * .012, 1.12, z1 - .7 + i * .05), (b + .3 + i * .012, 1.0, z1 - .7 + i * .05), .006, METAL, S.STEEL, 4)
    S.bar(p, (b + .22, 1.12, z1 - .72), (b + .3, 1.12, z1 - .36), .014, PAINT, S.IRON, 6)
    for _ in range(300):
        x, z = p.r.gauss(x1, 1.2), p.r.gauss(zm, .9)
        p.leaf((x, .012, z), (0, 1, 0), .035, shade((.6, .78, .3), p.r.uniform(.6, 1.2)))


# ---------------------------------------------------------------- ice cream
@vehicle('Ice-cream truck, flat tyres')
def icecream(p, B):
    x0, x1, _, h, z0, z1 = B[0]
    pink, cream, mint = hexc(0xe58ea2), (.9, .86, .74), hexc(0x6fbdb0)
    xm, hw = (x0 + x1) / 2, (x1 - x0) / 2 - .1
    a, b = z0 + .1, z1 - .06  # nose towards -z
    R = .44
    fz, rz = a + .78, b - .85
    lower = S.fillet([(a + .02, .5, .16), (a + .0, 1.3, .2), (b - .02, 1.3, .08), (b - .02, .48, .12), (b - .16, .38)] + S.arch(rz, .38, .53, 12) + S.arch(fz, .38, .53, 12) + [(a + .14, .38)], 6)
    S.shell(p, lower, xm - hw, xm + hw, PAINT, pink, r=.2, seg=4, axis='x')
    upper = S.fillet([(a + .06, 1.3), (a + .38, 2.14, .34), (a + 1.0, h - .16, .3), (b - .28, h - .14, .34), (b - .04, 1.9, .12), (b - .04, 1.3)], 7)
    S.shell(p, upper, xm - hw + .02, xm + hw - .02, PAINT, cream, r=.24, seg=5, axis='x')
    S.shell(p, S.fillet([(a - .012, 1.24, .02), (a - .012, 1.36, .02), (b + .0, 1.36, .02), (b, 1.24, .02)], 3), xm - hw - .014, xm + hw + .014, PAINT, mint, r=.03, axis='x')
    # windscreen in two panes
    za, ya, zb, yb = a + .13, 1.48, a + .36, 2.08
    out = Vector((0, -(zb - za), (yb - ya))).normalized()
    out = Vector((0, (zb - za), -(yb - ya))).normalized()
    for u, v in ((xm - hw + .2, xm - .03), (xm + .03, xm + hw - .2)):
        S.pane(p, [(u, ya, za), (v, ya, za), (v, yb, zb), (u, yb, zb)], out, seal=.022, lift=.02)
        p.tube([Vector((u + .1, ya + .03, za)) + out * .05, Vector((u + .48, ya + .24, za + .09)) + out * .05], .01, FABRIC, S.BLACK, 4)
    # cab windows and doors on both flanks
    for s, x in ((-1, xm - hw + .02), (1, xm + hw - .02)):
        S.pane(p, [(x, 1.46, a + .42), (x, 1.46, a + 1.28), (x, 2.04, a + 1.28), (x, 2.04, a + .6)], (s, 0, 0), seal=.022, lift=.008)
        fx_ = xm + s * hw
        S.seam(p, [(fx_, .55, a + 1.34), (fx_, 1.22, a + 1.34), (fx_, 1.22, a + .34), (fx_, .96, a + .34)], .006)
        S.handle(p, (fx_, 1.08, a + 1.14), (s, 0, 0), (0, 0, 1))
        S.mirror(p, (x, 1.5, a + .34), s, mint, .12, (.08, .22, .1), 'x')
        S.flare(p, fz, .38, xm + s * hw, .55, .045, S.CHROME, axis='x', surf=METAL)
        S.flare(p, rz, .38, xm + s * hw, .55, .045, S.CHROME, axis='x', surf=METAL)
    # the serving hatch towards the garden
    x = xm - hw + .02
    S.rbox(p, x - .02, x + .03, 1.44, 2.02, a + 1.62, b - .5, FABRIC, (.02, .016, .016), r=.008)
    p.tube([(x - .025, 1.44, a + 1.62), (x - .025, 1.44, b - .5), (x - .025, 2.02, b - .5), (x - .025, 2.02, a + 1.62), (x - .025, 1.44, a + 1.62)], .026, METAL, S.CHROME, 6)
    S.rbox(p, x - .2, x + .02, 1.38, 1.43, a + 1.56, b - .44, PAINT + SHINY + TURN, S.STEEL, r=.018)
    for i in range(7):
        z = a + 1.78 + i * (b - a - 2.5) / 6
        p.lathe([(.004, 0), (.04, .11), (0, .112)], 10, CONC, (.8, .55, .27), at=(x - .1, 1.43, z))
        S.dome(p, (x - .1, 1.54, z), (0, 1, 0), .048, .06, PAINT, (pink, cream, mint, (.45, .24, .12))[i % 4], 10)
    n = 10
    step = (b - a - 1.95) / n
    for i in range(n):
        z = a + 1.52 + i * step
        col = pink if i % 2 == 0 else cream
        rows = [[Vector((x - .03 - .4 * t, 2.17 - .15 * t * t, z + step * k / 2)) for k in range(3)] for t in (k / 5 for k in range(6))]
        S.loft(p, rows, FABRIC, col, caps=False, closed=False)
        e = rows[-1]
        p.add([e[0], e[2], e[2] + Vector((-.004, -.08, -step * .2)), e[1] + Vector((-.004, -.11, 0)), e[0] + Vector((-.004, -.08, step * .2))], [(0, 1, 2, 3, 4)], FABRIC, col)
    for z in (a + 1.55, b - .42):
        p.tube([(x, 1.5, z), (x - .4, 2.02, z)], .012, METAL, S.CHROME, 5)
    for s, fx_ in ((-1, xm - hw), (1, xm + hw)):
        details.word(p, 'ICE CREAM', (fx_ + s * .005, 1.08, (a + b) / 2 + .3), (0, 0, s), (0, 1, 0), .042, cream)
        for i in range(12):
            z = a + 1.55 + i * .2
            S.puck(p, (fx_ + s * .003, .72 + .05 * math.sin(i * 2.1), z), (s, 0, 0), .025 + .012 * (i % 3), .008, PAINT, (cream, mint)[i % 2], 10)
    # menu card by the hatch
    S.rbox(p, x - .035, x - .005, .7, 1.2, a + 1.66, a + 2.1, PAINT, (.95, .92, .82), r=.01)
    for i in range(4):
        y = 1.1 - i * .11
        S.dome(p, (x - .037, y, a + 1.76), (-1, 0, 0), .028, .02, PAINT, (pink, mint, (.45, .24, .12), (.95, .75, .2))[i], 8)
        S.bar(p, (x - .038, y, a + 1.86), (x - .038, y, a + 2.04), .006, PAINT, (.1, .1, .12), 3)
    # the far flank and the back of the freezer
    x = xm + hw - .02
    S.pane(p, [(x, 1.56, a + 1.6), (x, 1.56, a + 2.2), (x, 2.0, a + 2.2), (x, 2.0, a + 1.6)], (1, 0, 0), seal=.028, lift=.006)
    details.word(p, 'ICE CREAM', (x + .006, 1.84, a + 3.02), (0, 0, -1), (0, 1, 0), .036, pink)
    details.word(p, 'SUNDAES 1000', (x + .006, 1.58, a + 3.02), (0, 0, -1), (0, 1, 0), .022, (.2, .45, .42))
    S.ring(p, (x + .004, 1.72, a + 3.02), (1, 0, 0), .52, .012, PAINT, mint, 36, 4) if False else None
    S.pane(p, [(xm - .46, 1.44, b - .04), (xm + .46, 1.44, b - .04), (xm + .46, 1.8, b - .046), (xm - .46, 1.8, b - .046)], (0, 0, 1), seal=.022, lift=.012)
    # nose and tail
    S.rbox(p, xm - .42, xm + .42, .64, .98, a - .02, a + .04, FABRIC, S.BLACK, r=.06)
    for i in range(5):
        S.bar(p, (xm - .38, .69 + i * .06, a - .024), (xm + .38, .69 + i * .06, a - .024), .012, METAL, S.CHROME)
    S.ring(p, (xm, .81, a - .02), (0, 0, 1), .085, .014, METAL, S.CHROME)
    for s in (-1, 1):
        S.lamp(p, (xm + s * (hw - .3), .86, a + .03), (0, 0, -1), .13)
        S.lamp(p, (xm + s * (hw - .26), .62, a + .02), (0, 0, -1), .055, S.AMBER)
        S.lamp(p, (xm + s * (hw - .24), .8, b - .01), (0, 0, 1), .08, S.TAIL)
    S.rbox(p, xm - hw + .02, xm + hw - .02, .4, .56, z0, z0 + .2, PAINT + SHINY + TURN, S.STEEL, r=.075, seg=3)
    S.rbox(p, xm - hw + .02, xm + hw - .02, .4, .54, z1 - .16, z1, PAINT + SHINY + TURN, S.STEEL, r=.06, seg=3)
    S.plate(p, (xm, .48, z0 - .006), (0, 0, -1), .42, .11, 'ICE-1')
    S.plate(p, (xm, .68, b + .002), (0, 0, 1), .42, .11, 'ICE-1')
    # the giant cone on the roof
    c = Vector((xm, h - .22, a + 2.35))
    p.lathe([(.16, .02), (.2, .06), (.17, .1)], 18, PAINT + SHINY + TURN, S.STEEL, at=c)
    p.lathe([(.04, .08), (.33, .66), (.36, .68), (.36, .74), (.3, .74)], 22, CONC, (.82, .56, .26), at=c)
    for i in range(12):
        an = i / 12 * math.tau
        for d in (1, -1):
            p.tube([c + Vector((math.cos(an + d * t * 1.3) * (.04 + .29 * t) * 1.02, .08 + .58 * t, math.sin(an + d * t * 1.3) * (.04 + .29 * t) * 1.02)) for t in (k / 6 for k in range(7))], .007, CONC, (.66, .42, .18), 3)

    def scoop(at, r, col, seed, drip=0):
        bm = bmesh.new()
        bmesh.ops.create_icosphere(bm, subdivisions=3, radius=r)
        off = Vector((seed, seed * 2.1, seed * .7))
        for v in bm.verts:
            v.co *= 1 + noise.noise(v.co * 7 + off) * .14 + noise.noise(v.co * 17 + off) * .05
            if v.co.y < -r * .45:
                v.co.y = -r * .45 + (v.co.y + r * .45) * .25
                v.co.x *= 1.08
                v.co.z *= 1.08
            v.co += at
        S.finish_bm(p, bm, PAINT, col)
        for _ in range(drip):
            an = p.r.uniform(0, math.tau)
            top = at + Vector((math.cos(an) * r * .96, -r * .38, math.sin(an) * r * .96))
            low = top + Vector((math.cos(an) * .02, -p.r.uniform(.07, .2), math.sin(an) * .02))
            p.tube([top, (top + low) / 2 + Vector((math.cos(an) * .02, 0, math.sin(an) * .02)), low], lambda t: .032 - .014 * math.sin(math.pi * t) + (.012 if t > .9 else 0), PAINT, col, 7)

    scoop(c + Vector((0, .9, 0)), .34, pink, 3, 9)
    scoop(c + Vector((.06, 1.33, .03)), .27, (.45, .22, .1), 5, 6)
    scoop(c + Vector((-.03, 1.67, -.02)), .21, cream, 7, 4)
    for _ in range(50):
        an, t = p.r.uniform(0, math.tau), p.r.uniform(.2, 1.35)
        q = c + Vector((-.03, 1.67, -.02)) + Vector((math.cos(an) * math.sin(t), math.cos(t), math.sin(an) * math.sin(t))) * .225
        d = Vector((p.r.uniform(-1, 1), p.r.uniform(-.3, .3), p.r.uniform(-1, 1))).normalized() * .018
        p.tube([q - d, q + d], .006, PAINT, ((.9, .15, .15), (.2, .55, .9), (.95, .8, .15), (.3, .8, .35))[p.r.randrange(4)], 4)
    S.bar(p, c + Vector((.08, 1.8, .04)), c + Vector((.2, 2.1, .1)), .03, TIMBER, (.3, .15, .08), 8)
    S.dome(p, c + Vector((-.05, 1.9, -.02)), (0, 1, 0), .06, .065, PAINT, (.72, .04, .06), 10)
    S.dome(p, c + Vector((-.05, 1.9, -.02)), (0, -1, 0), .06, .055, PAINT, (.72, .04, .06), 10)
    p.tube([c + Vector((-.05, 1.96, -.02)), c + Vector((-.02, 2.04, .0)), c + Vector((.03, 2.07, .02))], .007, LEAF, (.3, .5, .2), 4)
    p.lathe([(.04, 0), (.06, .1), (.15, .2), (.13, .2), (0, .14)], 16, METAL, S.CHROME, at=(xm - .3, h - .17, a + 1.15), rot=rot('X', -70))
    # the flat tyres, and a melted puddle where the freezer leaked
    for zz, flat in ((fz, .24), (rz, .24)):
        S.well(p, zz, .38, xm - hw + .2, xm + hw - .2, .52, axis='x')
        S.bar(p, (xm - hw + .1, .34, zz), (xm + hw - .1, .34, zz), .05, PAINT, S.IRON, 8)
        for s in (-1, 1):
            S.wheel(p, (xm + s * (hw - .12), R - .09, zz), R, .28, 'x', 'steel', (.9, .86, .76), hub=pink, flat=flat, sides=(s,))
    S.rbox(p, xm - .5, xm + .5, .26, .42, a + .3, b - .3, PAINT, S.IRON, r=.04)
    details.puddle(p, x0 - .35, a + 2.4, .55, .7, (.92, .72, .76), .008)
    for i in range(6):
        S.dome(p, (x0 - p.r.uniform(.1, .8), .008, a + p.r.uniform(1.6, 3.2)), (0, 1, 0), .09, .05, PAINT, (pink, cream, mint)[i % 3], 10)
        p.lathe([(.004, -.07), (.045, .06), (0, .062)], 10, CONC, (.82, .56, .26), at=(x0 - p.r.uniform(.1, .9), .045, a + p.r.uniform(1.4, 3.4)), rot=rot('Y', p.r.uniform(0, 6)) @ rot('Z', 90))


# ------------------------------------------------------------------ flatbed
@vehicle('Crashed flatbed')
def flatbed(p, B):
    x0, x1, _, h, z0, z1 = B[0]
    blue, orange = hexc(0x356486), (.95, .45, .06)
    xm, hw = (x0 + x1) / 2, (x1 - x0) / 2 - .08
    a, b = z0 + .12, z1 - .04  # cab towards -z
    cab_end = a + 1.55
    fz, rz = a + .72, b - .8
    R = .47
    # a bonneted cab: nose, wings and a rounded roof
    nose = S.fillet([(a, .56, .1), (a + .04, 1.3, .22), (a + .66, 1.42, .1), (cab_end, 1.45), (cab_end, .56), (fz + .57, .56)] + [(fz + math.cos(t) * .57, .46 + math.sin(t) * .57) for t in (i / 12 * math.pi for i in range(13))] + [(a + .08, .56)], 6)
    S.shell(p, nose, xm - hw + .12, xm + hw - .12, PAINT, blue, r=.18, seg=4, axis='x', warp=S.dent(17, .014, 1.6))
    roof = S.fillet([(a + .62, 1.36), (a + .92, h - .06, .24), (cab_end - .02, h - .02, .2), (cab_end, 1.36)], 7)
    S.shell(p, roof, xm - hw + .1, xm + hw - .1, PAINT, blue, r=.17, seg=4, axis='x')
    za, ya, zb, yb = a + .68, 1.52, a + .86, 2.14
    out = Vector((0, (zb - za), -(yb - ya))).normalized()
    for u, v in ((xm - hw + .26, xm - .03), (xm + .03, xm + hw - .26)):
        S.pane(p, [(u, ya, za), (v, ya, za), (v, yb, zb), (u, yb, zb)], out, seal=.022, lift=.02)
    S.crack(p, (xm - .38, 1.82, (za + zb) / 2 - .022), out, (0, 1, 0), .3, 12)
    for s in (-1, 1):
        x = xm + s * (hw - .1)
        S.pane(p, [(x, 1.56, a + .95), (x, 1.56, cab_end - .16), (x, 2.12, cab_end - .16), (x, 2.12, a + 1.03)], (s, 0, 0), seal=.02, lift=.006)
        fx_ = xm + s * (hw - .098)
        S.seam(p, [(fx_, .72, a + .9), (fx_, 1.4, a + .9), (fx_, 1.4, cab_end - .08), (fx_, .72, cab_end - .08), (fx_, .72, a + .9)], .006)
        S.handle(p, (fx_, 1.3, cab_end - .3), (s, 0, 0), (0, 0, 1))
        S.mirror(p, (x, 1.62, a + .88), s, S.BLACK, .16, (.1, .3, .14), 'x')
        # separate front wings
        arc = [(fz + math.cos(math.radians(t)) * Rr, .47 + math.sin(math.radians(t)) * Rr) for Rr, seq in ((.66, range(0, 181, 15)), (.55, range(180, -1, -15))) for t in seq]
        S.shell(p, arc, xm + s * (hw - .2), xm + s * (hw + .02), PAINT, blue, r=.07, seg=3, axis='x')
        S.rbox(p, min(x, x + s * .12), max(x, x + s * .12), .56, .62, a + 1.36, cab_end - .04, PAINT + SHINY + TURN, S.STEEL, r=.022)
        S.lamp(p, (xm + s * (hw - .34), .98, a + .0), (0, 0, -1), .12)
    S.rbox(p, xm - .34, xm + .34, .66, 1.24, a - .03, a + .03, FABRIC, S.BLACK, r=.05)
    for i in range(9):
        x = xm - .28 + i * .07
        S.bar(p, (x, .7, a - .036), (x, 1.2, a - .036), .014, METAL, S.CHROME)
    p.tube([(xm - .34, .66, a - .03), (xm + .34, .66, a - .03), (xm + .34, 1.24, a - .03), (xm - .34, 1.24, a - .03), (xm - .34, .66, a - .03)], .024, METAL, S.CHROME, 6)
    S.rbox(p, xm - hw, xm + hw, .42, .64, z0 - .0, z0 + .2, PAINT + SHINY + TURN, S.STEEL, r=.08, seg=3, warp=S.dent(23, .03, 2.4))
    S.plate(p, (xm, .53, z0 - .006), (0, 0, -1), .42, .11, 'SL-1000')
    for x in (xm - .5, xm, xm + .5):
        S.dome(p, (x, h - .035, a + 1.05), (0, 1, 0), .045, .04, PAINT + GLOW, (.7, .36, .03), 8)
    # chassis and bed
    for x in (xm - .45, xm + .45):
        S.rbox(p, x - .07, x + .07, .5, .74, a + .3, b - .1, PAINT, S.IRON, r=.018)
    S.rbox(p, x0 + .03, x1 - .03, .82, .92, cab_end + .08, z1 - .02, PAINT, S.IRON, r=.02)
    for i in range(11):
        x = x0 + .08 + i * (x1 - x0 - .16) / 11
        S.rbox(p, x + .006, x + (x1 - x0 - .16) / 11 - .006, .91, .97, cab_end + .1, z1 - .03, TIMBER, shade((.62, .42, .24), p.r.uniform(.82, 1.08)), r=.012)
    for x in (x0 + .02, x1 - .02):
        S.rbox(p, x - .035, x + .035, .86, 1.0, cab_end + .08, z1 - .02, PAINT + SHINY + TURN, S.STEEL, r=.016)
        S.bolts(p, [(x, .93, cab_end + .3 + i * .34) for i in range(8)], (1 if x > xm else -1, 0, 0), .014)
    # headboard rack
    for x in (x0 + .12, xm, x1 - .12):
        S.bar(p, (x, .9, cab_end + .12), (x, 1.86, cab_end + .12), .032, PAINT, S.IRON, 8)
    for y in (1.2, 1.5, 1.82):
        S.bar(p, (x0 + .12, y, cab_end + .12), (x1 - .12, y, cab_end + .12), .022, PAINT, S.IRON, 7)
    # the load, strapped down
    crate(p, x0 + .1, x0 + 1.06, .97, 1.75, cab_end + .22, cab_end + 1.06, hexc(0xb08a52))
    crate(p, xm + .02, x1 - .1, .97, 1.55, cab_end + .28, cab_end + 1.0, hexc(0xa27c46))
    crate(p, x0 + .14, x0 + 1.2, .97, 1.7, cab_end + 1.24, b - .2, hexc(0xbd975c))
    crate(p, x0 + .25, x0 + .98, 1.7, 2.24, cab_end + 1.34, cab_end + 2.0, hexc(0xa8844e))
    details.word(p, 'FRAGILE', (x1 - .09, 1.26, cab_end + .64), (0, 0, -1), (0, 1, 0), .028, (.6, .07, .04))
    bx, bz = x1 - .48, cab_end + 1.66
    p.lathe([(0, 0), (.3, 0), (.32, .03), (.355, .2), (.37, .42), (.355, .64), (.32, .81), (.3, .84), (.29, .8), (0, .8)], 24, TIMBER, (.5, .3, .16), at=(bx, .97, bz))
    for y, r in ((.07, .328), (.24, .362), (.6, .362), (.77, .328)):
        S.ring(p, (bx, .97 + y, bz), (0, 1, 0), r, .016, PAINT, S.IRON, 28, 4)
    for i in range(16):
        an = i / 16 * math.tau
        p.tube([(bx + math.cos(an) * r, .97 + y, bz + math.sin(an) * r) for y, r in ((.03, .322), (.2, .358), (.42, .372), (.64, .358), (.81, .322))], .004, FABRIC, (.16, .09, .04), 3)
    for z, top in ((cab_end + .64, 1.77), (cab_end + 1.7, 2.26)):
        p.tube([(x0 + .03, .92, z), (x0 + .09, 1.77, z), (x0 + .3, top, z), (x0 + .96, top, z), (x0 + 1.22, 1.74, z), (xm + .5, 1.58, z), (x1 - .12, 1.57, z), (x1 - .03, .92, z)], .018, FABRIC, orange, 5)
        S.rbox(p, x1 - .07, x1 - .01, 1.05, 1.18, z - .045, z + .045, PAINT + SHINY + TURN, S.STEEL, r=.014)
    # tail
    S.rbox(p, x0 + .05, x1 - .05, .6, .72, z1 - .12, z1 - .03, PAINT, S.IRON, r=.03)
    for x in (x0 + .25, x1 - .25):
        S.lamp(p, (x, .66, z1 - .025), (0, 0, 1), .06, S.TAIL)
    S.plate(p, (xm, .66, z1 - .02), (0, 0, 1), .42, .11, 'SL-1000')
    # wheels: twins at the back, one front one burst off
    for zz in (fz, rz):
        S.bar(p, (xm - hw + .1, R, zz), (xm + hw - .1, R, zz), .065, PAINT, S.IRON, 9)
    for s in (-1, 1):
        S.wheel(p, (xm + s * (hw - .12), R, rz), R, .34, 'x', 'steel', (.6, .62, .66), hub=blue, sides=(s,))
        S.wheel(p, (xm + s * (hw - .1), R if s < 0 else R - .08, fz), R, .3, 'x', 'steel', (.6, .62, .66), hub=blue, flat=0 if s < 0 else .25, sides=(s,))
        S.rbox(p, xm + s * (hw - .12) - .18, xm + s * (hw - .12) + .18, .2, .86, rz + .56, rz + .6, FABRIC, S.RUBBER, r=.012)
    S.wheel(p, (x1 + .4, .16, rz - .4), .46, .3, 'y', 'steel', (.6, .62, .66), hub=blue)
    S.puck(p, (x0 + .0, .62, cab_end + .75), (1, 0, 0), .22, .0, METAL, S.CHROME, 4) if False else None
    p.lathe([(.2, -.34), (.23, -.3), (.23, .3), (.2, .34), (0, .34)], 20, METAL, S.CHROME, at=(x0 + .34, .6, cab_end + .7), rot=rot('X', 90))
    for z in (cab_end + .48, cab_end + .92):
        S.ring(p, (x0 + .34, .6, z), (0, 0, 1), .236, .016, PAINT, S.IRON)
    # fruit everywhere
    for i in range(42):
        x, z = x1 + p.r.gauss(.1, .35), b + p.r.gauss(-.7, .6)
        col = ((.95, .42, .04), (.95, .42, .04), (.4, .65, .08), (.75, .06, .04))[p.r.randrange(4)]
        r = p.r.uniform(.045, .062)
        S.dome(p, (x, r, z), (0, 1, 0), r, r, PAINT, col, 9)
        S.dome(p, (x, r, z), (0, -1, 0), r, r, PAINT, col, 9)
        p.tube([(x, r * 2, z), (x + .012, r * 2 + .022, z)], .004, TIMBER, (.3, .2, .1), 3)
    crate(p, x1 + .1, x1 + .72, 0, .34, b - .42, b + .12, hexc(0xb08a52))
    details.puddle(p, xm, a + .3, .6, .5, (.015, .012, .01), .006)
    S.glass_litter(p, x0 - .2, x1 + .2, z0 - .55, z0 - .05, 40)


# -------------------------------------------------------------------- boats
def sand_bank(p, x0, x1, z, side, base, h, reach=.95):
    """Sand heaped against something, thinning out to nothing."""
    rows = []
    n = 26
    for i in range(n + 1):
        t = i / n
        x = x0 + (x1 - x0) * t
        k = math.sin(math.pi * min(1, max(0, t * .92 + .04))) ** .5
        row = []
        for j in range(6):
            u = j / 5
            y = base - .02 + h * k * (1 - u) ** 1.7 * (.75 + .5 * noise.noise(Vector((x * 2.3, u * 3, z))))
            row.append(Vector((x, y, z + side * reach * u * k * (1 + .22 * noise.noise(Vector((x * 1.7, 0, z)))))))
        rows.append(row)
    S.loft(p, rows, SAND, (.95, .86, .66), caps=False, closed=False)


def hull_rings(stations, n=16):
    """Cross-sections of a hull along x: (x, half width, keel height, deck height)."""
    rings = []
    for x, w, k, d in stations:
        ring = []
        for i in range(n + 1):
            t = i / n * math.pi
            c, s = math.cos(t), math.sin(t)
            z = math.copysign(abs(c) ** .55, c) * w
            y = d - (d - k) * s ** 1.25
            ring.append((x, y, z))
        rings.append(ring)
    return rings


@vehicle('Beached speedboat')
def speedboat(p, B):
    x0, x1, base, top, z0, z1 = B[0]
    white, navy, red = (.88, .86, .8), hexc(0x1d3a63), (.7, .09, .06)
    zm, hw = (z0 + z1) / 2, (z1 - z0) / 2 - .12
    deck = base + 1.12
    L0, L1 = x0 + .42, x1 - .04
    stations = []
    for i in range(17):
        t = i / 16
        x = L0 + (L1 - L0) * t
        w = hw * (.9 + .1 * math.sin(math.pi * min(1, t / .5))) if t < .5 else hw * max(.02, 1 - ((t - .5) / .5) ** 2.1)
        keel = base + .16 + (.62 * ((t - .55) / .45) ** 2 if t > .55 else 0)
        d = deck + (.16 * t * t)
        stations.append((x, w, keel, d))
    rings = [[Vector((x, y, zm + z)) for x, y, z in r] for r in hull_rings(stations)]
    bm = bmesh.new()
    rows = [[bm.verts.new(v) for v in r] for r in rings]
    for a, b in zip(rows, rows[1:]):
        for k in range(len(a) - 1):
            bm.faces.new((a[k], a[k + 1], b[k + 1], b[k]))
    bm.faces.new(rows[0])
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces[:])
    S.finish_bm(p, bm, PAINT, white, paint=lambda c, n: (PAINT, navy) if c.y < base + .55 else (PAINT, red) if c.y < base + .68 else None)
    for side in (0, -1):
        p.tube([r[side] for r in rings], .04, PAINT + SHINY + TURN, S.STEEL, 8)
        p.tube([r[side] + Vector((0, -.09, (-1 if side == 0 else 1) * -.012)) for r in rings], .016, PAINT, red, 5)
    p.tube([r[len(r) // 2] for r in rings], .035, PAINT + SHINY + TURN, S.STEEL, 6)
    # the deck: a crowned foredeck and a timber well
    def deck_strip(a, b, col, surf, crown, inset=0.):
        rows = []
        for r in rings:
            x = r[0].x
            if not a <= x <= b:
                continue
            l, rr = r[-1], r[0]
            rows.append([Vector((x, l.y + crown * math.sin(math.pi * k / 8), l.z + (rr.z - l.z) * (inset + (1 - 2 * inset) * k / 8))) for k in range(9)])
        if len(rows) > 1:
            S.loft(p, rows, surf, col, caps=False, closed=False)

    mid = L0 + (L1 - L0) * .52
    deck_strip(mid - .02, L1 + .1, white, PAINT, .1)
    deck_strip(L0 - .1, L0 + .72, white, PAINT, .06)
    for i in range(14):
        z = zm - hw * .86 + i * hw * 1.72 / 13
        S.rbox(p, L0 + .7, mid + .02, deck - .06, deck - .025, z - hw * .06, z + hw * .06, TIMBER, shade((.6, .36, .18), p.r.uniform(.85, 1.1)), r=.008)
    for z in (zm - hw * .92, zm + hw * .92):
        S.rbox(p, L0 + .6, mid + .04, deck - .06, deck + .04, z - .08, z + .08, PAINT, white, r=.035)
    # windscreen: a curved band of glass in a chrome frame
    wx = mid + .12
    pts = [(wx - .42 * abs(k / 6) ** 1.6, zm + hw * .86 * k / 6) for k in range(-6, 7)]
    low = [Vector((x, deck + .1, z)) for x, z in pts]
    high = [Vector((x - .26, deck + .5, z * .96 + zm * .04)) for x, z in pts]
    for i in range(12):
        p.add([low[i], low[i + 1], high[i + 1], high[i]], [(0, 1, 2, 3)], GLASSY, (.16, .3, .36))
    p.tube(high, .022, METAL, S.CHROME, 7)
    p.tube(low, .018, METAL, S.CHROME, 6)
    for i in (0, 4, 8, 12):
        S.bar(p, low[i], high[i], .014, METAL, S.CHROME, 6)
    # helm and seats
    S.ring(p, (mid - .2, deck + .24, zm - .34), (1, .5, 0), .16, .022, FABRIC, S.BLACK, 24, 6)
    S.bar(p, (mid + .0, deck + .12, zm - .34), (mid - .2, deck + .24, zm - .34), .022, METAL, S.CHROME)
    for x in (L0 + 1.05, L0 + 2.0):
        for z in (zm - .42, zm + .42):
            S.rbox(p, x - .2, x + .22, deck - .02, deck + .14, z - .26, z + .26, FABRIC, (.85, .82, .72), r=.06, seg=3)
            S.rbox(p, x - .28, x - .14, deck + .1, deck + .55, z - .25, z + .25, FABRIC, red, r=.065, seg=3, rot=rot('Z', 12))
            for dz in (-.09, .09):
                S.seam(p, [(x - .18, deck + .143, z + dz), (x + .2, deck + .143, z + dz)], .006, col=(.4, .36, .28))
    # bow rail, cleats and lamp
    rail = [Vector((r[0].x, r[0].y + .22, zm + (r[0].z - zm) * .9)) for r in rings if r[0].x > mid + .2]
    other = [Vector((v.x, v.y, 2 * zm - v.z)) for v in rail]
    p.tube(rail + list(reversed(other)), .022, METAL, S.CHROME, 7)
    for v in (rail + other)[::2]:
        S.bar(p, v - Vector((0, .2, 0)), v, .016, METAL, S.CHROME, 6)
    for x in (L0 + .25, mid - .05, L1 - .5):
        for s in (-1, 1):
            r = min(rings, key=lambda q: abs(q[0].x - x))
            c = Vector((x, r[0].y + .02, zm + (r[0].z - zm) * s * .94))
            S.bar(p, c + Vector((-.06, .045, 0)), c + Vector((.06, .045, 0)), .016, METAL, S.CHROME, 6)
            S.bar(p, c, c + Vector((0, .045, 0)), .014, METAL, S.CHROME, 6)
    S.dome(p, (L1 - .2, deck + .24, zm), (0, 1, 0), .05, .06, PAINT + GLOW, (.2, .9, .3), 10)
    # the outboard
    S.rbox(p, x0 + .06, x0 + .46, deck - .12, deck + .36, zm - .2, zm + .2, PAINT, (.07, .08, .09), r=.13, seg=4)
    S.rbox(p, x0 + .08, x0 + .44, deck + .02, deck + .08, zm - .206, zm + .206, PAINT, red, r=.012)
    S.rbox(p, x0 + .18, x0 + .34, base + .34, deck - .1, zm - .07, zm + .07, PAINT + SHINY + TURN, S.STEEL, r=.05)
    S.puck(p, (x0 + .14, base + .42, zm), (-1, 0, 0), .07, .08, METAL, S.STEEL, 12, .6)
    for i in range(3):
        an = i / 3 * math.tau
        S.rbox(p, x0 + .09, x0 + .12, -.02, .2, -.07, .07, PAINT + SHINY + TURN, (.55, .4, .2), r=.012, rot=rot('X', math.degrees(an)),
               warp=lambda co, an=an: co + Vector((0, base + .42, zm)))
    for s in (-1, 1):
        details.word(p, 'SL-1000', (L0 + 1.1, base + .86, zm + s * (hw * .99 + .012)), (s, 0, 0), (0, 1, 0), .034, navy)
    S.ring(p, (L0 + .1, deck + .05, zm + hw * .93), (0, 0, 1), .2, .055, PAINT, (.95, .4, .06), 26, 9)
    for i in range(4):
        an = i / 4 * math.tau + .4
        S.ring(p, (L0 + .1 + math.cos(an) * .2, deck + .05 + math.sin(an) * .2, zm + hw * .93), (-math.sin(an), math.cos(an), 0), .058, .012, PAINT, white, 10, 4)
    # beached: sand heaped against the keel, rollers, rope and anchor
    for side in (-1, 1):
        sand_bank(p, L0 - .2, L1 - .3, zm + side * hw * .55, side, base, .3)
    for x in (L0 + .9, L0 + 3.6):
        S.bar(p, (x, base + .1, z0 - .05), (x, base + .1, z1 + .05), .1, TIMBER, (.45, .3, .18), 10)
    anchor = Vector((x1 - .15, base + .05, z1 + .45))
    p.tube([(L1 - .5, deck, zm + .3), (L1 - .3, base + .5, z1 + .05), (x1 - .4, base + .03, z1 + .25), (anchor.x, anchor.y + .02, anchor.z)], .017, TIMBER, (.75, .62, .4), 6)
    S.bar(p, anchor, anchor + Vector((.5, .02, .08)), .025, CONC, (.2, .12, .08))
    for s in (-1, 1):
        p.tube([anchor + Vector((.5, .02, .08)), anchor + Vector((.42, .03, .08 + s * .17)), anchor + Vector((.28, .08, .08 + s * .24))], lambda t: .026 - .018 * t, CONC, (.2, .12, .08), 7)
    S.pebbles(p, x0, x1 + .4, z0 - .5, z1 + .5, 50, .04, (.75, .68, .55), base)


def rowboat(p, x0, x1, base, top, z0, z1, col, seed):
    """An upturned clinker boat: overlapping planks, keel up."""
    zm, hw = (z0 + z1) / 2, (z1 - z0) / 2 - .06
    H = top - base - .1
    N, K = 18, 5
    stations = []
    for i in range(N + 1):
        t = i / N
        x = x0 + .06 + (x1 - x0 - .12) * t
        w = hw * max(.04, math.sin(math.pi * min(1, .16 + t * .84)) ** .55)
        k = H * (1 - .22 * abs(t - .4) ** 2)
        stations.append((x, w, k))
    for side in (-1, 1):
        for plank in range(K):
            a0, a1 = plank / K, (plank + 1) / K
            rows = []
            for x, w, k in stations:
                def at(a, lift):
                    ang = a * math.pi / 2
                    return Vector((x, base + .02 + k * math.sin(ang) + lift, zm + side * (w + lift * .6) * math.cos(ang) ** .6))
                rows.append([at(a0, .028), at((a0 + a1) / 2, .02), at(a1, .006), at(a1, -.02)])
            tone = shade(col, p.r.uniform(.88, 1.08))
            S.loft(p, rows, TIMBER, tone, caps=False, closed=False)
            p.tube([r[0] for r in rows], .006, FABRIC, (.04, .03, .02), 3)
            S.bolts(p, [rows[i][0] + Vector((0, .02, side * .006)) for i in range(1, N, 2)], (0, .5, side), .011, (.55, .4, .2))
    keel = [Vector((x, base + .02 + k + .03, zm)) for x, w, k in stations]
    p.tube(keel, .045, TIMBER, shade(col, .65), 7)
    for side in (-1, 1):
        p.tube([Vector((x, base + .05, zm + side * w)) for x, w, k in stations], .038, TIMBER, (.62, .44, .26), 7)
    # the transom and the stem post
    x, w, k = stations[0]
    S.shell(p, [(zm - w, base + .02)] + [(zm - math.cos(t) * w * (abs(math.cos(t)) ** -.4 if math.cos(t) else 0), base + .02 + math.sin(t) * k) for t in (i / 10 * math.pi for i in range(1, 10))] + [(zm + w, base + .02)],
            x - .03, x + .02, TIMBER, shade(col, .8), r=.012, axis='x')
    x, w, k = stations[-1]
    S.bar(p, (x, base + .02, zm), (x + .03, base + k + .1, zm), .04, TIMBER, shade(col, .65))


@vehicle('Upturned rowing boats')
def rowing(p, B):
    cols = ((.55, .26, .12), (.1, .34, .4))
    for n, (x0, x1, base, top, z0, z1) in enumerate(B):
        rowboat(p, x0, x1, base, top, z0, z1, cols[n % 2], n)
        side = 1 if n == 0 else -1
        z = (z1 + .3) if side > 0 else (z0 - .3)
        S.bar(p, (x0 - .2, base + .05, z + .1), (x1 - .5, base + .06, z - .05), .028, TIMBER, (.66, .46, .26), 9)
        S.shell(p, S.fillet([(x1 - .55, z - .14, .08), (x1 + .08, z - .12, .1), (x1 + .08, z + .03, .1), (x1 - .55, z + .05, .05)], 5), base + .03, base + .07, TIMBER, (.6, .12, .08), r=.012, axis='y')
        S.rbox(p, x1 - .24, x1 - .14, base + .025, base + .076, z - .13, z + .04, PAINT, (.9, .88, .8), r=.008)
        for k in range(5):
            S.ring(p, (x0 + .25, base + .02 + k * .02, z - side * .02), (0, 1, 0), .18 - k * .013, .014, TIMBER, (.75, .62, .4), 22, 5)
        # a lobster pot: half hoops and netting
        cx = x0 + 1.4 + n * .5
        zz = z + side * .22
        hoops = []
        for i in range(5):
            x = cx - .34 + i * .17
            hoops.append([Vector((x, base + .03 + math.sin(t) * .3, zz + math.cos(t) * .24)) for t in (k / 10 * math.pi for k in range(11))])
            p.tube(hoops[-1], .016, TIMBER, (.45, .3, .18), 5)
        for k in (0, 3, 5, 7, 10):
            p.tube([h_[k] for h_ in hoops], .011, TIMBER, (.45, .3, .18), 4)
        for a, b in zip(hoops, hoops[1:]):
            for k in range(0, 10, 2):
                p.tube([a[k], b[k + 2]], .0035, FABRIC, (.55, .46, .28), 3)
                p.tube([a[k + 2], b[k]], .0035, FABRIC, (.55, .46, .28), 3)
        S.dome(p, (x1 - .2, base + .11, z + side * .1), (0, 1, 0), .11, .13, PAINT, (.85, .2, .08), 14)
        S.dome(p, (x1 - .2, base + .11, z + side * .1), (0, -1, 0), .11, .1, PAINT, (.9, .88, .8), 14)
    x0, x1, base = B[0][0], B[0][1], B[0][2]
    S.pebbles(p, x0 - .5, x1 + .4, B[0][4] - .4, B[1][5] + .4, 80, .035, (.75, .68, .55), base)
    for _ in range(26):
        x, z = p.r.uniform(x0 - .4, x1 + .4), p.r.uniform(B[0][5] + .1, B[1][4] - .1)
        d = Vector((p.r.uniform(-1, 1), 0, p.r.uniform(-1, 1))).normalized() * p.r.uniform(.08, .25)
        q = Vector((x, base + .014, z))
        p.tube([q - d, q, q + d * .8 + Vector((-d.z, 0, d.x)) * .4], lambda t: .012 * (1 - abs(t - .5)), LEAF, (.3, .34, .14), 4)
