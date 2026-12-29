"""The second pass over every model: the small things that say what it is.

Loaded by `obstacles.py` and `build-props.py`, and run on a prop right after its
main shape. New parts stay inside the collision boxes, or are thin enough (or low
enough on the ground) that nothing seen there ought to stop you.
"""
import math

import bmesh
from mathutils import Vector

ORANGE, BLACK, WHITEISH = (.95, .45, .08), (.04, .04, .045), (.93, .92, .88)
AMBER, TAIL, PLASTIC = (1, .62, .12), (.65, .05, .04), (.16, .17, .19)


def add(g):
    globals().update({k: v for k, v in g.items() if k[:1] != '_' and k not in globals()})


# ------------------------------------------------------------------ small parts
def disc(p, c, r, t, surf, col, axis='y', n=12):
    turn = None if axis == 'y' else rot('X', 90) if axis == 'z' else rot('Z', -90)
    p.lathe([(r, -t / 2), (r, t / 2), (0, t / 2)], n, surf, col, at=c, rot=turn)


def ball(p, c, r, surf, col, n=8):
    p.lathe([(0, -r), (r * .72, -r * .7), (r, 0), (r * .72, r * .7), (0, r)], n, surf, col, at=c)


def cone(p, c, r, h, surf, col, n=8, turn=None):
    p.lathe([(r, 0), (0, h)], n, surf, col, at=c, rot=turn)


def quad(p, a, b, c, d, surf, col):
    p.add([a, b, c, d], [(0, 1, 2, 3)], surf, col)


def flat(p, pts, y, surf, col):
    """A shape lying on the ground, facing the sky."""
    p.add([(x, y, z) for x, z in pts], [tuple(range(len(pts)))], surf, col, up=True)


def puddle(p, x, z, rx, rz, col, y=.008, surf=None):
    n = 14
    pts = [(x + math.cos(a) * rx * p.r.uniform(.7, 1.15), z + math.sin(a) * rz * p.r.uniform(.7, 1.15))
           for a in (i / n * math.tau for i in range(n))]
    flat(p, pts, y, PAINT if surf is None else surf, col)


def litter(p, x0, x1, z0, z1, n, size, cols, y=.012, surf=None):
    for _ in range(n):
        x, z, a = p.r.uniform(x0, x1), p.r.uniform(z0, z1), p.r.uniform(0, math.tau)
        s = size * p.r.uniform(.6, 1.4)
        pts = [(x + math.cos(a + k) * s * (1 if k < 3 else .45), z + math.sin(a + k) * s * (1 if k < 3 else .45)) for k in (0, 2.2, 4.1)]
        flat(p, pts, y + p.r.random() * .008, PAINT if surf is None else surf, cols[p.r.randrange(len(cols))])


def rope_coil(p, x, y, z, r=.16, turns=3, col=(.78, .66, .44)):
    for k in range(turns):
        hoop(p, (x, y + .02 + k * .026, z), r - k * .016, .016, FABRIC, col, 'y', 14, 4)


def lying_bottle(p, x, y, z, yaw, col):
    turn = rot('Y', yaw) @ rot('Z', -90)
    p.lathe([(.038, -.14), (.04, .02), (.014, .08), (.014, .15), (.017, .16)], 7, PAINT, col, at=(x, y + .04, z), rot=turn)


def can(p, x, z, yaw, col):
    p.lathe([(.033, -.06), (.035, -.05), (.035, .05), (.033, .06)], 7, PAINT, col, at=(x, .036, z), rot=rot('Y', yaw) @ rot('Z', -90))


def mushroom(p, x, y, z, k=1.):
    p.lathe([(.018 * k, 0), (.014 * k, .06 * k)], 6, PAINT, WHITEISH, at=(x, y, z))
    p.lathe([(.055 * k, .055 * k), (.04 * k, .085 * k), (0, .1 * k)], 8, PAINT, (.82, .12, .08), at=(x, y, z))


FONT = {
    'A': '01110100011000111111100011000110001',
    'B': '11110100011000111110100011000111110',
    'C': '01110100011000010000100001000101110',
    'D': '11110100011000110001100011000111110',
    'E': '11111100001000011110100001000011111',
    'F': '11111100001000011110100001000010000',
    'G': '01110100011000010111100011000101111',
    'H': '10001100011000111111100011000110001',
    'I': '01110001000010000100001000010001110',
    'J': '00111000100001000010000101001001100',
    'K': '10001100101010011000101001001010001',
    'L': '10000100001000010000100001000011111',
    'M': '10001110111010110101100011000110001',
    'N': '10001110011010110011100011000110001',
    'O': '01110100011000110001100011000101110',
    'P': '11110100011000111110100001000010000',
    'Q': '01110100011000110001101011001001101',
    'R': '11110100011000111110101001001010001',
    'S': '01111100001000001110000010000111110',
    'T': '11111001000010000100001000010000100',
    'U': '10001100011000110001100011000101110',
    'V': '10001100011000110001100010101000100',
    'W': '10001100011000110101101011010101010',
    'X': '10001100010101000100010101000110001',
    'Y': '10001100010101000100001000010000100',
    'Z': '11111000010001000100010001000011111',
    '0': '01110100011001110101110011000101110',
    '1': '00100011000010000100001000010001110',
    '2': '01110100010000100010001000100011111',
    '7': '11111000010001000100010000100001000',
    '8': '01110100011000101110100011000101110',
    '-': '00000000000000011111000000000000000',
    '!': '00100001000010000100001000000000100',
}


def word(p, s, at, right, up, cell, col, surf=None, lift=.004):
    """Block letters. `at` is the middle, `right` and `up` the directions they run."""
    r, u = Vector(right).normalized(), Vector(up).normalized()
    n = r.cross(u).normalized() * lift
    cell *= 5 / 7  # sizes are given for a letter five cells tall
    w = (len(s) * 6 - 1) * cell
    o = Vector(at) - r * w / 2 - u * cell * 3.5 + n
    for i, ch in enumerate(s):
        bits = FONT.get(ch)
        if not bits:
            continue
        for row in range(7):
            col0 = 0
            while col0 < 5:
                if bits[row * 5 + col0] != '1':
                    col0 += 1
                    continue
                col1 = col0
                while col1 < 5 and bits[row * 5 + col1] == '1':
                    col1 += 1
                a = o + r * (i * 6 + col0) * cell + u * (6 - row) * cell
                b = a + r * (col1 - col0) * cell
                quad(p, a, b, b + u * cell, a + u * cell, PAINT if surf is None else surf, col)
                col0 = col1


def arch(p, x, y, z, R, r, col, surf=None, n=10):
    """Half a ring standing over a wheel, seen from z."""
    p.tube([(x + math.cos(a) * R, y + math.sin(a) * R, z) for a in (i / n * math.pi for i in range(n + 1))],
           r, PAINT if surf is None else surf, col, 5)


def treads(p, c, R, w, n=14):
    """Lugs round a tyre whose axle runs along z."""
    for i in range(n):
        a = i / n * math.tau
        u, v = math.cos(a), math.sin(a)
        t = Vector((-v, u, 0)) * .035
        q = Vector((c[0] + u * R, c[1] + v * R, c[2]))
        out = Vector((u, v, 0)) * .03
        z = Vector((0, 0, w * .42))
        for s in (-1, 1):
            a0, a1 = q - t + z * s, q + t + z * s
            quad(p, a0, a1, a1 + out, a0 + out, PAINT, (.06, .06, .065))
        quad(p, q - t + out - z, q + t + out - z, q + t + out + z, q - t + out + z, PAINT, (.09, .09, .095))


def cobweb(p, c, a, b, n=4):
    c, a, b = Vector(c), Vector(a), Vector(b)
    spokes = [c + a.lerp(b, i / n) for i in range(n + 1)]
    for s in spokes:
        p.tube([c, s], .0015, PAINT, (.85, .85, .87), 3)
    for k in (.4, .7):
        p.tube([c.lerp(s, k) for s in spokes], .0012, PAINT, (.85, .85, .87), 3)


# ------------------------------------------------------------------- road
def truck(p, B):
    x0, x1, z0, z1 = B[0][0], B[2][1], B[0][4], B[0][5]
    y0, top, zm = B[1][2], B[1][3], (B[0][4] + B[0][5]) / 2
    # rear doors: lock rods, hinges and handles
    for z in (zm - .5, zm - .16, zm + .16, zm + .5):
        p.tube([(x0 - .02, y0 + .2, z), (x0 - .02, top - .12, z)], .016, PAINT, CHROME, 5)
    for z in (z0 + .1, z1 - .1):
        for k in range(4):
            p.box(x0 - .025, x0, y0 + .35 + k * .45, y0 + .45 + k * .45, z - .04, z + .04, PAINT, DARK)
    for z in (zm - .33, zm + .33):
        p.box(x0 - .045, x0 - .02, y0 + .8, y0 + .86, z - .14, z + .14, PAINT, CHROME)
    p.box(x0 - .02, x0, y0 + .02, y0 + .14, z0 + .15, z0 + .45, PAINT, TAIL)
    p.box(x0 - .02, x0, y0 + .02, y0 + .14, z1 - .45, z1 - .15, PAINT, TAIL)
    # hazard diamonds and a warning on both flanks
    for z, s in ((z0 + .03, -1), (z1 - .03, 1)):
        for x, c in ((x0 + 1.3, ORANGE), (x1 - .55, (.95, .82, .1))):
            r = .24
            pts = [(x, 1.62 - r), (x + r, 1.62), (x, 1.62 + r), (x - r, 1.62)]
            prism(p, pts, z + s * .03, z + s * .042, PAINT, c)
            prism(p, [(x + (u - x) * .5, 1.62 + (v - 1.62) * .5) for u, v in pts], z + s * .042, z + s * .048, PAINT, BLACK)
        word(p, 'FIREWORKS', ((x0 + x1) / 2 - .2, 2.28, z + s * .034), (s, 0, 0), (0, 1, 0), .055, WHITEISH)
    b = B[2]
    for x in (b[0] + .42, b[1] - .42):
        arch(p, x, .42, z0 + .08, .5, .045, DARK)
        arch(p, x, .42, z1 - .08, .5, .045, DARK)
    for z in (z0 + .22, z1 - .22):
        p.box(b[0] - .05, b[0] - .01, .12, .72, z - .2, z + .2, PAINT, RUBBER)
    # the cab
    a0, a1, _, h, c0, c1 = B[3]
    for x in (a0 + .2, a1 - .2):
        p.tube([(x, .75, c0 + .2), (x, h - .1, c0 + .2)], .075, PAINT, CHROME, 8)
        p.tube([(x, h - .28, c0 + .2), (x, h - .02, c0 + .2)], .09, PAINT, DARK, 8)
        lamp(p, (x, 1.1, c0 + .02), col=TAIL, r=.06, axis='z')
    for x, s in ((a0 + .03, -1), (a1 - .03, 1)):
        for z in (c0 + .62, c1 - .5):
            p.box(x - .012, x + .012, .62, 2.3, z - .008, z + .008, PAINT, DARK)
        p.box(x + s * .02 - .02, x + s * .02 + .02, 1.38, 1.43, c0 + .74, c0 + .96, PAINT, CHROME)
        for y in (.38, .62):
            p.box(x + s * .05 - .07, x + s * .05 + .07, y, y + .04, c0 + 1.05, c0 + 1.75, PAINT, DARK)
    for i in range(3):
        lamp(p, (a0 + .65 + i * .7, h + .0, c1 - .5), col=AMBER, r=.05, axis='z')
    zf = lambda y: c1 - .125 - (y - 1.68) * .162
    for pts in (((.6, 1.75), (1.0, 2.05), (.92, 2.3)), ((1.0, 2.05), (1.45, 1.98), (1.7, 2.2)), ((1.0, 2.05), (1.15, 1.72))):
        p.tube([(a0 + u, y, zf(y) + .006) for u, y in pts], .006, PAINT, (.85, .9, .92), 3)
    # rockets spilt from the front of the load
    for i in range(7):
        x, z = x0 + p.r.uniform(-.2, 1.7), z1 + p.r.uniform(.12, .55)
        turn = rot('Y', p.r.uniform(0, 360)) @ rot('Z', -90)
        c = (.85, .15, .12) if i % 2 else (.95, .75, .2)
        p.lathe([(.045, -.14), (.045, .1)], 7, PAINT, c, at=(x, .05, z), rot=turn)
        p.lathe([(.06, .1), (0, .2)], 7, PAINT, (.2, .25, .5), at=(x, .05, z), rot=turn)
        p.tube([(x, .05, z), Vector((x, .05, z)) + turn @ Vector((0, -.42, 0))], .006, TIMBER, WOOD, 4)
    litter(p, x0 - .2, x0 + 2.0, z1 + .05, z1 + .7, 40, .035, [(.95, .8, .3), (.75, .62, .35)])


def bus(p, B):
    x0, x1, y0, y1, z0, z1 = B[0]
    face = z1 - .26
    iron = (.14, .13, .13)
    # fuel tank, exhaust with its silencer, springs and the differential
    p.box(x0 + 6.0, x0 + 7.5, .22, .68, face, face + .2, PAINT, (.3, .31, .33), .08)
    for x in (x0 + 6.25, x0 + 7.25):
        p.box(x - .03, x + .03, .2, .7, face + .2, face + .22, PAINT, CHROME)
    disc(p, (x0 + 6.75, .45, face + .22), .08, .04, PAINT, CHROME, 'z')
    p.tube([(x0 + .9, 1.95, face + .1), (x0 + 4.2, 1.98, face + .12), (x0 + 5.0, 2.14, face + .1), (x1 - 1.0, 2.15, face + .09), (x1 - .2, 2.0, face + .1)], .055, PAINT, RUST, 7)
    p.tube([(x0 + 6.4, 2.15, face + .11), (x0 + 7.7, 2.15, face + .11)], .13, PAINT, (.34, .28, .22), 10)
    for x in (x0 + 1.8, x1 - 2.0):
        for y in (.55, y1 - .55):
            for k in range(3):
                p.tube([(x - .55 + k * .1, y - .18, face + .09 + k * .025), (x, y - .14, face + .07 + k * .025), (x + .55 - k * .1, y - .18, face + .09 + k * .025)], .018, PAINT, DARK, 4)
        ball(p, (x, 1.25, face + .1), .14, PAINT, iron, 10)
    for i in range(14):
        x = x0 + .55 + i * .65
        for y in (.3, y1 - .3):
            disc(p, (x, y, face + .045), .022, .02, PAINT, RUST, 'z', 6)
    # broken windows up top: cracks and glass in the road
    for i in (2, 5):
        c = Vector((x0 + 1.15 + i * 1.1, y1 - .006, z0 + .98))
        for k in range(6):
            a = k * 1.05 + p.r.uniform(-.3, .3)
            p.tube([c, c + Vector((math.cos(a) * .2, 0, math.sin(a) * .2)), c + Vector((math.cos(a + .25) * .42, 0, math.sin(a + .25) * .42))], .006, PAINT, (.88, .93, .95), 3)
    litter(p, x0 + 1.5, x1 - 1, z1 + .02, z1 + .45, 70, .04, [(.75, .85, .9), (.6, .72, .8)])
    word(p, '1000 TOURS', ((x0 + x1) / 2, y1 - .02, z0 + 1.825), (1, 0, 0), (0, 0, -1), .04, (.12, .2, .4))
    # luggage thrown from the hold
    for i, (dx, dz, c, yaw) in enumerate(((-.6, .5, (.55, .1, .1), 20), (-.45, 1.3, (.15, .3, .45), -35), (-.75, 2.0, (.6, .45, .15), 70))):
        turn = rot('Y', yaw)
        p.box(x0 + dx - .3, x0 + dx + .3, 0, .2, z0 + dz - .2, z0 + dz + .2, FABRIC, c, .05, rot=turn)
        hoop(p, (x0 + dx, .215, z0 + dz), .08, .016, PAINT, DARK, 'y', 10, 4)


def pickup(p, B):
    bed, cab, hood = B
    x0, x1, z0, z1 = bed[0], hood[1], bed[4], bed[5]
    green = hexc(0x5f7f4a)
    for x in (x0 + .75, x1 - .62):
        for z in (z0 + .02, z1 - .02):
            arch(p, x, .4, z, .47, .05, shade(green, .55))
    for z, s in ((z0 + .02, -1), (z1 - .02, 1)):
        p.tube([(cab[1] - .28, 1.3, z - s * .08), (cab[1] - .18, 1.45, z + s * .08)], .02, PAINT, DARK, 5)
        p.box(cab[1] - .24, cab[1] - .14, 1.37, 1.62, z + s * .03, z + s * .11, PAINT, DARK, .025)
        for x in (cab[0] + .12, cab[1] - .5):
            p.box(x - .006, x + .006, .55, 1.22, z + s * -.018, z + s * -.006, PAINT, DARK)
    # roll bar with spot lamps, tailgate and tools
    b = cab[0] - .12
    p.tube([(b, .7, z0 + .18), (b, 1.62, z0 + .24), (b, 1.68, z0 + .45), (b, 1.68, z1 - .45), (b, 1.62, z1 - .24), (b, .7, z1 - .18)], .045, PAINT, DARK, 7)
    for z in (z0 + .7, z1 - .7):
        lamp(p, (b + .05, 1.76, z), col=AMBER, r=.07)
    for y in (.8, 1.14):
        p.box(x0 - .012, x0, y, y + .02, z0 + .24, z1 - .24, PAINT, shade(green, .6))
    p.box(x0 - .035, x0, 1.0, 1.06, (z0 + z1) / 2 - .15, (z0 + z1) / 2 + .15, PAINT, CHROME)
    word(p, '1000', (x0 - .004, .93, (z0 + z1) / 2), (0, 0, 1), (0, 1, 0), .025, WHITEISH)
    p.tube([(x0 + .35, .73, z1 - .28), (x0 + 1.9, 1.2, z1 - .3)], .018, TIMBER, WOOD, 6)
    p.box(x0 + 1.88, x0 + 2.0, 1.12, 1.34, z1 - .42, z1 - .18, PAINT, (.4, .42, .45), .03)
    wheel(p, (x1 + .42, .14, z0 + .55), .38, .24, 'y')
    for x in (x0 + .75, x1 - .62):
        for z in (z0 - .05, z1 + .05):
            puddle(p, x, z, .55, .22, (.2, .13, .07))
    litter(p, x0, x1 + .3, z1 + .02, z1 + .4, 40, .045, [(.24, .16, .09), (.3, .22, .12)])


def mixer(p, B):
    x0, x1, _, h, z0, z1 = B[0]
    orange, mid = hexc(0xd77a2c), (z0 + z1) / 2
    prof = [(.6, 0), (.95, .35), (1.3, .9), (1.4, 1.5), (1.33, 2.1), (1.1, 2.8), (.82, 3.3), (.6, 3.7)]

    def rad(d):
        for (ra, da), (rb, db) in zip(prof, prof[1:]):
            if d <= db:
                return ra + (rb - ra) * (d - da) / (db - da)
        return prof[-1][0]

    for k in range(2):  # the two spiral ribs that show which way it turned
        pts = []
        for i in range(34):
            d = .15 + i / 33 * 3.45
            a = k * math.pi + d * 1.9
            r = rad(d) + .025
            pts.append((x0 + 2.1 + d, 1.4 + math.cos(a) * r, mid + math.sin(a) * r))
        p.tube(pts, .035, PAINT, shade(orange, .6), 5)
    p.lathe([(.5, 3.72), (.66, 3.95), (.6, 3.96), (.46, 3.74)], 16, PAINT, (.4, .42, .45), at=(x0 + 2.1, 1.4, mid), rot=rot('Z', -90))
    for z in (z0 + .2, z0 + .55):
        p.tube([(x0 + 2.35, .05, z), (x0 + 2.55, 1.0, z + .25)], .028, PAINT, CHROME, 6)
    for i in range(4):
        p.tube([(x0 + 2.39 + i * .04, .25 + i * .2, z0 + .25 + i * .05), (x0 + 2.39 + i * .04, .25 + i * .2, z0 + .6 + i * .05)], .018, PAINT, CHROME, 5)
    p.tube([(x0 + 2.4, .3, mid + .75), (x0 + 3.3, .55, mid + .8)], .1, PAINT, DARK, 8)
    p.tube([(x0 + 3.3, .55, mid + .8), (x0 + 4.0, .78, mid + .82)], .065, PAINT, CHROME, 8)
    for z in (z0 + .35, z1 - .35):
        lamp(p, (x0 - .0, .2, z), r=.09)
    p.box(x0 - .04, x0 + .02, .45, .6, mid - .35, mid + .35, PAINT, WHITEISH)
    word(p, 'MIX-1000', (x0 - .045, .525, mid), (0, 0, 1), (0, 1, 0), .02, BLACK)
    puddle(p, x1 + .15, mid + .15, 1.0, .95, (.55, .54, .5), .01, CONC)
    puddle(p, x1 - .6, mid - .8, .5, .4, (.6, .59, .55), .014, CONC)


def barriers(p, B):
    for n, (x0, x1, _, h, z0, z1) in enumerate(B):
        mid, w = (z0 + z1) / 2, (z1 - z0) / 2
        for i in range(2):
            a, b = x0 + (x1 - x0) * i / 2 + .03, x0 + (x1 - x0) * (i + 1) / 2 - .03
            u = a + .08
            while u < b - .3:
                for s in (-1, 1):
                    prism(p, [(u, .02), (u + .11, .02), (u + .22, .15), (u + .11, .15)], mid + s * w, mid + s * (w + .006), PAINT, (.95, .7, .08))
                u += .3
            cx = (a + b) / 2
            p.box(cx - .08, cx + .08, h, h + .05, mid - .07, mid + .07, PAINT, PLASTIC)
            p.lathe([(.06, .05), (.055, .1), (0, .13)], 10, PAINT + GLOW, AMBER, at=(cx, h, mid))
            for dx in (-.45, .45):
                hoop(p, (cx + dx, h, mid), .06, .012, PAINT, RUST, 'z', 10, 4)
        for k in range(7):
            s = p.r.uniform(.05, .12)
            p.rock((p.r.uniform(x0, x1), -.02, mid + p.r.choice((-1, 1)) * (w + p.r.uniform(.05, .35))), (s, s * .7, s), (.8, .78, .72), 90 + n * 9 + k, 1, CONC)
        # a traffic cone knocked flat
        cx, cz, turn = x1 - .5, z1 + .3, rot('Y', 28) @ rot('Z', -96)
        p.lathe([(.15, 0), (.1, .2), (.075, .3), (.04, .46), (.012, .5)], 10, PAINT, ORANGE, at=(cx, .15, cz), rot=turn)
        p.lathe([(.104, .19), (.079, .29)], 10, PAINT, WHITEISH, at=(cx, .15, cz), rot=turn)
        p.lathe([(.2, -.03), (.2, 0), (0, 0)], 4, PAINT, BLACK, at=(cx, .15, cz), rot=turn)


def billboards(p, B):
    for n, (x0, x1, _, h, z0, z1) in enumerate(B):
        mid, cx = (z0 + z1) / 2, (x0 + x1) / 2
        lean = rot('X', -9 if n else 9)
        cy = (.62 + h - .04) / 2

        def on(dx, dy, dz=.092):
            return Vector((cx, cy, mid)) + lean @ Vector((dx, dy, dz))

        right, up = lean @ Vector((1, 0, 0)), lean @ Vector((0, 1, 0))
        ink = (.98, .95, .88) if n == 0 else (.1, .14, .32)
        lines = (('NYE PARTY', .28, .032), ('TONIGHT', -.08, .034), ('STRIKE 1000', -.44, .028)) if n == 0 else (('FIZZ', .26, .045), ('NOW COLD', -.1, .032), ('1000', -.45, .034))
        for s, dy, cell in lines:
            word(p, s, on(.5, dy, .082), right, up, cell, ink, lift=.008)
        # sun rays, a torn corner curling off, two lamps on arms
        for k in range(10):
            a = k / 10 * math.tau
            p.tube([on(-.75 + math.cos(a) * .56, .2 + math.sin(a) * .56, .07), on(-.75 + math.cos(a) * .72, .2 + math.sin(a) * .72, .07)], .016, PAINT, (.98, .8, .25), 4)
        quad(p, on(x1 - cx - .02, -.3, .07), on(x1 - cx - .02, -.72, .07), on(x1 - cx - .5, -.72, .07), on(x1 - cx - .3, -.45, .3), PAINT, (.92, .9, .84))
        for dx in (-.85, .85):
            a = on(dx, (h - .04) - cy, 0)
            p.tube([a, a + Vector((0, .14, .1)), a + Vector((0, .1, .3))], .018, PAINT, DARK, 5)
            p.lathe([(.09, 0), (.05, .07), (0, .08)], 8, PAINT, DARK, at=a + Vector((0, .05, .3)))
            p.lathe([(.06, -.012), (0, -.03)], 8, PAINT + GLOW, (1, .85, .55), at=a + Vector((0, .055, .3)))
        litter(p, x0, x1, z1 - .1, z1 + .5, 26, .08, [(.92, .9, .84), (.1, .5, .55), (.93, .4, .35)])


def lamp_post(p, B):
    x0, x1, _, h, z0, z1 = B[0]
    mid, steel = (z0 + z1) / 2, hexc(0x3d4043)
    turn = rot('Z', -90)
    p.lathe([(.2, 0), (.2, .08), (.15, .12), (.17, .2), (.13, .28), (.14, .5), (.12, .56)], 10, PAINT, steel, at=(x0 + .42, .17, mid), rot=turn, flute=0)
    for i in range(8):
        a = i / 8 * math.tau
        p.tube([(x0 + .5, .17 + math.cos(a) * .15, mid + math.sin(a) * .15), (x0 + .92, .17 + math.cos(a) * .13, mid + math.sin(a) * .13)], .014, PAINT, shade(steel, 1.4), 4)
    for dz in (-.15, .15):
        for dx in (.1, .34):
            disc(p, (x0 + dx, .155, mid + dz), .03, .03, PAINT, RUST, 'y', 6)
    for k, c in enumerate(((.75, .1, .08), (.1, .1, .12), (.9, .75, .1))):
        z = mid - .08 + k * .08
        p.tube([(x0 + .05, .12, z), (x0 - .18, .2 - k * .04, z + .08), (x0 - .3, .02, z + (k - 1) * .2)], .012, PAINT, c, 4)
    # the lantern's cage, burst open on the road
    at = Vector((x1 - .12, .22, mid + .08))
    for i in range(6):
        a = i / 6 * math.tau
        u = Vector((0, math.cos(a), math.sin(a)))
        p.tube([at + u * .09, at + Vector((.18, 0, 0)) + u * .19, at + Vector((.34, 0, 0)) + u * .15], .012, PAINT, DARK, 4)
    for dx, r in ((.18, .19), (.34, .15)):
        hoop(p, at + Vector((dx, 0, 0)), r, .014, PAINT, DARK, 'x', 14, 4)
    p.lathe([(.18, 0), (.08, .1), (.03, .12), (0, .17)], 10, PAINT, DARK, at=at + Vector((.34, 0, 0)), rot=turn)
    p.tube([(x1 - 1.2, .2, mid), (x1 - .95, .42, mid + .15), (x1 - .7, .4, mid + .32), (x1 - .68, .24, mid + .34)], .022, PAINT, steel, 6)
    litter(p, x1 - .6, x1 + .7, mid - .55, mid + .6, 50, .05, [(.8, .9, .92), (.95, .9, .65)])
    for k in range(6):
        s = p.r.uniform(.08, .16)
        p.rock((x0 + p.r.uniform(-.3, .7), -.02, mid + p.r.uniform(-.4, .4)), (s, s * .5, s), (.6, .58, .55), 70 + k, 1, CONC)


# ------------------------------------------------------------------ alley
def van(p, B):
    x0, x1, _, h, z0, z1 = B[0]
    cream, red = hexc(0xe9e2d2), (.8, .22, .2)
    nose, f = x1 - 1.45, z1 - .1
    a, b = x0 + .7, nose - .5
    # chalk menu beside the hatch
    p.box(nose - .44, nose - .07, 1.12, 1.82, f - .02, f + .018, TIMBER, DARKWOOD)
    p.box(nose - .41, nose - .1, 1.15, 1.79, f + .018, f + .024, PAINT, (.09, .11, .1))
    word(p, 'MENU', (nose - .255, 1.7, f + .024), (1, 0, 0), (0, 1, 0), .016, WHITEISH)
    for i in range(5):
        y = 1.55 - i * .085
        p.box(nose - .38, nose - .24 - (i % 3) * .02, y, y + .018, f + .024, f + .027, PAINT, (.75, .78, .72))
        p.box(nose - .17, nose - .13, y, y + .018, f + .024, f + .027, PAINT, (.95, .75, .3))
    # cupcakes along the counter
    for i in range(6):
        x = a + .12 + i * (b - a - .2) / 5
        p.lathe([(.035, 0), (.05, .055)], 8, PAINT, (.55, .32, .16), at=(x, 1.16, z1 - .06))
        p.lathe([(.055, .055), (.04, .09), (.02, .11), (0, .13)], 8, PAINT, ((.95, .55, .65), (.97, .92, .75), (.5, .8, .75))[i % 3], at=(x, 1.16, z1 - .06))
        ball(p, (x, 1.3, z1 - .06), .016, PAINT, (.85, .08, .1), 6)
    word(p, 'EATS', ((a + b) / 2, 2.08, f + .002), (1, 0, 0), (0, 1, 0), .035, red)
    word(p, 'CATERING', ((x0 + nose) / 2, 1.55, z0 + .012), (-1, 0, 0), (0, 1, 0), .06, red)
    for x, s in (((x0 + nose) / 2 - 1.25, -1), ((x0 + nose) / 2 + 1.25, 1)):
        p.box(x - .015, x + .015, 1.28, 1.68, z0 + .0, z0 + .02, PAINT, CHROME)
        if s < 0:
            for dx in (-.03, 0, .03):
                p.box(x + dx - .008, x + dx + .008, 1.66, 1.84, z0, z0 + .02, PAINT, CHROME)
        else:
            disc(p, (x, 1.76, z0 + .01), .065, .02, PAINT, CHROME, 'z')
    for x in (x0 + 1.0, x0 + 2.4):
        p.box(x, x + .55, h - .02, h + .07, (z0 + z1) / 2 - .25, (z0 + z1) / 2 + .25, PAINT, (.6, .62, .65), .03)
    for z, s in ((z0 + .06, -1), (z1 - .14, 1)):
        p.tube([(x1 - .42, 1.3, z), (x1 - .3, 1.42, z + s * .1)], .018, PAINT, DARK, 5)
        p.box(x1 - .36, x1 - .26, 1.34, 1.58, z + s * .06, z + s * .12, PAINT, DARK, .025)
        p.box(nose + .0, nose + .014, .55, 1.95, z - .006, z + .006, PAINT, DARK)
    for z in (z0 + .3, z1 - .4):
        p.box(x0 - .03, x0, .9, 1.2, z - .09, z + .09, PAINT, TAIL)
    for x in (x0 + .85, x1 - .68):
        arch(p, x, .4, z0 + .07, .47, .04, DARK)
        arch(p, x, .4, z1 - .1, .47, .04, DARK)
    litter(p, x0, nose, z1 + .02, z1 + .45, 30, .05, [WHITEISH, (.9, .35, .3)])


def bins(p, B):
    for n, (x0, x1, _, h, z0, z1) in enumerate(B):
        a, b = x0, x0 + .68
        cx = (a + b) / 2
        front = z1 - .115
        p.box(cx - .15, cx + .15, .62, .92, front - .004, front + .012, PAINT, WHITEISH)
        word(p, '1' if n else '0', (cx, .77, front + .012), (1, 0, 0), (0, 1, 0), .03, (.1, .5, .2))
        for k in range(3):
            q = k / 3 * math.tau
            p.tube([(cx + math.cos(q) * .1, .77 + math.sin(q) * .1, front + .016), (cx + math.cos(q + 1.7) * .1, .77 + math.sin(q + 1.7) * .1, front + .016)], .012, PAINT, (.1, .5, .2), 4)
        cone(p, (x1 - .28, .5, z1 - .24), .05, .1, FABRIC, (.1, .1, .12), 6)
        for s in (-1, 1):
            p.tube([(x1 - .28, .53, z1 - .24), (x1 - .28 + s * .09, .6, z1 - .22)], .014, FABRIC, (.12, .12, .14), 4)
        p.lathe([(.17, 0), (.22, .13), (.12, .34), (.03, .42)], 9, FABRIC, (.2, .2, .23), at=(x1 - .6, 0, z1 - .2))
        d = -1 if x0 < 0 else 1
        for i in range(4):
            lying_bottle(p, cx + p.r.uniform(-.4, .7), 0, z1 + p.r.uniform(.02, .35), p.r.uniform(0, 180), ((.05, .25, .1), (.4, .18, .05), (.6, .8, .8))[i % 3])
        for i in range(5):
            can(p, cx + p.r.uniform(-.5, 1.0), z1 + p.r.uniform(.05, .5), p.r.uniform(0, 180), ((.8, .1, .1), (.75, .77, .8), (.1, .3, .7))[i % 3])
        flat(p, [(a - .3, z0 + .2), (a + .05, z0 + .1), (a + .15, z0 + .65), (a - .22, z0 + .75)], .02, TIMBER, (.75, .55, .35))


def buggy(p, B):
    x0, x1, _, h, z0, z1 = B[0]
    mid = (z0 + z1) / 2
    teal = hexc(0x2f7d7a)
    # chassis rails, battery pack and drive shaft on the upturned floor
    for y in (.42, h - .42):
        p.tube([(x0 + .2, y, mid + .11), (x1 - .4, y, mid + .11)], .035, PAINT, DARK, 6)
    p.box(x0 + .75, x0 + 1.45, .5, .85, mid + .08, mid + .24, PAINT, PLASTIC, .04)
    for i, c in enumerate(((.85, .1, .08), (.1, .1, .1))):
        disc(p, (x0 + .92 + i * .34, .8, mid + .26), .05, .05, PAINT, c, 'z')
        p.tube([(x0 + .92 + i * .34, .8, mid + .27), (x0 + 1.1 + i * .34, .95, mid + .28), (x0 + 1.55 + i * .1, .7, mid + .12)], .014, PAINT, c, 4)
    p.tube([(x0 + .5, .68, mid + .12), (x0 + .75, .68, mid + .15)], .05, PAINT, RUST, 7)
    word(p, '7', (x0 + 1.9, .68, mid + .082), (1, 0, 0), (0, 1, 0), .075, teal)
    # the golf bag that came out, with its clubs and balls
    bx, bz = x1 + .18, mid + .2
    turn = rot('Y', 25) @ rot('Z', -90)
    p.lathe([(.1, -.4), (.13, -.36), (.13, .36), (.145, .4), (.12, .4)], 10, FABRIC, (.6, .1, .14), at=(bx, .14, bz), rot=turn)
    p.lathe([(.136, -.15), (.136, .0)], 10, FABRIC, WHITEISH, at=(bx, .14, bz), rot=turn)
    top = Vector((bx, .14, bz)) + turn @ Vector((0, .4, 0))
    d = turn @ Vector((0, 1, 0))
    for i in range(4):
        side = Vector((-d.z, 0, d.x)) * (i - 1.5) * .07
        end = top + d * (.3 + .06 * (i % 2)) + side * 2
        end.y = .06 + (i % 2) * .05
        p.tube([top + side, end], .012, PAINT, CHROME, 4)
        p.box(end.x - .06, end.x + .06, end.y - .03, end.y + .03, end.z - .035, end.z + .035, PAINT, (.35, .36, .4))
    for i in range(9):
        ball(p, (x1 + p.r.uniform(-.2, .9), .028, mid + p.r.uniform(.35, 1.1)), .028, PAINT, WHITEISH, 7)


def generator(p, B):
    x0, x1, _, h, z0, z1 = B[0]
    f = z1 - .14
    for x in (x0 + .2, x1 - .6):
        for z in (z0 + .1, z1 - .26):
            p.box(x, x + .2, 0, .17, z, z + .16, PAINT, RUBBER)
    wx = x0 + 1.55
    prism(p, [(wx - .13, .26), (wx + .13, .26), (wx, .48)], f + .002, f + .012, PAINT, (.96, .8, .06))
    word(p, '!', (wx, .34, f + .012), (1, 0, 0), (0, 1, 0), .02, BLACK)
    word(p, 'POWER 1000', (x0 + .78, 1.04, f + .002), (1, 0, 0), (0, 1, 0), .022, BLACK)
    p.tube([(x0 + .12, .6, (z0 + z1) / 2), (x0 + .03, .72, (z0 + z1) / 2), (x0 + .02, .86, (z0 + z1) / 2)], .008, PAINT, DARK, 4)
    p.tube([(x0 + .02, .86, (z0 + z1) / 2 - .09), (x0 + .02, .86, (z0 + z1) / 2 + .09)], .028, PAINT, RUBBER, 7)
    disc(p, (x0 + .13, .6, (z0 + z1) / 2), .14, .03, PAINT, PLASTIC, 'x', 14)
    puddle(p, x0 + 1.0, z1 + .05, .75, .35, (.06, .045, .03), .01)
    puddle(p, x0 + .6, z1 + .3, .25, .16, (.1, .06, .04), .014)
    for k in range(6):
        a = k * 1.1
        e = Vector((x1 + .5, .05, z1 + .1))
        p.tube([e, e + Vector((math.cos(a) * .1, .05 + .05 * (k % 2), math.sin(a) * .1))], .006, PAINT + GLOW, (.6, .85, 1), 3)


# ----------------------------------------------------------------- garden
def plinth(p, B):
    x0, x1, _, h, z0, z1 = B[0]
    cx, cz = (x0 + x1) / 2, (z0 + z1) / 2
    brass = (.72, .55, .2)
    p.box(cx - .27, cx + .27, .55, .82, cz + .61, cz + .628, PAINT, brass)
    word(p, 'VICTORY', (cx, .73, cz + .628), (1, 0, 0), (0, 1, 0), .016, (.2, .14, .05))
    word(p, '1000', (cx, .61, cz + .628), (1, 0, 0), (0, 1, 0), .016, (.2, .14, .05))
    for k in range(26):  # a carved laurel on the other face
        a = -math.pi / 2 + .35 + k / 25 * (math.tau - .7)
        u, v = math.cos(a) * .2, math.sin(a) * .2
        side = 1 if k % 2 else -1
        q = Vector((cx + u, .68 + v, cz - .622))
        t = Vector((-math.sin(a), math.cos(a), 0))
        n = Vector((math.cos(a), math.sin(a), 0)) * side
        quad(p, q, q + t * .04 + n * .035, q + t * .09, q + t * .05 - n * .005, MARBLE, shade(CREAM, .9))
    for _ in range(330):  # ivy creeping up one corner
        t = p.r.random() ** 1.6
        spread = .42 * (1 - t) + .06
        y = .03 + t * (h - .12)
        if p.r.random() < .5:
            p.leaf((x0 + .08, y, cz + .6 - p.r.random() * spread), (-1, 0, 0), p.r.uniform(.035, .06), shade(GREENS[p.r.randrange(4)], p.r.uniform(.7, 1.1)))
        else:
            p.leaf((x0 + .1 + p.r.random() * spread, y, cz + .625), (0, 0, 1), p.r.uniform(.035, .06), shade(GREENS[p.r.randrange(4)], p.r.uniform(.7, 1.1)))
    # the head that came off, lying in the grass
    c = Vector((x0 - .28, .17, z0 + .35))
    ball(p, c, .19, MARBLE, CREAM, 12)
    cone(p, c + Vector((0, 0, .17)), .035, .08, MARBLE, shade(CREAM, .95), 6, rot('X', 90))
    for s in (-1, 1):
        ball(p, c + Vector((s * .065, .055, .165)), .028, MARBLE, shade(CREAM, .7), 6)
    p.tube([c + Vector((-.06, -.075, .165)), c + Vector((.06, -.075, .165))], .012, MARBLE, shade(CREAM, .7), 4)
    for k in range(34):
        a, e = p.r.uniform(0, math.tau), p.r.uniform(.25, 1.35)
        d = Vector((math.cos(a) * math.cos(e), math.sin(e), math.sin(a) * math.cos(e)))
        if d.z > .65 and d.y < .7:
            continue
        ball(p, c + d * .185, .042, MARBLE, shade(CREAM, .92), 5)


def trailer(p, B):
    x0, x1, _, h, z0, z1 = B[0]
    body, trim = hexc(0x8a4038), (.92, .88, .78)
    a, b, mid = x0 + .45, x1 - .55, (z0 + z1) / 2
    wheel(p, (x0 + .34, .13, mid), .13, .08, 'z', (.4, .4, .42))
    p.tube([(x0 + .34, .13, mid), (x0 + .34, .5, mid)], .025, PAINT, CHROME, 6)
    disc(p, (x0 + .1, .56, mid), .05, .08, PAINT, CHROME)
    for z in (z0 + .42, z1 - .5):
        p.box(b - .02, b + .03, .62, .76, z, z + .08, PAINT, TAIL)
    for x in (a + .5, a + 2.1):
        p.box(x, x + .4, h - .03, h + .06, mid - .2, mid + .2, PAINT, (.6, .62, .65), .03)
    for z, s in ((z0 + .183, -1), (z1 - .183, 1)):
        word(p, 'SHOW PONY', ((a + b) / 2, 1.24, z), (s, 0, 0), (0, 1, 0), .045, trim)
        for x in (a + .25, b - .25):
            disc(p, (x, .6, z + s * .01), .035, .02, PAINT + GLOW, AMBER, 'z', 8)
    for i, (x, z, y, yaw) in enumerate(((x1 - .35, z0 + .25, 0, 20), (x1 - .3, z1 - .2, 0, -12))):
        turn = rot('Y', yaw)
        p.box(x - .3, x + .3, y, y + .34, z - .2, z + .2, FABRIC, (.86, .68, .26), .08, rot=turn)
        for dx in (-.14, .14):
            q = Vector((x, y + .17, z)) + turn @ Vector((dx, 0, 0))
            hoop_pts = [q + turn @ Vector((0, math.sin(t) * .18, math.cos(t) * .21)) for t in (k / 12 * math.tau for k in range(13))]
            p.tube(hoop_pts, .008, FABRIC, (.45, .3, .12), 4)
    for dy, r in ((0, .16), (-.03, .13)):
        hoop(p, (a + 2.35, 1.18 + dy, z1 - .14), r, .018, FABRIC, (.8, .68, .45), 'z', 16, 4)
    # a saddle slung over the rail
    p.tube([(a + .9, 1.83, z1 - .42), (a + .9, 1.9, z1 - .24), (a + .9, 1.62, z1 - .16)], .06, FABRIC, (.35, .18, .08), 7)
    p.tube([(a + .9, 1.62, z1 - .15), (a + .9, 1.3, z1 - .15)], .008, PAINT, (.3, .2, .1), 4)
    hoop(p, (a + .9, 1.26, z1 - .15), .045, .01, PAINT, CHROME, 'z', 8, 4)


def shed(p, B):
    x0, x1, _, h, z0, z1 = B[0]
    # a broken window frame leaning on the back wall
    lean = rot('X', 12)
    for x, y, sx, sy in ((x0 + 3.45, 1.0, .06, .9), (x0 + 4.15, 1.0, .06, .9), (x0 + 3.8, 1.42, .76, .06), (x0 + 3.8, .58, .76, .06), (x0 + 3.8, 1.0, .04, .84), (x0 + 3.8, 1.0, .7, .04)):
        p.box(x - sx / 2, x + sx / 2, y - sy / 2, y + sy / 2, z0 + .18, z0 + .22, TIMBER, WHITEISH, rot=lean)
    # watering can
    c = Vector((x0 + 2.2, 0, z1 - .35))
    p.lathe([(.13, 0), (.14, .02), (.14, .26), (.11, .28)], 12, PAINT, (.25, .5, .45), at=c)
    p.tube([c + Vector((.12, .08, 0)), c + Vector((.34, .3, 0))], .022, PAINT, (.25, .5, .45), 6)
    disc(p, c + Vector((.355, .315, 0)), .045, .03, PAINT, CHROME, 'x', 8)
    p.tube([c + Vector((-.13, .24, 0)), c + Vector((-.06, .4, 0)), c + Vector((.08, .3, 0))], .016, PAINT, (.25, .5, .45), 5)
    # a wheelbarrow tipped on its side
    wx, wz = x0 + 1.0, z1 - .5
    prism(p, [(wx - .42, .42), (wx + .42, .5), (wx + .26, .12), (wx - .2, .08)], wz - .24, wz + .2, PAINT, (.55, .2, .12))
    wheel(p, (wx + .5, .18, wz), .18, .08, 'z', CHROME)
    for z in (wz - .18, wz + .14):
        p.tube([(wx + .5, .18, wz), (wx - .1, .12, z), (wx - .75, .36, z)], .022, TIMBER, DARKWOOD, 6)
    p.rock((wx - .5, -.02, wz + .25), (.5, .16, .42), (.45, .3, .18), 33, 2, PATH)
    # fork leaning, seed packets and tins
    fx = x0 + 2.9
    p.tube([(fx, .25, z1 - .28), (fx + .1, 1.4, z1 - .55)], .018, TIMBER, WOOD, 6)
    p.tube([(fx - .1, .25, z1 - .28), (fx + .1, .25, z1 - .28)], .014, PAINT, DARK, 5)
    for dx in (-.09, -.03, .03, .09):
        p.tube([(fx + dx, .25, z1 - .28), (fx + dx - .02, .0, z1 - .25)], .01, PAINT, DARK, 4)
    for i in range(6):
        x = x0 + .62 + i * .36
        p.box(x, x + .14, .8, .99, z0 + .09, z0 + .105, PAINT, ((.9, .35, .2), (.95, .8, .2), (.4, .7, .25))[i % 3])
        p.box(x + .02, x + .12, .82, .9, z0 + .105, z0 + .108, PAINT, WHITEISH)
    for i, c in enumerate(((.7, .15, .1), (.15, .3, .6), (.85, .85, .8))):
        p.lathe([(.075, 0), (.08, .02), (.08, .17), (.072, .19), (0, .19)], 10, PAINT, c, at=(x0 + 3.2 + i * .18, 0, z0 + .4 + (i % 2) * .12))
    litter(p, x0 + .3, x1 - .4, z0 + .3, z1 - .2, 60, .06, [(.62, .72, .66), DARKWOOD, (.8, .9, .92)])


def logs(p, B):
    for n, (x0, x1, _, h, z0, z1) in enumerate(B):
        split = x0 + (x1 - x0) * .52
        # an axe left leaning on the stack
        a, b = Vector((split - .15, 0, z1 + .2)), Vector((split - .3, .82, z1 - .06))
        p.tube([a, a.lerp(b, .5) + Vector((.02, 0, .02)), b], .022, TIMBER, (.86, .62, .34), 7)
        prism(p, [(b.x - .15, b.y - .1), (b.x + .05, b.y - .06), (b.x + .05, b.y + .06), (b.x - .13, b.y + .11)], b.z - .025, b.z + .025, PAINT, (.45, .47, .52))
        litter(p, x0, split, z1 + .02, z1 + .55, 70, .05, [(.92, .72, .45), (.8, .6, .35), (.5, .36, .26)])
        for i in range(9):
            mushroom(p, x0 + p.r.uniform(.1, 2.3) if i < 5 else split + p.r.uniform(.2, x1 - split - .2), 0, z1 + p.r.uniform(.03, .22), p.r.uniform(.6, 1.2))
        w = x1 - split
        for u, v, yy, rr in ((.3, .5, .74, .28), (.62, .52, .79, .3), (.52, .5, 1.28, .24), (.8, .46, .66, .2)):
            for _ in range(46):
                p.leaf((split + w * u + p.r.uniform(-rr, rr), yy + p.r.uniform(-.06, .0), z0 + (z1 - z0) * v + p.r.uniform(-rr, rr)), (0, 1, 0),
                       .035, shade(GREENS[p.r.randrange(4)], p.r.uniform(.55, .85)), LEAF, 1.2)


def tractor(p, B):
    t, tr = B
    x0, x1, z0, z1 = t[0], t[1], t[4], t[5]
    mid = (z0 + z1) / 2
    for s in (-1, 1):
        treads(p, (x1 - .6, .55, mid + s * .68), .55, .34, 18)
        treads(p, (x0 + .42, .32, mid + s * .56), .32, .2, 12)
        for k in range(5):
            x = x0 + .28 + k * .11
            p.box(x, x + .05, .62, .88, mid + s * .425 - .006, mid + s * .425 + .006, PAINT, DARK)
        p.box(x1 - .12, x1 - .06, .93, 1.07, mid + s * .62 - .09, mid + s * .62 + .09, PAINT, TAIL)
    disc(p, (x0 + .8, 1.44, mid - .3), .075, .05, PAINT, DARK)
    p.tube([(x0 + .8, 1.42, mid - .3), (x0 + .8, 1.55, mid - .3), (x0 + .9, 1.6, mid - .3)], .045, PAINT, RUST, 8)
    word(p, '1000', (x0 + .56, 1.03, mid + .15), (0, 0, -1), (-1, 0, 0), .025, (.95, .75, .15))
    a, b = tr[0] + .14, tr[1]
    for z, s in ((z0 + .08, -1), (z1 - .08, 1)):
        for x in (a + .3, (a + b) / 2, b - .3):
            p.box(x - .035, x + .035, .5, tr[3] - .02, z + s * .0 - .012, z + s * .0 + .012, PAINT, DARK)
    p.tube([(a + .2, .7, z1 - .3), (b + .05, 1.0, z0 + .5)], .018, TIMBER, WOOD, 6)
    p.tube([(b + .05, 1.0, z0 + .32), (b + .05, 1.0, z0 + .7)], .018, PAINT, DARK, 5)
    for i in range(7):
        z = z0 + .34 + i * .058
        p.tube([(b + .05, 1.0, z), (b + .11, .92, z)], .007, PAINT, DARK, 3)
    litter(p, x0, b + .2, z1 + .02, z1 + .5, 90, .045, [(.45, .65, .2), (.6, .75, .3), (.75, .65, .3)])


def piers(p, B):
    for n, (x0, x1, _, h, z0, z1) in enumerate(B):
        cz = (z0 + z1) / 2
        for k in range(1, 6):
            y = .28 + k * (h - .62) / 6
            for x in (x0 + .133, x1 - .147):
                p.box(x, x + .014, y - .008, y + .008, z0 + .34, z1 - .34, PAINT, (.45, .42, .36))
            for j in range(5):
                zz = z0 + .6 + j * (z1 - z0 - 1.2) / 4 + (.3 if k % 2 else 0)
                if zz < z1 - .4:
                    for x in (x0 + .133, x1 - .147):
                        p.box(x, x + .014, y, y + (h - .62) / 6, zz - .008, zz + .008, PAINT, (.45, .42, .36))
        # beams that used to carry the roof
        for i, (z, snapped) in enumerate(((z0 + .4, False), (z0 + 1.65, True), (cz + .5, False), (z1 - .45, True))):
            a, b = x0 - .18, x1 + .18
            if snapped:
                b = x0 + .9 + i * .18
                for k in range(3):
                    cone(p, (b, h + .03 + k * .03, z - .05 + k * .05), .03, .16, TIMBER, DARKWOOD, 4, rot('Z', -90))
            p.box(a, b, h, h + .12, z - .08, z + .08, TIMBER, DARKWOOD, .03)
        # wisteria hanging from the beams
        purples = [(.55, .32, .82), (.68, .46, .9), (.45, .24, .7), (.8, .66, .95)]
        for i in range(46):
            side = -1 if i % 2 else 1
            x = (x0 - .07 if side < 0 else x1 + .07) + p.r.uniform(-.05, .05)
            z = p.r.uniform(z0 + .15, z1 - .15)
            L = p.r.uniform(.25, .75)
            y = h + .04
            p.tube([(x, y, z), (x + side * .02, y - L, z)], .006, LEAF, GREENS[2], 3)
            for k in range(int(L / .045)):
                t = k * .045 / L
                q = Vector((x + side * .02 * t + p.r.uniform(-.03, .03) * (1 - t * .6), y - L * t - .03, z + p.r.uniform(-.045, .045) * (1 - t * .6)))
                p.leaf(q, (side, 0, 0), .048 * (1 - t * .5), purples[p.r.randrange(4)], PAINT, 1.1)
            for k in range(5):
                p.leaf((x, y + p.r.uniform(-.06, .08), z + p.r.uniform(-.2, .2)), (side, .4, 0), .085, shade(GREENS[p.r.randrange(4)], p.r.uniform(.9, 1.2)))
        lantern(p, (x0 + x1) / 2, 1.75, z1 - .14)


def icecream(p, B):
    x0, x1, _, h, z0, z1 = B[0]
    cream, mint = (.97, .94, .86), (.55, .82, .74)
    mid = (x0 + x1) / 2
    cz = z0 + 1.4
    for dx, y, r, c in ((-.13, 2.6, .2, (.62, .88, .76)), (.12, 2.66, .19, (.42, .25, .16)), (0, 2.9, .18, (1, .93, .7))):
        ball(p, (mid + dx, y, cz), r, PAINT, c, 12)
    p.tube([(mid + .05, 2.95, cz), (mid + .25, 3.3, cz + .05)], .035, TIMBER, (.42, .22, .1), 6)
    ball(p, (mid - .03, 3.1, cz), .05, PAINT, (.85, .08, .12), 8)
    for i in range(12):
        a = i * 2.4
        q = Vector((mid + math.cos(a) * .16, 2.94 + math.sin(i) * .08, cz + math.sin(a) * .16))
        p.tube([q, q + Vector((math.sin(a) * .045, .012, math.cos(a) * .045))], .008, PAINT, ((.9, .2, .3), (.2, .6, .9), (.95, .8, .1))[i % 3], 3)
    word(p, 'ICE CREAM', (x1 - .078, 1.62, z0 + 1.35), (0, 0, -1), (0, 1, 0), .05, (.9, .32, .42))
    word(p, 'ICE CREAM', (mid, 1.6, z0 + .016), (-1, 0, 0), (0, 1, 0), .045, (.9, .32, .42))
    for k, c in enumerate(((.95, .5, .55), (.98, .9, .6), (.6, .85, .7))):
        zz = z0 + .75 + k * .55
        p.lathe([(.008, 0), (.055, .12)], 8, TIMBER, (1, .72, .4), at=(x0 - .0, 1.26, zz))
        ball(p, (x0 - .0, 1.42, zz), .062, PAINT, c, 8)
    p.lathe([(.05, 0), (.06, .06), (.17, .2), (.16, .22)], 12, PAINT, CHROME, at=(mid, 2.1, z1 - 1.5))
    for x, s in ((x0 + .09, -1), (x1 - .09, 1)):
        p.tube([(x, 1.35, z1 - .55), (x + s * .14, 1.5, z1 - .45)], .018, PAINT, DARK, 5)
        p.box(x + s * .1, x + s * .18, 1.4, 1.64, z1 - .5, z1 - .4, PAINT, DARK, .025)
    for x in (x0 + .25, x1 - .4):
        p.box(x, x + .15, .62, .86, z0 - .014, z0, PAINT, TAIL)
    puddle(p, x0 - .25, z0 + 2.2, .3, .5, (.96, .72, .76), .01)
    puddle(p, x0 - .4, z0 + 3.0, .16, .2, (.96, .93, .82), .014)


def flatbed(p, B):
    x0, x1, _, h, z0, z1 = B[0]
    cab = z0 + 1.55
    strap = (.95, .55, .05)
    z = z1 - .72
    p.tube([(x0 + .04, .93, z), (x0 + .46, 1.72, z), (x0 + .7, 2.32, z), (x1 - .75, 2.32, z), (x1 - .46, 1.72, z), (x1 - .04, .93, z)], .022, FABRIC, strap, 4)
    z = cab + .72
    p.tube([(x0 + .06, .93, z), (x0 + .1, 1.92, z), (x0 + 1.14, 1.92, z), (x1 - 1.02, 1.77, z), (x1 - .1, 1.77, z), (x1 - .06, .93, z)], .022, FABRIC, strap, 4)
    for x in (x0 + .05, x1 - .05):
        for zz in (cab + .72, z1 - .72):
            p.box(x - .035, x + .035, .9, 1.04, zz - .045, zz + .045, PAINT, CHROME)
    word(p, 'FRAGILE', (x1 - .115, 1.35, cab + .65), (0, 0, -1), (0, 1, 0), .028, (.7, .08, .05))
    word(p, 'GLASS', (x0 + .115, 1.4, cab + .75), (0, 0, 1), (0, 1, 0), .032, BLACK)
    for x, s in ((x0 + .04, -1), (x1 - .04, 1)):
        p.tube([(x + s * .0, 1.45, z0 + .35), (x + s * .12, 1.6, z0 + .22)], .02, PAINT, DARK, 5)
        p.box(x + s * .08, x + s * .16, 1.5, 1.85, z0 + .17, z0 + .27, PAINT, DARK, .025)
    for x in (x0 + .2, x1 - .36):
        p.box(x, x + .16, .72, .8, z1 - .02, z1 + .012, PAINT, TAIL)
    p.box((x0 + x1) / 2 - .24, (x0 + x1) / 2 + .24, .62, .76, z1 - .02, z1 + .012, PAINT, WHITEISH)
    word(p, 'S-1000', ((x0 + x1) / 2, .69, z1 + .012), (1, 0, 0), (0, 1, 0), .018, BLACK)
    for i in range(26):
        x, zz = x1 + p.r.uniform(.05, .9), z1 - 1.6 + p.r.uniform(-.8, 1.2)
        ball(p, (x, .055, zz), .055, PAINT, ORANGE if i % 5 else (.45, .62, .12), 7)


# ------------------------------------------------------------------ beach
def speedboat(p, B):
    x0, x1, y0, y1, z0, z1 = B[0]
    mid = (z0 + z1) / 2
    rail = [(x0 + 4.0, y0 + 1.5, mid + 1.0), (x0 + 5.0, y0 + 1.56, mid + .78), (x0 + 6.0, y0 + 1.63, mid + .38), (x1 - .12, y0 + 1.7, mid)]
    full = rail + [(x, y, 2 * mid - z) for x, y, z in reversed(rail[:-1])]
    p.tube(full, .022, PAINT, CHROME, 6)
    for x, y, z in full:
        p.tube([(x, y, z), (x, y - .27, z)], .016, PAINT, CHROME, 5)
    for x, z in ((x0 + .7, 1.0), (x0 + 4.4, .9)):
        for s in (-1, 1):
            p.tube([(x - .09, y0 + 1.27, mid + s * z), (x + .09, y0 + 1.27, mid + s * z)], .022, PAINT, CHROME, 5)
    rope_coil(p, x0 + 4.7, y0 + 1.24, mid, .22, 3)
    ring = (x0 + .42, y0 + 1.55, mid + .72)
    hoop(p, ring, .22, .055, PAINT, ORANGE, 'x', 20, 7)
    for k in range(4):
        q = k * math.pi / 2 + .8
        ball(p, (ring[0], ring[1] + math.sin(q) * .22, ring[2] + math.cos(q) * .22), .062, PAINT, WHITEISH, 7)
    for s in (-1, 1):
        word(p, 'SL-1000', (x0 + 2.45, y0 + .82, mid + s * 1.175), (s, 0, 0), (0, 1, 0), .042, (.1, .14, .3))
    # anchor dug into the sand, on its chain
    a = Vector((x1 - .35, y0 + .02, mid + .95))
    p.tube([a, a + Vector((0, .34, 0))], .028, PAINT, DARK, 6)
    hoop(p, a + Vector((0, .39, 0)), .055, .016, PAINT, DARK, 'z', 10, 4)
    p.tube([a + Vector((-.2, .14, 0)), a + Vector((-.12, .02, 0)), a, a + Vector((.12, .02, 0)), a + Vector((.2, .14, 0))], .03, PAINT, DARK, 6)
    for i in range(7):
        q = a + Vector((0, .39, 0)).lerp(Vector((-.6, .9, -.45)), i / 6)
        hoop(p, q, .045, .012, PAINT, RUST, 'z' if i % 2 else 'y', 8, 3)


def rowing(p, B):
    for n, (x0, x1, y0, y1, z0, z1) in enumerate(B):
        mid, L, h = (z0 + z1) / 2, x1 - x0, y1 - y0
        stern = .7 if n == 0 else -.7
        for t in [i / 18 for i in range(2, 17)]:
            u = t if stern > 0 else 1 - t
            w = (z1 - z0) / 2 * min(1, max(.04, math.sin(math.pi * (u * .78 + .2)) ** .7))
            top = h * (.78 + .22 * math.sin(math.pi * (u * .8 + .1)))
            for a in (.31 * math.pi, .69 * math.pi):
                ball(p, (x0 + L * t, y0 + top * math.sin(a) ** .8 + .004, mid + w * math.cos(a)), .016, PAINT, (.72, .55, .22), 5)
        # painted oar blade and a lobster pot beside each boat
        for k, c in enumerate(((.85, .15, .12), WHITEISH, (.85, .15, .12))):
            p.box(x1 - .52 + k * .14, x1 - .39 + k * .14, y0 + .04, y0 + .048, z1 + .265, z1 + .435, PAINT, c)
        cx, cz = (x0 + .35 if n == 0 else x1 - .2), z1 + .5
        for k in range(5):
            x = cx - .24 + k * .12
            p.tube([(x, y0 + .02 + math.sin(a) * .26, cz + math.cos(a) * .2) for a in (i / 8 * math.pi for i in range(9))], .012, TIMBER, DARKWOOD, 4)
        for a in (.02, .28, .5, .72, .98):
            q = a * math.pi
            p.tube([(cx - .24, y0 + .02 + math.sin(q) * .26, cz + math.cos(q) * .2), (cx + .24, y0 + .02 + math.sin(q) * .26, cz + math.cos(q) * .2)], .012, TIMBER, DARKWOOD, 4)
        rope_coil(p, cx + .55, y0, cz - .05, .15)


def boathouse(p, B):
    x0, x1, y0, y1, z0, z1 = B[0]
    deck, eave = y0 + .7, y0 + 2.12
    mid = (z0 + z1) / 2
    half = (z1 - z0) / 2
    for s in (-1, 1):  # courses of shingles down each slope
        for k in range(1, 7):
            t = k / 7
            y = y1 - .02 - (y1 - eave) * t + .05
            z = mid + s * half * t
            x = x0 - .08
            while x < x1 + .02:
                w = min(p.r.uniform(.24, .4), x1 + .08 - x)
                p.box(x, x + w - .015, y - .014, y + .014, z - .07, z + .07, TILE, shade((.98, .9, .85), p.r.uniform(.72, 1.0)), rot=rot('X', s * math.degrees(math.atan2(y1 - eave, half))))
                x += w
    # a net drying on the end wall, buoys and a lantern
    for i in range(9):
        z = z0 + .45 + i * .24
        p.tube([(x0 + .11, eave - .05, z), (x0 + .09, deck + .35 + .12 * math.sin(i * .9), z + .1)], .006, FABRIC, (.45, .55, .45), 3)
    for k in range(6):
        y = deck + .4 + k * .2
        p.tube([(x0 + .1, y + .05 * math.sin(i * 1.3 + k), z0 + .45 + i * .27) for i in range(9)], .006, FABRIC, (.45, .55, .45), 3)
    for i, c in enumerate(((.9, .2, .12), (.95, .9, .85), (.95, .7, .1))):
        z = z0 + .65 + i * .7
        p.tube([(x1 - .12, eave, z), (x1 - .1, eave - .4 - i * .08, z)], .006, FABRIC, (.8, .68, .45), 3)
        ball(p, (x1 - .09, eave - .52 - i * .08, z), .13, PAINT, c, 10)
    lantern(p, x0 + 1.5, deck + 1.15, z0 + .06)
    p.box(x0 + .55, x0 + 1.35, eave - .08, eave + .1, z0 + .08, z0 + .12, TIMBER, WHITEISH)
    word(p, 'BOATS', (x0 + .95, eave + .01, z0 + .08), (-1, 0, 0), (0, 1, 0), .022, (.1, .2, .35))
    # ladder up from the sand, and a fish weathervane
    for x in (x1 - .75, x1 - .3):
        p.tube([(x, y0, z0 - .3), (x, deck + .18, z0 + .02)], .028, TIMBER, DARKWOOD, 6)
    for k in range(1, 4):
        t = k / 4
        p.tube([(x1 - .75, y0 + (deck + .18 - y0) * t, z0 - .3 + .32 * t), (x1 - .3, y0 + (deck + .18 - y0) * t, z0 - .3 + .32 * t)], .02, TIMBER, WOOD, 5)
    c = Vector(((x0 + x1) / 2, y1 + .3, mid))
    p.tube([c - Vector((0, .3, 0)), c], .014, PAINT, DARK, 5)
    prism(p, [(c.x - .26, c.y - .09), (c.x - .15, c.y), (c.x - .26, c.y + .09), (c.x - .13, c.y + .02), (c.x + .08, c.y + .1), (c.x + .24, c.y), (c.x + .08, c.y - .1), (c.x - .13, c.y - .02)], mid - .01, mid + .01, PAINT, (.85, .65, .25))


def driftwood(p, B):
    for n, (x0, x1, y0, y1, z0, z1) in enumerate(B):
        mid, r, L = (z0 + z1) / 2, (z1 - z0) / 2, x1 - x0
        col = (.82, .76, .66)
        for i in range(8):
            x = x0 + p.r.uniform(.2, L - .2)
            y = y0 + r * 1.7
            ball(p, (x, y - .02, mid + p.r.uniform(-.08, .08)), p.r.uniform(.03, .055), TIMBER, shade(col, .55), 6)
        for s, z in ((1, z1 + .15), (-1, z0 - .2)):
            a = Vector((x0 + L * (.3 if s > 0 else .65), y0 + .05, z))
            p.tube([a, a + Vector((.4, .03, s * .1)), a + Vector((.85, .0, s * .04))], lambda t: .055 - .03 * t, TIMBER, shade(col, .88), 6)
        for k in range(9):  # weed left by the tide
            x, z = x0 + p.r.uniform(0, L), mid + p.r.choice((-1, 1)) * p.r.uniform(.14, .4)
            pts = [(x + i * .07, y0 + .015 + .012 * (i % 2), z + math.sin(i * 1.4 + k) * .06) for i in range(6)]
            p.tube(pts, lambda t: .018 * (1 - t) + .004, LEAF, shade((.5, .62, .25), p.r.uniform(.6, 1.0)), 4)
        for k in range(26):
            x = x0 + .25 + (k % 9) * .045 + p.r.uniform(-.02, .02)
            a = p.r.uniform(.5, 2.6)
            q = (x, y0 + r * .8 + math.sin(a) * r * .95, mid + math.cos(a) * r * .95)
            cone(p, q, .018, .022, PAINT, (.92, .9, .84), 6, rot('X', 90 - math.degrees(a)))
        for k in range(9):  # shells
            x, z, a = x0 + p.r.uniform(0, L), mid + p.r.choice((-1, 1)) * p.r.uniform(.2, .55), p.r.uniform(0, math.tau)
            for i in range(5):
                q0, q1 = a + i * .38, a + (i + .85) * .38
                p.add([(x, y0 + .02, z), (x + math.cos(q0) * .07, y0 + .012, z + math.sin(q0) * .07), (x + math.cos(q1) * .07, y0 + .012, z + math.sin(q1) * .07)],
                      [(0, 1, 2)], PAINT, (.98, .82, .74) if i % 2 else (.95, .92, .86), up=True)


def smugglers(p, B):
    for n, (x0, x1, y0, y1, z0, z1) in enumerate(B):
        step = y0 + .72
        cx = (x0 + x1) / 2 - .1
        f = z1 + .004
        ink = (.1, .07, .05)
        disc(p, (cx, y0 + .42, f), .12, .008, PAINT, ink, 'z', 14)
        p.box(cx - .065, cx + .065, y0 + .26, y0 + .35, f - .004, f + .004, PAINT, ink)
        for s in (-1, 1):
            disc(p, (cx + s * .045, y0 + .43, f + .006), .03, .006, PAINT, (.92, .88, .76), 'z', 8)
            p.tube([(cx - .2, y0 + .12 + (.16 if s > 0 else 0), f + .006), (cx + .2, y0 + .12 + (0 if s > 0 else .16), f + .006)], .02, PAINT, ink, 4)
        for i, c in enumerate(((.06, .22, .09), (.3, .13, .04), (.06, .22, .09))):
            bottle(p, x1 - .45 + i * .11, step - .04, z1 - .1 - (i % 2) * .08, c, .3)
        lx = x0 + .3
        p.lathe([(.075, 0), (.08, .03), (.02, .04)], 8, PAINT, DARK, at=(lx, step - .04, z1 - .2))
        p.lathe([(.05, .03), (.07, .1), (.045, .17)], 8, PAINT + GLOW, (1, .7, .3), at=(lx, step - .04, z1 - .2))
        p.lathe([(.075, .17), (.02, .22), (0, .23)], 8, PAINT, DARK, at=(lx, step - .04, z1 - .2))
        hoop(p, (lx, step + .22, z1 - .2), .045, .008, PAINT, DARK, 'z', 10, 3)
        for i in range(36):
            x, z = cx + p.r.uniform(-.55, .55), z1 + p.r.uniform(.03, .45)
            disc(p, (x, y0 + .008 + (i % 4) * .004, z), .028, .008, PAINT, (.96, .76, .24), 'y', 7)


# ------------------------------------------------------------------ house
def potted(p, B):
    for n, (x0, x1, y0, h, z0, z1) in enumerate(B):
        cx, cz = (x0 + x1) / 2, (z0 + z1) / 2
        disc(p, (cx, .885, cz), .37, .02, PATH, (.28, .18, .1), 'y', 14)
        p.lathe([(.36, .14), (.42, .18), (.4, .19)], 14, CONC, TERRACOTTA, at=(cx, 0, cz))
        for i in range(20):
            a = i / 20 * math.tau
            r0, r1, w = .345, .375, .045
            u, v = Vector((math.cos(a), 0, math.sin(a))), Vector((-math.sin(a), 0, math.cos(a))) * w
            lo, hi = Vector((cx, .5, cz)) + u * r0, Vector((cx, .6, cz)) + u * r1
            quad(p, lo - v, lo + v, hi + v, hi - v, PAINT, (.1, .35, .55) if i % 2 else (.92, .88, .75))
        for k in range(9):  # younger fronds standing up in the middle
            a = k * 2.39996 + .7
            d = Vector((math.cos(a), 0, math.sin(a)))
            L = p.r.uniform(.45, .75)
            pts = [Vector((cx, .9, cz)) + d * (L * t * .45) + Vector((0, .62 * t - .18 * t * t, 0)) for t in (i / 5 for i in range(6))]
            c = shade((.55, .85, .35), p.r.uniform(.9, 1.2))
            p.tube(pts, .01, LEAF, c, 3)
            side = Vector((-d.z, 0, d.x))
            for i in range(1, 9):
                t = i / 9
                j = min(4, int(t * 5))
                q = pts[j].lerp(pts[j + 1], t * 5 - j)
                for s in (-1, 1):
                    p.add([q - d * .02, q + side * s * .13 * (1 - t * .5) + Vector((0, .04, 0)), q + d * .02], [(0, 1, 2)], LEAF, shade(c, p.r.uniform(.85, 1.15)))
        litter(p, x0 - .2, x1 + .2, z0 - .2, z1 + .2, 22, .06, [(.6, .7, .3), (.75, .62, .3)], .006)


def dining(p, B):
    x0, x1, _, h, z0, z1 = B[0]
    cx, cz = (x0 + x1) / 2, (z0 + z1) / 2
    # the roast on its platter, and a tiered cake
    r = Vector((cx - .38, h + .006, cz))
    p.lathe([(.19, 0), (.23, .02), (.19, .018)], 16, PAINT, CHROME, at=r)
    for dx, dy, s in ((-.04, .08, .105), (.055, .075, .085)):
        ball(p, r + Vector((dx, dy, 0)), s, PAINT, (.62, .3, .08), 12)
    for s in (-1, 1):
        p.tube([r + Vector((.06, .1, s * .07)), r + Vector((.17, .14, s * .11))], .022, PAINT, (.55, .25, .07), 6)
        ball(p, r + Vector((.185, .148, s * .115)), .022, PAINT, WHITEISH, 6)
    for i in range(10):
        a = i / 10 * math.tau
        ball(p, r + Vector((math.cos(a) * .18, .035, math.sin(a) * .14)), .022, PAINT, (.35, .55, .15), 5)
    k = Vector((cx + .4, h + .006, cz))
    p.lathe([(.1, 0), (.03, .015), (.025, .07), (.17, .085), (.16, .095)], 16, PAINT, CHROME, at=k)
    y = .095
    for rr, hh in ((.13, .09), (.085, .08)):
        p.lathe([(rr, y), (rr, y + hh), (rr * .9, y + hh + .012), (0, y + hh + .012)], 18, PAINT, (.98, .9, .86), at=k)
        for i in range(int(rr * 90)):
            a = i / int(rr * 90) * math.tau
            ball(p, k + Vector((math.cos(a) * rr * .93, y + hh + .012, math.sin(a) * rr * .93)), .012, PAINT, (.92, .3, .42), 5)
        y += hh + .012
    ball(p, k + Vector((0, y + .02, 0)), .022, PAINT, (.8, .06, .08), 7)
    # food, napkins and cutlery at every place
    for i in range(5):
        x = x0 + .3 + i * (x1 - x0 - .6) / 4
        for z, s in ((z0 + .24, 1), (z1 - .24, -1)):
            for j, c in enumerate(((.55, .26, .09), (.3, .55, .16), (.92, .75, .25))):
                ball(p, (x - .03 + j * .033, h + .026, z + (j % 2) * .035 - .01), .022, PAINT, c, 5)
            flat(p, [(x - .235, z - .06), (x - .15, z - .06), (x - .235, z + .07)], h + .009, FABRIC, (.6, .12, .2))
            p.box(x + .14, x + .152, h + .007, h + .012, z - .08, z + .08, PAINT, CHROME)


def armour(p, B):
    steel, dim = (.68, .71, .76), (.42, .45, .5)
    for x0, x1, y0, y1, z0, z1 in B:
        cx, cz = (x0 + x1) / 2, (z0 + z1) / 2
        base = y0 + .18
        px = x1 - .03 if cx < 0 else x0 + .03
        other = -1 if px > cx else 1
        # tabard, tassets and knees
        a, b = base + .9, base + .52
        quad(p, (cx - .085, a, cz + .165), (cx + .085, a, cz + .165), (cx + .07, b, cz + .15), (cx - .07, b, cz + .15), FABRIC, (.62, .08, .12))
        prism(p, [(cx - .035, base + .66), (cx, base + .58), (cx + .035, base + .66), (cx, base + .76)], cz + .166, cz + .172, PAINT, GOLD)
        for s in (-1, 1):
            ball(p, (cx + s * .095, base + .48, cz + .055), .042, PAINT, dim, 8)
            hoop(p, (cx + s * .185, base + .86, cz + .13), .052, .013, PAINT, GOLD, 'y', 10, 4)
        for i in range(7):
            a = (i - 3) * .28
            ball(p, (cx + math.sin(a) * .17, base + 1.36, cz + math.cos(a) * .14), .012, PAINT, GOLD, 5)
        # shield with a crest, on the arm away from the halberd
        sx, sz = cx + other * .24, cz + .16
        pts = [(sx - .16, base + 1.1), (sx + .16, base + 1.1), (sx + .16, base + .85), (sx, base + .6), (sx - .16, base + .85)]
        prism(p, pts, sz, sz + .028, PAINT, (.12, .16, .4))
        p.tube([(u, v, sz + .03) for u, v in pts + pts[:1]], .012, PAINT, GOLD, 5)
        prism(p, [(sx - .08, base + .93), (sx, base + .99), (sx + .08, base + .93), (sx + .045, base + .8), (sx - .045, base + .8)], sz + .028, sz + .036, PAINT, (.95, .75, .2))


def fourposter(p, B):
    x0, x1, y0, y1, z0, z1 = B[0]
    red, gold, wood = (.62, .08, .14), (.95, .72, .25), DARKWOOD
    top = y0 + 2.3
    # a canopy cloth that sags, fringed round the edge
    nx, nz = 9, 11
    vs, fs = [], []
    for j in range(nz):
        for i in range(nx):
            u, v = i / (nx - 1), j / (nz - 1)
            sag = math.sin(math.pi * u) * math.sin(math.pi * v)
            vs.append((x0 + .09 + u * (x1 - x0 - .18), top + .045 - sag * .12 + math.sin(u * 22) * .008, z0 + .09 + v * (z1 - z0 - .18)))
    for j in range(nz - 1):
        for i in range(nx - 1):
            a = j * nx + i
            fs.append((a, a + 1, a + nx + 1, a + nx))
    p.add(vs, fs, FABRIC, shade(red, .9))
    for i in range(27):
        x = x0 + .14 + i * (x1 - x0 - .28) / 26
        for z in (z0 + .09, z1 - .09):
            cone(p, (x, top - .24, z), .014, .07, FABRIC, gold, 5, rot('X', 180))
    for i in range(30):
        z = z0 + .14 + i * (z1 - z0 - .28) / 29
        for x in (x0 + .09, x1 - .09):
            cone(p, (x, top - .24, z), .014, .07, FABRIC, gold, 5, rot('X', 180))
    # carved footboard, gold trim and a folded throw
    p.box(x0 + .14, x1 - .14, y0 + .2, y1 + .06, z1 - .08, z1 - .02, TIMBER, wood, .025)
    for x in (x0 + .5, (x0 + x1) / 2, x1 - .5):
        p.box(x - .2, x + .2, y0 + .42, y1 - .05, z1 - .022, z1 - .005, TIMBER, shade(wood, 1.3), .012)
        disc(p, (x, (y0 + .37 + y1) / 2, z1 - .002), .055, .012, PAINT, gold, 'z', 10)
    for k in range(3):
        p.box(x0 + .2 + k * .012, x1 - .2 - k * .012, y1 - .012 + k * .03, y1 + .016 + k * .03, z1 - .68 + k * .02, z1 - .3 - k * .02, FABRIC, ((.92, .74, .3), (.85, .66, .25), (.95, .8, .38))[k], .025)
    for x in (x0 + .09, x1 - .09):
        for z in (z0 + .09, z1 - .09):
            hoop(p, (x, y0 + 1.5, z), .068, .018, FABRIC, gold, 'y', 10, 4)


def billiard(p, B):
    x0, x1, y0, y1, z0, z1 = B[0]
    ivory, gold = (.96, .93, .8), (.9, .7, .28)
    for i in range(1, 8):
        if i == 4:
            continue
        x = x0 + i * (x1 - x0) / 8
        for z in (z0 + .06, z1 - .06):
            flat(p, [(x - .03, z), (x, z - .016), (x + .03, z), (x, z + .016)], y1 + .003, PAINT, ivory)
    for i in range(1, 4):
        z = z0 + i * (z1 - z0) / 4
        for x in (x0 + .06, x1 - .06):
            flat(p, [(x - .016, z), (x, z - .03), (x + .016, z), (x, z + .03)], y1 + .003, PAINT, ivory)
    for x in (x0 + .12, (x0 + x1) / 2, x1 - .12):
        for z in (z0 + .12, z1 - .12):
            hoop(p, (x, y1 + .004, z), .074, .012, PAINT, gold, 'y', 14, 4)
    for i in range(3):
        for j in range(i + 1):
            if (i + j) % 2:
                hoop(p, (x0 + 1.45 + i * .055, y1 - .012, (z0 + z1) / 2 + (j - i / 2) * .062), .0305, .006, PAINT, ivory, 'x', 12, 3)
    p.box(x0 + .3, x0 + .36, y1, y1 + .045, z1 - .1, z1 - .04, PAINT, (.1, .4, .75))
    disc(p, (x0 + .33, y1 + .047, z1 - .07), .014, .006, PAINT, (.75, .85, .95), 'y', 8)
    for z, s in ((z0 - .004, -1), (z1 + .004, 1)):
        for x in (x0 + .5, x1 - .5):
            disc(p, (x, y1 - .045, z), .022, .012, PAINT, gold, 'z', 8)


def island(p, B):
    x0, x1, _, h, z0, z1 = B[0]
    steel = CHROME
    # sink and its tap
    a, b, c, d = x0 + .85, x0 + 1.3, z0 + .68, z1 - .08
    flat(p, [(a, c), (b, c), (b, d), (a, d)], h + .004, PAINT, (.25, .27, .3))
    for q0, q1, q2, q3 in ((a - .025, b + .025, c - .025, c), (a - .025, b + .025, d, d + .025), (a - .025, a, c, d), (b, b + .025, c, d)):
        p.box(q0, q1, h, h + .022, q2, q3, PAINT, steel)
    disc(p, ((a + b) / 2, h + .007, (c + d) / 2), .028, .004, PAINT, DARK, 'y', 8)
    tx = (a + b) / 2
    p.tube([(tx, h, c - .06), (tx, h + .28, c - .06), (tx, h + .33, c - .01), (tx, h + .31, c + .08), (tx, h + .25, c + .09)], .018, PAINT, steel, 7)
    # knife block, fruit bowl, bread and a towel on the rail
    kx, kz = x0 + .17, z1 - .22
    prism(p, [(kx - .08, h), (kx + .08, h), (kx + .02, h + .22), (kx - .1, h + .16)], kz - .07, kz + .07, TIMBER, DARKWOOD)
    for i in range(3):
        for j in range(2):
            q = Vector((kx - .07 + i * .04, h + .175 + i * .02, kz - .035 + j * .07))
            p.tube([q, q + Vector((-.045, .085, 0))], .012, PAINT, DARK, 5)
    fx, fz = x1 - .24, z1 - .24
    p.lathe([(.07, 0), (.16, .08), (.17, .09), (.14, .065)], 14, PAINT, (.2, .35, .55), at=(fx, h, fz))
    for i, col in enumerate(((.95, .75, .1), (.85, .1, .08), (.4, .65, .12), (.95, .45, .08), (.85, .1, .08))):
        q = i * 1.256
        ball(p, (fx + math.cos(q) * .075, h + .095 + (i == 4) * .05, fz + math.sin(q) * .075), .048, PAINT, col, 8)
    bx, bz = x0 + .52, z0 + .22
    p.tube([(bx - .2, h + .07, bz), (bx - .1, h + .085, bz), (bx + .12, h + .085, bz), (bx + .22, h + .07, bz)], lambda t: .035 + .04 * math.sin(math.pi * t), PAINT, (.82, .55, .24), 9)
    for i in range(4):
        x = bx - .12 + i * .08
        p.tube([(x, h + .163, bz - .04), (x + .03, h + .163, bz + .04)], .009, PAINT, (.95, .8, .5), 4)
    p.tube([(x0 + .02, h - .22, z0 + .2), (x0 + .02, h - .22, z0 + .75)], .016, PAINT, GOLD, 6)
    quad(p, (x0 - .002, h - .2, z0 + .28), (x0 - .002, h - .2, z0 + .66), (x0 - .006, h - .62, z0 + .68), (x0 - .006, h - .6, z0 + .26), FABRIC, (.95, .92, .85))
    for y in (h - .5, h - .56):
        quad(p, (x0 - .009, y, z0 + .27), (x0 - .009, y, z0 + .67), (x0 - .009, y - .025, z0 + .67), (x0 - .009, y - .025, z0 + .27), FABRIC, (.75, .12, .12))


def piano(p, B):
    x0, x1, _, h, z0, z1 = B[0]
    front, mid = z1 - .26, (x0 + x1) / 2
    gold = (.95, .72, .25)
    out = [(x0, front), (x1, front), (x1, front - .55), (x1 - .28, front - 1.05), (x1 - .68, z0), (x0 + .55, z0), (x0 + .2, z0 + .28), (x0, z0 + .65)]
    p.tube([(x, .945, z) for x, z in out + out[:1]], .014, PAINT, gold, 6)
    p.tube([(x, .635, z) for x, z in out + out[:1]], .009, PAINT, gold, 5)
    for x in (mid - .13, mid + .13):
        p.tube([(x, .62, front - .2), (x, .16, front - .17)], .022, PAINT, (.035, .035, .042), 6)
    p.box(mid - .17, mid + .17, .1, .18, front - .23, front - .1, PAINT, (.035, .035, .042), .025)
    for x in (mid - .09, mid, mid + .09):
        p.tube([(x, .13, front - .11), (x, .11, front + .0)], .018, PAINT, gold, 6)
    word(p, 'STRIKE', (mid, .793, front - .018), (1, 0, 0), (0, 1, 0), .012, gold)
    # candlestick and a glass left by whoever was playing
    cx, cz = x1 - .16, front - .2
    p.lathe([(.07, 0), (.02, .03), (.014, .2), (.035, .22)], 10, PAINT, gold, at=(cx, .955, cz))
    p.lathe([(.013, .22), (.013, .34)], 6, PAINT, (.97, .95, .88), at=(cx, .955, cz))
    p.lathe([(.007, .34), (.013, .365), (0, .4)], 6, PAINT + GLOW, (1, .7, .25), at=(cx, .955, cz))
    glass(p, x1 - .3, .955, front - .09, 1.1)
    for i in range(5):
        x, z, a = p.r.uniform(x0 - .1, x1 + .2), p.r.uniform(front + .25, front + .65), p.r.uniform(-.8, .8)
        u, v = Vector((math.cos(a), 0, math.sin(a))), Vector((-math.sin(a), 0, math.cos(a)))
        c = Vector((x, .008 + i * .003, z))
        pts = [c - u * .11 - v * .15, c + u * .11 - v * .15, c + u * .11 + v * .15, c - u * .11 + v * .15]
        p.add(pts, [(0, 1, 2, 3)], PAINT, (.96, .93, .84), up=True)
        for k in range(5):
            o = c + Vector((0, .002, 0)) + v * (-.1 + k * .05)
            p.add([o - u * .09, o + u * .09, o + u * .09 + v * .008, o - u * .09 + v * .008], [(0, 1, 2, 3)], PAINT, (.15, .13, .12), up=True)


def bookcases(p, B):
    x0, x1, _, h, z0, z1 = B[0]
    brass, third = (.85, .62, .22), (z1 - z0) / 3
    for i in range(3):
        z = z0 + third * (i + .5)
        p.box(x0 - .03, x0 + .0, h - .08, h - .02, z - .16, z + .16, PAINT, brass)
        word(p, ('ART', 'MAPS', 'LAW')[i], (x0 - .03, h - .05, z), (0, 0, 1), (0, 1, 0), .011, BLACK)
    # things on top: a bust, a globe on a stand, a vase
    y = h
    c = Vector(((x0 + x1) / 2, y, z0 + third * .5))
    p.lathe([(.11, 0), (.11, .04), (.05, .07), (.06, .11), (.13, .17), (.05, .24), (.045, .28)], 10, MARBLE, CREAM, at=c)
    ball(p, c + Vector((0, .36, 0)), .095, MARBLE, CREAM, 12)
    cone(p, c + Vector((-.085, .35, 0)), .022, .05, MARBLE, shade(CREAM, .95), 6, rot('Z', 90))
    c = Vector(((x0 + x1) / 2, y, z0 + third * 1.5))
    p.lathe([(.09, 0), (.02, .03), (.018, .09)], 10, PAINT, brass, at=c)
    ball(p, c + Vector((0, .24, 0)), .15, PAINT, (.2, .45, .65), 14)
    hoop(p, c + Vector((0, .24, 0)), .17, .012, PAINT, brass, 'x', 20, 4)
    hoop(p, c + Vector((0, .24, 0)), .153, .006, PAINT, brass, 'y', 20, 3)
    c = Vector(((x0 + x1) / 2, y, z0 + third * 2.5))
    p.lathe([(.07, 0), (.12, .1), (.11, .18), (.045, .28), (.06, .34), (.045, .34)], 14, PAINT, (.1, .25, .55), at=c)
    p.lathe([(.118, .13), (.113, .165)], 14, PAINT, brass, at=c)
    # books that fell out
    for i in range(7):
        x, z, yaw = x0 - p.r.uniform(.08, .5), p.r.uniform(z0 + .2, z1 - .2), p.r.uniform(-70, 70)
        col = BOOKS[p.r.randrange(len(BOOKS))]
        turn = rot('Y', yaw)
        lift = (i % 3) * .012
        p.box(x - .11, x + .11, .004 + lift, .05 + lift, z - .08, z + .08, PAINT, col, rot=turn)
        p.box(x - .1, x + .115, .012 + lift, .042 + lift, z - .074, z + .082, PAINT, (.95, .92, .82), rot=turn)


def wardrobe(p, B):
    wood = (.95, .68, .46)
    x0, x1, y0, y1, z0, z1 = B[0]
    mid = (x0 + x1) / 2
    p.box(x0 + .26, mid - .18, y0 + .55, y1 - .48, z1 - .012, z1 + .008, PAINT, (.66, .8, .86))
    for dx in (0, .09):
        quad(p, (x0 + .36 + dx, y0 + .62, z1 + .01), (x0 + .4 + dx, y0 + .62, z1 + .01), (x0 + .62 + dx, y1 - .56, z1 + .01), (x0 + .58 + dx, y1 - .56, z1 + .01), PAINT, (.92, .97, 1))
    # a red sleeve caught in the door
    p.tube([(mid, y0 + 1.25, z1 - .02), (mid + .03, y0 + 1.05, z1 + .03), (mid + .12, y0 + .72, z1 + .035), (mid + .1, y0 + .55, z1 + .03)], lambda t: .03 + .02 * t, FABRIC, (.7, .08, .1), 7)
    disc(p, (mid + .1, y0 + .56, z1 + .05), .035, .02, PAINT, WHITEISH, 'z', 8)
    p.lathe([(.22, 0), (.22, .16), (.235, .16), (.235, .2), (0, .2)], 18, PAINT, (.85, .45, .55), at=(x0 + .5, y1, (z0 + z1) / 2))
    p.lathe([(.226, .06), (.226, .1)], 18, PAINT, (.15, .1, .12), at=(x0 + .5, y1, (z0 + z1) / 2))
    x0, x1, y0, y1, z0, z1 = B[1]
    p.lathe([(.035, 0), (.04, .05), (.02, .065), (.022, .075)], 8, PAINT, (.05, .08, .2), at=(x1 - .62, y1, z0 + .3))
    q = Vector((x1 - .62, y1 + .06, z0 + .3))
    p.tube([q, q + Vector((.09, .24, .03))], .005, PAINT, WHITEISH, 3)
    quad(p, q + Vector((.04, .1, .013)), q + Vector((.12, .2, .03)), q + Vector((.095, .27, .032)), q + Vector((.05, .17, .02)), PAINT, WHITEISH)
    for i in range(3):
        disc(p, (x0 + .75 + i * .2, y1 + .009, z1 - .14), .045, .008, PAINT, (.7, .08, .1), 'y', 8)
    for i in range(6):
        x, z = p.r.uniform(x0, x1), p.r.uniform(z1 + .08, z1 + .6)
        flat(p, [(x - .1, z - .07), (x + .09, z - .09), (x + .1, z + .07), (x - .09, z + .08)], y0 + .006 + i * .002, PAINT, (.95, .92, .82))


def wine_racks(p, B):
    for x0, x1, y0, y1, z0, z1 in B:
        s = 1 if (x0 + x1) < 0 else -1
        face = x1 if s > 0 else x0
        for k in range(4):
            y = y0 + .12 + k * .49
            for j in range(4):
                z = z0 + .5 + j * (z1 - z0 - .9) / 3 + (.25 if k % 2 else 0)
                if p.r.random() < .65:
                    p.box(face + s * .0 - .006, face + s * .0 + .006, y - .11, y - .005, z - .07, z + .07, PAINT, (.1, .11, .12))
                    word(p, str(p.r.choice((1, 7, 8))) + str(p.r.choice((0, 1, 8))), (face + s * .006, y - .057, z), (0, 0, -s), (0, 1, 0), .012, WHITEISH)
        cobweb(p, (face, y1 - .08, z0 + .08), (0, -.45, 0), (0, 0, .5))
        cobweb(p, (face, y1 - .08, z1 - .08), (0, -.4, 0), (0, 0, -.42))
        zz = z0 + (z1 - z0) * (.3 if s > 0 else .7)
        puddle(p, face + s * .38, zz, .3, .42, (.22, .01, .04), y0 + .008)
        lying_bottle(p, face + s * .34, y0, zz + .2, 40 * s, (.07, .2, .08))
        for i in range(14):
            x, z = face + s * p.r.uniform(.12, .65), zz + p.r.uniform(-.4, .3)
            p.add([(x, y0 + .016, z), (x + p.r.uniform(.02, .07), y0 + .03, z + .01), (x + .01, y0 + .018, z + p.r.uniform(.03, .08))], [(0, 1, 2)], PAINT, (.12, .42, .18), up=True)


def barrels(p, B):
    for n, (x0, x1, y0, y1, z0, z1) in enumerate(B):
        cx, cz, H = (x0 + x1) / 2, (z0 + z1) / 2, y1 - y0
        R = (x1 - x0) / 2
        disc(p, (cx, y0 + H * .5, cz + R * 1.01), R * .42, .012, PAINT, (.22, .13, .07), 'z', 18)
        hoop(p, (cx, y0 + H * .5, cz + R * 1.018), R * .34, .008, PAINT, (.95, .82, .55), 'z', 24, 4)
        word(p, '1877' if n == 0 else '1000', (cx, y0 + H * .5, cz + R * 1.018), (1, 0, 0), (0, 1, 0), .019, (.95, .82, .55))
        d = 1 if cx < 0 else -1
        puddle(p, cx + d * (R + .16), cz, .22, .3, (.3, .02, .06), y0 + .008)
        for s in (-1, 1):
            prism(p, [(cz + s * R * .72, y0), (cz + s * (R + .12), y0), (cz + s * R * .82, y0 + .14)], cx - .12, cx + .12, TIMBER, DARKWOOD, 'x')


# ---------------------------------------------------------------- wreckage
def roof_slab(p, B):
    x0, x1, _, h, z0, z1 = B[0]
    brass = (.88, .66, .24)
    # the weathervane, bent, and a length of gutter
    a = Vector((x0 + .55, .06, z1 + .35))
    tip = a + Vector((1.15, .05, .12))
    p.tube([a, a.lerp(tip, .6), tip], .022, PAINT, DARK, 6)
    for d in (Vector((0, .02, .24)), Vector((0, .02, -.24))):
        c = a.lerp(tip, .55)
        p.tube([c - d, c + d], .012, PAINT, brass, 5)
    prism(p, [(tip.x - .02, tip.z - .13), (tip.x + .3, tip.z), (tip.x - .02, tip.z + .13)], .05, .07, PAINT, brass, 'y')
    ball(p, a, .07, PAINT, brass, 10)
    p.tube([(x0 - .1, .14, z0 - .14), (x0 + 1.3, .09, z0 - .2), (x0 + 2.2, .3, z0 - .08)], .07, PAINT, (.35, .45, .42), 8)
    for i in range(22):
        x, z = p.r.uniform(x0 - .4, x1 + .4), (z0 - p.r.uniform(.02, .45)) if i % 2 else (z1 + p.r.uniform(.02, .45))
        a2 = p.r.uniform(0, math.tau)
        L = p.r.uniform(.14, .4)
        p.tube([(x, .025, z), (x + math.cos(a2) * L, .04, z + math.sin(a2) * L)], lambda t: .022 * (1 - t) + .003, TIMBER, shade(DARKWOOD, p.r.uniform(.8, 1.5)), 4)


def chimney(p, B):
    x0, x1, _, h, z0, z1 = B[0]
    mid = (z0 + z1) / 2
    for i, (a, b, yaw) in enumerate(((x0, x0 + 1.15, 4), (x0 + 1.2, x0 + 2.35, -5), (x0 + 2.42, x1 - .28, 7))):
        w = (z1 - z0) / 2 - .06
        top = h - .1 - i * .06
        c = Vector(((a + b) / 2, top / 2, mid))
        turn = rot('Y', yaw)
        L = b - a - .14

        def brick(lx, ly, lz, sx, sy, sz, col):
            q = c + turn @ Vector((lx, ly, lz))
            p.box(q.x - sx / 2, q.x + sx / 2, q.y - sy / 2, q.y + sy / 2, q.z - sz / 2, q.z + sz / 2, ASHLAR, col, rot=turn)

        rows, cols = 7, 4
        for k in range(rows):
            y = -top / 2 + .09 + k * (top - .18) / rows
            for j in range(cols):
                lx = -L / 2 + (j + .5) * L / cols + (L / cols / 2 if k % 2 else 0)
                if lx > L / 2 - .05 or p.r.random() < .18:
                    continue
                for s in (-1, 1):
                    brick(lx, y, s * w, L / cols - .035, (top - .18) / rows - .03, .03, shade((1, .6, .46), p.r.uniform(.72, 1.15)))
        for k in range(4):
            for j in range(cols):
                if p.r.random() < .2:
                    continue
                brick(-L / 2 + (j + .5) * L / cols, top / 2, -w + .09 + k * (2 * w - .18) / 3, L / cols - .035, .03, (2 * w - .18) / 3 - .035, shade((1, .6, .46), p.r.uniform(.72, 1.15)))
    puddle(p, x1 + .1, mid, .55, .6, (.07, .055, .05), .01)


def truss(p, B):
    left, span, right = B
    z0, z1, h, low = left[4], left[5], left[3], span[2]
    iron = (.2, .2, .23)
    for z, s in ((z0 + .14, -1), (z1 - .14, 1)):
        for a in (left, right):
            cx = (a[0] + a[1]) / 2
            for y in (low + .1, h - .1):
                f = z + s * .13
                p.box(cx - .15, cx + .15, y - .09, y + .09, f - .008, f + .008, PAINT, iron)
                for u in (-.1, .1):
                    for v in (-.05, .05):
                        ball(p, (cx + u, y + v, f + s * .012), .018, PAINT, RUST, 6)
        for k in range(4):
            cone(p, (left[0] - .12, low + .04 + k * .045, z - .07 + k * .045), .03, .14 + (k % 2) * .09, TIMBER, (.85, .66, .42), 4, rot('Z', 90))
            cone(p, (right[1] + .12, h - .17 + k * .04, z - .07 + k * .045), .026, .1 + (k % 2) * .07, TIMBER, (.85, .66, .42), 4, rot('Z', -90))
    mid = (z0 + z1) / 2
    x = span[0] + 1.1
    p.tube([(x - .4, h - .05, z1 - .14), (x, h - .6, z1 - .05), (x + .15, low + .1, z1 - .02), (x + .12, low - .18, z1 - .02)], .016, PAINT, DARK, 5)
    for k, c in enumerate(((.8, .1, .08), (.95, .75, .1))):
        p.tube([(x + .12, low - .18, z1 - .02), (x + .07 + k * .12, low - .3, z1 - .02)], .007, PAINT, c, 4)
    for a in (left, right):
        litter(p, a[0] - .4, a[1] + .4, z1 + .02, z1 + .45, 24, .08, [(.85, .5, .38), (.7, .4, .3), (.56, .38, .25)])


def time_machine(p, B):
    x0, x1, y0, y1, z0, z1 = B[0]
    cx, cz, R = (x0 + x1) / 2, (z0 + z1) / 2, (x1 - x0) / 2
    brass, copper, glow = (.9, .68, .28), (.78, .44, .22), (.45, 1, .92)
    for s in (-1, 1):  # copper pipes from the base up into the ring
        p.tube([(cx + s * .55, y0 + .24, cz + .1), (cx + s * .6, y0 + .55, cz + .1), (cx + s * .54, y0 + .85, cz + .05), (cx + s * .43, y0 + .92, cz)], .03, PAINT, copper, 7)
        for y in (.35, .55):
            hoop(p, (cx + s * .57, y0 + y, cz + .1), .042, .012, PAINT, brass, 'y', 10, 4)

    def gear(c, r, teeth):
        disc(p, c, r, .03, PAINT, brass, 'z', 16)
        disc(p, (c[0], c[1], c[2] + .02), r * .35, .02, PAINT, DARK, 'z', 10)
        for i in range(teeth):
            a = i / teeth * math.tau
            u, v = c[0] + math.cos(a) * r * 1.12, c[1] + math.sin(a) * r * 1.12
            p.box(u - .018, u + .018, v - .018, v + .018, c[2] - .015, c[2] + .015, PAINT, brass, rot=rot('Z', math.degrees(a)))

    gear((cx - .2, y0 + .42, cz + .45), .11, 10)
    gear((cx - .02, y0 + .34, cz + .47), .07, 8)
    # a console with dials and a big lever
    prism(p, [(cz + .42, y0 + .24), (cz + .72, y0 + .24), (cz + .66, y0 + .46), (cz + .46, y0 + .54)], cx + .08, cx + .42, PAINT, PLASTIC, 'x')
    for i, c in enumerate(((.95, .2, .15), glow, (.95, .75, .1))):
        ball(p, (cx + .15 + i * .085, y0 + .5, cz + .57), .022, PAINT + GLOW, c, 7)
    p.tube([(cx + .36, y0 + .48, cz + .55), (cx + .42, y0 + .72, cz + .62)], .016, PAINT, CHROME, 6)
    ball(p, (cx + .425, y0 + .74, cz + .625), .045, PAINT, (.85, .08, .08), 10)
    for k in range(4):
        a = k * math.pi / 2 + math.pi / 4
        x, z = cx + math.cos(a) * R * .76, cz + math.sin(a) * R * .76
        hoop(p, (x, y0 + 1.04, z), .11, .009, PAINT + GLOW, glow, 'y', 16, 4)
    hoop(p, (cx, y0 + .9, cz), .48, .004, PAINT + GLOW, glow, 'z', 40, 3)


OBSTACLE = {
    'Fireworks truck, jackknifed': truck, 'Tour bus on its side': bus, 'Pickup in the ditch': pickup,
    'Cement mixer, overturned': mixer, 'Concrete barriers': barriers, 'Collapsed billboards': billboards,
    'Fallen lamp post': lamp_post, 'Catering van': van, 'Bins and crate stacks': bins,
    'Overturned golf buggy': buggy, 'Broken generator': generator, 'Statue plinth': plinth,
    'Horse trailer, axle snapped': trailer, 'Collapsed potting shed': shed, 'Log stack and stone pile': logs,
    'Lawn tractor and trailer': tractor, 'Pergola piers': piers, 'Ice-cream truck, flat tyres': icecream,
    'Crashed flatbed': flatbed, 'Beached speedboat': speedboat, 'Upturned rowing boats': rowing,
    'Stilt boathouse': boathouse, 'Driftwood': driftwood, "Smugglers' crates": smugglers,
    'Garden room palms': potted, 'Dining table laid for fifty': dining, 'Suits of armour': armour,
    'Four-poster bed': fourposter, 'Billiard table': billiard, 'Kitchen island': island, 'Grand piano': piano,
    'Bookcases': bookcases, 'Wardrobe and desk': wardrobe, 'Wine racks': wine_racks, 'Wine barrels': barrels,
    'Slab of mansion roof': roof_slab, 'Fallen chimney': chimney, 'Torn roof truss': truss, 'time machine': time_machine,
}


# ------------------------------------------------------------ the estate's own pieces
def aimed(d):
    """A turn that points a lathe's axis along `d`."""
    return Vector((0, 1, 0)).rotation_difference(Vector(d).normalized()).to_matrix()


def blossom(p, c, n, size, col):
    c, n = Vector(c), Vector(n).normalized()
    u = n.orthogonal().normalized()
    w = n.cross(u)
    for i in range(5):
        a = i / 5 * math.tau
        d, s = u * math.cos(a) + w * math.sin(a), -u * math.sin(a) + w * math.cos(a)
        p.add([c, c + d * size * .6 + s * size * .38 + n * size * .2, c + d * size + n * size * .28, c + d * size * .6 - s * size * .38 + n * size * .2],
              [(0, 1, 2, 3)], PAINT, col)
    ball(p, c + n * size * .2, size * .26, PAINT, (1, .8, .15), 5)


def planter(p):
    pinks = [(.98, .24, .44), (1, .55, .68), (1, .95, .9), (.86, .12, .3)]
    for i, x in enumerate((-.88, -.3, .32, .9)):
        c = Vector((x, .93 + .04 * (i % 2), .02 * (-1) ** i))
        for _ in range(22):
            d = Vector((p.r.gauss(0, 1), abs(p.r.gauss(.4, .8)), p.r.gauss(0, 1))).normalized()
            blossom(p, c + Vector((d.x * .42, d.y * .38, d.z * .44)), d, p.r.uniform(.038, .055), pinks[p.r.randrange(4)])
    for x in (-.8, 0, .8):  # a rosette on each panel
        for s in (-1, 1):
            for i in range(10):
                a = i / 10 * math.tau
                c = Vector((x, .33, s * .458))
                d, side = Vector((math.cos(a), math.sin(a), 0)), Vector((-math.sin(a), math.cos(a), 0))
                p.add([c + d * .02, c + d * .06 + side * .022, c + d * .105, c + d * .06 - side * .022], [(0, 1, 2, 3)], MARBLE, shade(CREAM, .86))
            ball(p, (x, .33, s * .46), .024, MARBLE, CREAM, 8)
    for x in (-1.0, -.55, .15, .62, 1.1):  # vines down the front
        for s in (-1, 1):
            if p.r.random() < .35:
                continue
            L = p.r.uniform(.22, .48)
            pts = [(x + math.sin(k * 2.1) * .025, .66 - L * k / 6, s * (.505 + .006 * math.sin(k))) for k in range(7)]
            p.tube(pts, .006, LEAF, GREENS[2], 3)
            for k, q in enumerate(pts[1:]):
                p.leaf(q, (0, .2, s), .045, shade(GREENS[k % 4], 1.1))


def banquet(p):
    # a three-tier cake at one end of the runner, fruit at the other
    k = Vector((-.45, .806, 0))
    p.lathe([(.11, 0), (.04, .015), (.03, .06), (.19, .075), (.18, .088)], 18, PAINT, CHROME, at=k)
    y = .088
    for rr, hh in ((.15, .1), (.11, .09), (.07, .08)):
        p.lathe([(rr, y), (rr, y + hh), (rr * .9, y + hh + .012), (0, y + hh + .012)], 18, PAINT, (.98, .92, .9), at=k)
        p.lathe([(rr * 1.015, y + .012), (rr * 1.015, y + .03)], 18, PAINT, (.55, .82, .78), at=k)
        for i in range(int(rr * 95)):
            a = i / int(rr * 95) * math.tau
            ball(p, k + Vector((math.cos(a) * rr * .93, y + hh + .012, math.sin(a) * rr * .93)), .012, PAINT, (.92, .28, .4), 5)
        y += hh + .012
    hoop(p, k + Vector((0, y + .045, 0)), .035, .008, PAINT, GOLD, 'z', 12, 4)
    f = Vector((.48, .806, 0))
    p.lathe([(.1, 0), (.2, .045), (.21, .055), (.18, .04)], 18, PAINT, GOLD, at=f)
    cols = ((.88, .1, .1), (.98, .62, .08), (.5, .1, .48), (.45, .68, .12), (.98, .84, .15))
    for i in range(16):
        a, rr = i * 2.4, .03 + .11 * ((i % 8) / 8)
        ball(p, f + Vector((math.cos(a) * rr, .085 + (1 - rr / .14) * .08, math.sin(a) * rr)), .038, PAINT, cols[i % 5], 8)
    for x in (-1, -.65, .4, .75, 1.05):
        for z, s in ((-.3, -1), (.3, 1)):
            flat(p, [(x - .1, z + s * .02), (x + .0, z + s * .02), (x - .05, z + s * .11)], .822, FABRIC, (.1, .45, .48))
    for i in range(70):
        x, z = p.r.uniform(-1.15, 1.15), p.r.uniform(-.42, .42)
        disc(p, (x, .804 + p.r.random() * .002, z), .008, .001, PAINT, ((.95, .3, .3), (1, .8, .2), (.3, .7, .9))[i % 3], 'y', 4)


def booth(p):
    # level meters lit on both faces, headphones, records and cables
    for s in (-1, 1):
        for i in range(8):
            x = -1.225 + i * .35
            for k in range(2 + p.r.randrange(5)):
                col = (.2, 1, .45) if k < 4 else (1, .8, .15) if k < 6 else (1, .2, .15)
                p.box(x - .075, x + .075, .24 + k * .085, .29 + k * .085, s * .452 - .004, s * .452 + .004, PAINT + GLOW, col)
        p.box(-1.56, 1.56, .985, 1.0, s * .452 - .006, s * .452 + .006, PAINT + GLOW, (.55, .3, 1))
        word(p, 'DJ 1000', (0, .87, s * .462), (s, 0, 0), (0, 1, 0), .03, (1, .95, .85), PAINT + GLOW)
    c = Vector((.45, 1.075, -.3))
    p.tube([c + Vector((math.cos(a) * .12, .012, math.sin(a) * .12)) for a in (i / 10 * math.pi for i in range(11))], .014, PAINT, DARK, 6)
    for s in (-1, 1):
        disc(p, c + Vector((s * .12, .03, 0)), .06, .05, PAINT, PLASTIC, 'y', 14)
    x = -1.42
    for i, c in enumerate(((.9, .2, .25), (.15, .45, .8), (.95, .75, .1), (.2, .6, .4), (.6, .2, .7))):
        p.box(x + i * .045, x + i * .045 + .032, 1.06, 1.36 - (i % 2) * .02, -.2, .12, PAINT, c)
    p.box(x - .03, x - .005, 1.06, 1.22, -.22, .14, TIMBER, DARKWOOD)
    p.box(x + .23, x + .255, 1.06, 1.22, -.22, .14, TIMBER, DARKWOOD)
    for a, b, col in ((-.78, -.1, (.8, .1, .1)), (.78, .1, (.1, .1, .12)), (1.3, .25, (.1, .1, .12))):
        p.tube([(a, 1.09, .2), ((a + b) / 2, 1.064, .36), (b, 1.064, .42), (b, .7, .455)], .007, PAINT, col, 4)
    p.lathe([(.035, 0), (.04, .12), (.02, .14), (.02, .16)], 8, PAINT, (.1, .75, .5), at=(-.42, 1.06, .3))


def column(p):
    for i in range(24):  # beads under the capital, flutes end in a collar
        a = i / 24 * math.tau
        ball(p, (math.cos(a) * .192, 2.9, math.sin(a) * .192), .022, MARBLE, CREAM, 6)
    for s in (-1, 1):  # scrolls on the capital
        for x in (-.2, .2):
            pts = []
            for i in range(18):
                a = i * .52
                rr = .056 * (1 - i / 22)
                pts.append((x + math.cos(a) * rr * (1 if x < 0 else -1), 3.05 + math.sin(a) * rr, s * .242))
            p.tube(pts, .008, MARBLE, shade(CREAM, .9), 4)
        for i in range(7):
            x = -.15 + i * .05
            tooth = [(x - .02, 3.11, s * .252), (x, 3.19, s * .258), (x + .02, 3.11, s * .252)]
            p.add(tooth[::-1] if s > 0 else tooth, [(0, 1, 2)], MARBLE, shade(CREAM, .92))
    pts = []
    for i in range(44):  # ivy winding up
        t = i / 43
        a = t * 8.5
        rr = .212 - .034 * t
        pts.append((math.cos(a) * rr, .16 + t * 1.75, math.sin(a) * rr))
    p.tube(pts, .007, LEAF, GREENS[2], 3)
    for i, q in enumerate(pts):
        for _ in range(3):
            p.leaf((q[0], q[1] + p.r.uniform(-.04, .04), q[2]), (q[0], .2, q[2]), p.r.uniform(.03, .05), shade(GREENS[p.r.randrange(4)], p.r.uniform(.8, 1.25)))


def lion(p):
    centre = Vector((0, 1.12, .055))
    for ring, (rx, ry, z, n) in enumerate(((.205, .225, .1, 22), (.2, .215, .03, 20), (.165, .18, -.04, 16))):  # locks swept back
        for i in range(n):
            a = (i + ring * .5) / n * math.tau
            if math.sin(a) < -.7:
                continue
            u, v = math.cos(a), math.sin(a)
            q = centre + Vector((u * rx * .9, v * ry * .9, z - .055))
            d = Vector((u * .35, v * .35 - .35, -1))
            p.lathe([(.012, -.02), (.038, .02), (.022, .075), (0, .11)], 5, MARBLE, shade(CREAM, .9 + .1 * ((i + ring) % 2)), at=q, rot=aimed(d))
    dark = shade(CREAM, .34)
    for s in (-1, 1):
        ball(p, (s * .048, 1.176, .262), .016, MARBLE, dark, 8)
        p.tube([(s * .018, 1.2, .262), (s * .052, 1.21, .26), (s * .085, 1.19, .24)], .012, MARBLE, shade(CREAM, .9), 5)
        for k in range(3):
            ball(p, (s * (.03 + k * .014), 1.128 - (k % 2) * .008, .312 - k * .012), .0055, MARBLE, dark, 4)
        for k in (-1, 0, 1):
            cone(p, (s * .104 + k * .026, .578, .315), .011, .045, MARBLE, shade(CREAM, .75), 5, rot('X', 100))
    ball(p, (0, 1.158, .318), .022, MARBLE, dark, 8)
    p.tube([(-.042, 1.106, .29), (0, 1.102, .315), (.042, 1.106, .29)], .007, MARBLE, dark, 4)
    p.tube([(0, 1.14, .318), (0, 1.102, .315)], .005, MARBLE, dark, 4)
    for s in (-1, 1):  # a medallion carved into each face of the plinth
        hoop(p, (0, .28, s * .446), .115, .014, MARBLE, shade(CREAM, .88), 'z', 24, 5)
        word(p, '1000', (0, .28, s * .442), (s, 0, 0), (0, 1, 0), .012, shade(CREAM, .5), MARBLE)
        for u in (-.3, .3):
            hoop(p, (u, .28, s * .446), .04, .01, MARBLE, shade(CREAM, .88), 'z', 12, 4)


def bar(p):
    for i, x in enumerate((-.5, -.32, -.14)):  # beer taps
        p.lathe([(.035, 0), (.022, .03), (.022, .22), (.03, .24)], 8, PAINT, CHROME, at=(x, 1.33, -.22))
        p.tube([(x, 1.52, -.22), (x, 1.5, -.12), (x, 1.45, -.11)], .011, PAINT, CHROME, 5)
        p.lathe([(.012, 0), (.026, .05), (.018, .12), (0, .13)], 8, PAINT, ((.85, .1, .1), (.95, .75, .1), (.1, .5, .25))[i], at=(x, 1.57, -.22))
    p.box(-.62, -.02, 1.33, 1.345, -.3, -.04, PAINT, STEEL)
    p.lathe([(.04, 0), (.055, .16), (.05, .19), (.03, .2), (.03, .25), (0, .26)], 14, PAINT, CHROME, at=(.45, 1.33, .12))
    for i, (x, col) in enumerate(((-3.1, (.98, .3, .35)), (-1.3, (.2, .8, .75)), (.1, (1, .65, .1)), (2.05, (.95, .25, .6)), (3.35, (.55, .85, .2)))):
        z = .26
        p.lathe([(.035, 0), (.006, .008), (.006, .085), (.008, .09)], 8, PAINT, (.85, .92, .95), at=(x, 1.33, z))
        p.lathe([(.008, .09), (.065, .15)], 10, PAINT, col, at=(x, 1.33, z))
        disc(p, (x + .06, 1.482, z), .028, .01, PAINT, (.98, .85, .15), 'z', 10)
        p.tube([(x, 1.44, z), (x - .06, 1.54, z + .02)], .004, PAINT, ((.95, .2, .2), WHITEISH)[i % 2], 3)
        disc(p, (x, 1.333, z), .06, .004, PAINT, (.55, .1, .15), 'y', 12)
    flat(p, [(1.5, .2), (1.82, .22), (1.8, .505), (1.48, .5)], 1.334, FABRIC, (.93, .9, .84))
    quad(p, (1.48, 1.334, .504), (1.8, 1.334, .508), (1.79, 1.08, .515), (1.49, 1.1, .515), FABRIC, (.93, .9, .84))
    for y, col in ((1.215, (1, .55, .22)), (.135, (.6, .35, 1))):
        for s in (-1, 1):
            p.box(-3.94, 3.94, y, y + .014, s * .398 - .006, s * .398 + .006, PAINT + GLOW, col)


def backbar(p):
    for s in (-1, 1):
        f = s * .052
        for x in (-1.98, 0, 1.98):  # mirrors with a bright slant across them
            p.box(x - .86, x + .86, 1.0, 2.22, f - .002, f + .002, PAINT, (.42, .55, .62))
            for dx, w in ((-.4, .12), (-.16, .04)):
                a = (x + dx, 1.03, f + s * .004)
                quad(p, a, (a[0] + w, a[1], a[2]), (a[0] + w + .55, 2.18, a[2]), (a[0] + .55, 2.18, a[2]), PAINT, (.7, .82, .88))
        p.box(-3.0, 3.0, 2.27, 2.3, s * .262 - .012, s * .262 + .012, PAINT + GLOW, (1, .6, .25))
        word(p, 'BAR 1000', (0, 2.55, s * .03), (s, 0, 0), (0, 1, 0), .045, (1, .32, .62), PAINT + GLOW)
        for x in (-2.5, -2.3, -2.1, -1.9, 1.9, 2.1, 2.3, 2.5):  # glasses hung by their feet
            p.lathe([(.028, 0), (.005, -.008), (.005, -.07), (.024, -.09), (.032, -.15)], 7, PAINT, (.82, .92, .96), at=(x, 2.3, s * .19))
    p.box(-.9, .9, 2.4, 2.72, -.022, .022, PAINT, (.07, .05, .09))
    for x, y, sx, sy in ((0, 2.72, 1.84, .02), (0, 2.4, 1.84, .02), (-.91, 2.56, .02, .34), (.91, 2.56, .02, .34)):
        p.box(x - sx / 2, x + sx / 2, y - sy / 2, y + sy / 2, -.034, .034, PAINT + GLOW, (.25, .9, 1))


def lounger(p):
    towel = (.95, .9, .82)
    for x in (-.37, .37):
        wheel(p, (x, .09, -.8), .09, .05, 'x')
    p.tube([(-.24, .345, .7), (.24, .345, .7)], .055, FABRIC, towel, 9)
    for x in (-.14, .14):
        p.tube([(x - .03, .345, .7), (x + .03, .345, .7)], .058, FABRIC, (.1, .52, .52), 9)
    p.lathe([(.032, 0), (.04, .11)], 10, PAINT, (1, .6, .15), at=(.46, 0, -.3))
    p.tube([(.46, .02, -.3), (.49, .17, -.27)], .004, PAINT, (.9, .15, .15), 3)
    for z in (-.5, -.4):
        hoop(p, (.1, .4, z), .034, .007, PAINT, DARK, 'y', 10, 4)
    p.tube([(.1, .4, -.466), (.1, .404, -.434)], .005, PAINT, DARK, 3)
    for z, s in ((.4, -1), (.55, 1)):
        p.box(.46, .56, 0, .02, z - .02, z + .2, PAINT, (.1, .6, .75), rot=rot('Y', s * 12))


def parasol(p):
    for i in range(32):  # a fringe round the rim
        a = i / 32 * math.tau
        x, z = math.cos(a) * 1.445, math.sin(a) * 1.445
        cone(p, (x, 2.045, z), .03, .09, FABRIC, (.96, .93, .86) if i % 2 else (.1, .52, .52), 5, rot('X', 180))
    ball(p, (0, 2.8, 0), .055, TIMBER, (.9, .72, .55), 9)
    p.lathe([(.04, 0), (.05, .1), (.04, .12)], 10, PAINT, CHROME, at=(0, 1.05, 0))
    p.tube([(.03, 1.1, 0), (.13, 1.1, 0), (.13, 1.03, 0)], .011, PAINT, DARK, 5)


def car(p):
    for x in (-1.38, 1.36):
        for s in (-1, 1):
            z = s * .918
            flat_tyre = x > 0 and s > 0
            y = .295 if flat_tyre else .335
            hoop(p, (x, y, z - s * .004), .17, .012, PAINT, CHROME, 'z', 18, 4)
            if not flat_tyre:
                for k in range(5):
                    a = k / 5 * math.tau + x
                    p.tube([(x + math.cos(a) * .04, y + math.sin(a) * .04, z + s * .004), (x + math.cos(a) * .165, y + math.sin(a) * .165, z - s * .004)], .014, PAINT, CHROME, 4)
    for z in (-.52, -.42):
        p.tube([(-2.1, .3, z), (-2.33, .29, z)], .035, PAINT, CHROME, 8)
        disc(p, (-2.335, .29, z), .024, .008, PAINT, DARK, 'x', 8)
    for z in (-.5, .45):
        p.box(2.24, 2.3, .36, .55, z - .035, z + .035, PAINT, CHROME, .015)
    disc(p, (2.256, .72, -.08), .042, .012, PAINT, (.75, .1, .1), 'x', 12)
    p.tube([(-1.9, .99, .72), (-2.02, 1.5, .76)], .006, PAINT, CHROME, 4)
    word(p, 'SL-1000', (-2.268, .6, 0), (0, 0, 1), (0, 1, 0), .016, BLACK)
    litter(p, 1.9, 2.75, -.2, 1.05, 34, .045, [(.75, .85, .9), (.9, .75, .3), (.55, .06, .05)])


ESTATE = dict(planter=planter, banquet=banquet, booth=booth, column=column, lion=lion, bar=bar, backbar=backbar,
              lounger=lounger, parasol=parasol, car=car)


# ------------------------------------------------------------ what lies about the estate
FUN = [(.96, .24, .35), (1, .75, .12), (.1, .65, .72), (.62, .35, .9), (.35, .8, .35), (.98, .95, .9)]


def balloon(p, at, col, tie=None):
    return  # they are alive in the game now: src/game/renderer/balloons.ts
    x, y, z = at
    p.lathe([(.012, -.19), (.06, -.15), (.115, -.05), (.13, .04), (.105, .12), (.055, .165), (0, .18)], 10, PAINT, col, at=at)
    cone(p, (x, y - .215, z), .022, .03, PAINT, col, 5)
    if tie:
        t = Vector(tie)
        m = t.lerp(Vector((x, y - .21, z)), .5) + Vector((.05, 0, .03))
        p.tube([t, m, (x, y - .21, z)], .003, PAINT, (.85, .85, .85), 3)


def hat(p, at, col, turn=None):
    p.lathe([(.085, 0), (0, .2)], 10, PAINT, col, at=at, rot=turn)
    p.lathe([(.06, .058), (.047, .089)], 10, PAINT, (.98, .95, .9), at=at, rot=turn)
    q = Vector(at) + (turn or rot('Y', 0)) @ Vector((0, .2, 0))
    ball(p, q, .024, FABRIC, (.98, .9, .3), 6)


def party(p):
    Z = -4.0
    # bunting along the garden front
    posts = (-12.4, -8, -4.6, 0, 4.6, 8, 12.4)
    k = 0
    for a, b in zip(posts, posts[1:]):
        pts = [Vector((a + (b - a) * t, 3.22 - .3 * 4 * t * (1 - t), Z + .14)) for t in (i / 12 for i in range(13))]
        p.tube(pts, .006, PAINT, (.9, .9, .88), 3)
        for q, r in zip(pts, pts[1:]):
            m = (q + r) / 2
            p.add([q.lerp(r, .08), r.lerp(q, .08), m - Vector((0, .2, 0))], [(0, 1, 2)], FABRIC, FUN[k % 5])
            k += 1
    # balloons tied by the lanterns and the doors
    for x, y in ((-8, 2.34), (-4.6, 2.34), (4.6, 2.34), (8, 2.34), (-2.15, 1.6), (2.15, 1.6)):
        for i in range(3):
            balloon(p, (x + (i - 1) * .2 + p.r.uniform(-.04, .04), y + .5 + (i % 2) * .22, Z + .24 + i * .05), FUN[p.r.randrange(5)], (x, y - .1, Z + .06))
    # hats, streamers, corks and bottles where the dancing was
    for i in range(16):
        x, z = p.r.uniform(-9, 9), p.r.uniform(-3.2, 3.2)
        if i % 3:
            hat(p, (x, .085, z), FUN[p.r.randrange(5)], rot('Y', p.r.uniform(0, 360)) @ rot('Z', 90))
        else:
            hat(p, (x, .0, z), FUN[p.r.randrange(5)])
    for i in range(46):
        x, z, a = p.r.uniform(-10, 10), p.r.uniform(-3.5, 3.6), p.r.uniform(0, math.tau)
        d, e, c = Vector((math.cos(a), 0, math.sin(a))), Vector((-math.sin(a), 0, math.cos(a))), FUN[p.r.randrange(5)]
        p.tube([Vector((x, .012 + .012 * abs(math.sin(k * 1.9)), z)) + d * k * .045 + e * math.sin(k * 1.1) * .05 for k in range(12)], .006, PAINT, c, 3)
    for x, z in ((-7.6, -2.9), (-1.8, 3.1), (6.3, -2.5), (9.6, 2.2), (-10.4, 2.8), (10.2, 11.2), (-9.8, 8.4)):
        lying_bottle(p, x, 0, z, p.r.uniform(0, 180), (.06, .24, .1))
        disc(p, (x + p.r.uniform(-.4, .4), .02, z + p.r.uniform(.15, .4)), .022, .035, TIMBER, (.85, .65, .4), 'y', 8)
        puddle(p, x + .2, z, .16, .1, (.9, .72, .3), .006)
    # a flamingo float nobody took in
    fx, fz, pink = 9.7, 10.8, (1, .42, .62)
    ring = [(fx + math.cos(a) * .42, .13, fz + math.sin(a) * .42) for a in (i / 18 * math.tau for i in range(19))]
    p.tube(ring, .12, PAINT, pink, 10)
    neck = [(fx + .4, .18, fz), (fx + .6, .42, fz), (fx + .52, .68, fz), (fx + .4, .84, fz), (fx + .48, .96, fz)]
    p.tube(neck, lambda t: .09 - .03 * t, PAINT, pink, 9)
    ball(p, (fx + .5, .98, fz), .09, PAINT, pink, 10)
    p.tube([(fx + .57, .98, fz), (fx + .7, .93, fz), (fx + .73, .86, fz)], lambda t: .04 - .028 * t, PAINT, (.98, .85, .7), 7)
    cone(p, (fx + .725, .875, fz), .024, .06, PAINT, BLACK, 6, rot('X', 180))
    for s in (-1, 1):
        ball(p, (fx + .545, 1.01, fz + s * .075), .016, PAINT, BLACK, 6)
        p.tube([(fx - .15, .2, fz + s * .4), (fx - .45, .34, fz + s * .34), (fx - .68, .3, fz + s * .16)], lambda t: .08 * (1 - t) + .015, PAINT, (1, .6, .74), 7)


def always(p):
    """Daisies and tufts that came up between the stones."""
    for i in range(240):
        s = p.r.choice((-1, 1))
        x, z = s * p.r.uniform(9, 26), p.r.uniform(15.5, 21.2)
        if i % 3 == 0:
            x, z = s * p.r.uniform(13.0, 13.4), p.r.uniform(-3.8, 15)
        if 11 < abs(x) < 17.2 and 5.8 < z < 13.2:
            continue
        h = p.r.uniform(.04, .11)
        for k in range(4):
            a = k * 1.7 + i
            p.add([(x - .012, 0, z), (x + math.cos(a) * h * .7, h, z + math.sin(a) * h * .7), (x + .012, 0, z)], [(0, 1, 2)], LEAF, shade(GREENS[k % 4], p.r.uniform(.8, 1.25)))
        if i % 5 == 0:
            blossom(p, (x, h * 1.05, z), (0, 1, 0), .03, FUN[5] if i % 2 else FUN[1])


def ruin(p):
    """Balloons, hats, sparks and confetti caught half way."""
    for i in range(34):
        x, y, z = p.r.uniform(-10, 10), p.r.uniform(2.2, 5.4), p.r.uniform(-3.2, 4)
        balloon(p, (x, y, z), FUN[p.r.randrange(5)]) if i < 14 else hat(p, (x, y, z), FUN[p.r.randrange(5)], rot('Y', p.r.uniform(0, 360)) @ rot('Z', p.r.uniform(-120, 120)))
    for _ in range(520):  # confetti, thrown outwards and stopped
        a, d = p.r.uniform(.2, math.pi - .2), p.r.uniform(8, 17)
        c = Vector((math.cos(a) * d, p.r.uniform(1.9, 5.5), -11 + math.sin(a) * d))
        if c.z < -3.6 or abs(c.x) > 16:
            continue
        u = Vector((p.r.uniform(-1, 1), p.r.uniform(-1, 1), p.r.uniform(-1, 1))).normalized() * .022
        v = u.orthogonal().normalized() * .014
        p.add([c - u - v, c + u - v, c + u + v, c - u + v], [(0, 1, 2, 3)], PAINT, FUN[p.r.randrange(6)])
    for _ in range(190):  # embers, each with its short tail back towards the blast
        a, d = p.r.uniform(.15, math.pi - .15), p.r.uniform(9, 20)
        c = Vector((math.cos(a) * d, p.r.uniform(2.4, 7), -11 + math.sin(a) * d))
        if c.z < -3.6 or abs(c.x) > 18:
            continue
        away = (c - Vector((0, 4, -11))).normalized()
        u = away.orthogonal().normalized() * .013
        p.add([c - away * .16, c + u, c + away * .02, c - u], [(0, 1, 2, 3)], PAINT + GLOW, (1, .52, .12) if p.r.random() < .7 else (1, .82, .35))
    pts = [Vector((-12.4 + i * .28, 3.2 - (i / 20) ** 1.6 * 2.6, -3.8 + .25 * math.sin(i * .5))) for i in range(21)]
    p.tube(pts, .006, PAINT, (.8, .8, .78), 3)  # the bunting, snapped
    for i in range(0, 20, 2):
        q, r = pts[i], pts[i + 1]
        p.add([q, r, (q + r) / 2 - Vector((0, .2, -.04))], [(0, 1, 2)], FABRIC, FUN[i // 2 % 5])


ESTATE.update(party=party, always=always, ruin=ruin)
