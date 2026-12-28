"""Road furniture, wreckage from the house, and rock."""
import math

import bmesh
from mathutils import Matrix, Vector, noise

import details
import shapes as S

BUILD = {}


def add(obstacles, g):
    globals().update({k: v for k, v in vars(obstacles).items() if k[:1] != '_' and k not in globals()})
    globals().update({k: v for k, v in g.items() if k[:1] != '_' and k not in globals()})
    obstacles.REMADE.update(BUILD)
    for i, name in enumerate(n for n in BUILD if n not in obstacles.BUILD):
        g['KIT']['o:' + name] = lambda name=name, i=i: obstacles.make(name, None, 90 + i)


def piece(name):
    def keep(fn):
        BUILD[name] = fn
        return fn
    return keep


# --------------------------------------------------------------------- rock
def boulder(p, at, size, seed, moss=True, detail=4, col=(1, 1, 1)):
    """A broken lump of bedrock: flat fracture faces, bedding lines, moss on top.

    `size` is the box it fills, standing on `at`.
    """
    bm = bmesh.new()
    bmesh.ops.create_icosphere(bm, subdivisions=detail, radius=1)
    off = Vector((seed * 3.7, seed * 1.3, seed * 5.1))
    r = __import__('random').Random(seed)
    cuts = []
    for _ in range(17):
        n = Vector((r.gauss(0, 1), r.gauss(0, .8), r.gauss(0, 1))).normalized()
        cuts.append((n, r.uniform(.62, .9)))
    for v in bm.verts:
        d = v.co.copy().normalized()
        q = Vector([math.copysign(abs(c) ** .7, c) for c in d])
        q *= .98 + noise.noise(d * 1.2 + off) * .3 + noise.noise(d * 2.7 + off) * .12
        for n, dist in cuts:  # snap off whatever sticks out past a fracture
            over = q.dot(n) - dist
            if over > 0:
                q -= n * over * .94
        ledge = math.sin(q.y * 12 + noise.noise(d * 1.6 + off) * 4)
        q.x *= 1 + ledge * .022
        q.z *= 1 + ledge * .022
        q += d * (noise.noise(d * 6 + off) * .035 + noise.noise(d * 14 + off) * .016)
        v.co = q
    lo = Vector([min(v.co[i] for v in bm.verts) for i in range(3)])
    hi = Vector([max(v.co[i] for v in bm.verts) for i in range(3)])
    at = Vector(at)
    for v in bm.verts:
        u = Vector([(v.co[i] - lo[i]) / (hi[i] - lo[i]) for i in range(3)])
        v.co = at + Vector(((u.x - .5) * size[0], u.y * size[1], (u.z - .5) * size[2]))
    bm.normal_update()
    cols = []
    for v in bm.verts:
        c = v.co
        tone = .86 + noise.noise(c * 2.1 + off) * .22 + noise.noise(c * 8) * .08 + math.sin(c.y * 21 + noise.noise(c * 2.3 + off) * 3) * .06
        base = Vector((col[0], col[1], col[2])) * tone
        stain = max(0, min(1, noise.noise(c * 1.6 - off) * 3 - .3))  # lichen and iron
        base = base.lerp(Vector((.86, .74, .52)) * tone, .5 * stain)
        green = 0
        if moss:
            green = max(0, min(1, (v.normal.y - .5) * 2.2 + noise.noise(c * 3.1 + off) * 1.6 - .25))
        base = base.lerp(Vector((.42, .55, .24)) * (.8 + noise.noise(c * 11) * .5), green)
        cols.append(tuple(base))
    bm.verts.index_update()
    p.add([v.co.copy() for v in bm.verts], [[v.index for v in f.verts] for f in bm.faces], ROCK, [[cols[v.index] for v in f.verts] for f in bm.faces])
    bm.free()


def rock_unit(seed):
    """A boulder filling a unit box, stretched over each rock box in the map."""
    p = Prop(seed)
    boulder(p, (0, 0, 0), (1, 1, 1), seed, detail=5 if seed == 1 else 4)
    # scree at its foot, and a few tufts finding a hold
    for i in range(16):
        a = i / 16 * math.tau + p.r.random() * .3
        k = p.r.uniform(.45, .58)
        d = p.r.uniform(.04, .1)
        boulder(p, (math.cos(a) * k, -.01, math.sin(a) * k), (d * 1.3, d * .8, d * 1.1), seed * 31 + i, False, 1)
    for _ in range(9):
        a = p.r.random() * math.tau
        S.tuft(p, math.cos(a) * .5, math.sin(a) * .5, p.r.uniform(.07, .14), 7, (.55, .72, .28))
    return p


# ---------------------------------------------------------------- barriers
@piece('Concrete barriers')
def barriers(p, B):
    conc = (.9, .87, .8)
    for bi, (x0, x1, _, h, z0, z1) in enumerate(B):
        mid, w = (z0 + z1) / 2, (z1 - z0) / 2
        for i in range(2):
            a, b = x0 + (x1 - x0) * i / 2 + .025, x0 + (x1 - x0) * (i + 1) / 2 - .025
            prof = S.fillet([(mid - w, 0, .02), (mid + w, 0, .02), (mid + w, .15, .03), (mid + w * .44, .36, .08), (mid + w * .32, h, .04), (mid - w * .32, h, .04), (mid - w * .44, .36, .08), (mid - w, .15, .03)], 3)
            S.shell(p, prof, a, b, CONC, shade(conc, p.r.uniform(.9, 1.04)), r=.025, seg=2, axis='x', warp=S.dent(bi * 3 + i, .012, 5))
            # hazard stripes run diagonally across both sloping faces
            for side in (-1, 1):
                def at(u, t):
                    y = .42 + t * (h - .5)
                    zz = mid + side * (w * .44 - (y - .36) / (h - .36) * w * .12 + .004)
                    return Vector((u, y, zz))
                n = 6
                step = (b - a - .12) / n
                for k in range(n):
                    u = a + .06 + k * step
                    top = .48 if k % 2 == 0 else 0
                    col = (.93, .62, .05) if k % 2 == 0 else (.07, .07, .075)
                    p.add([at(u, .42), at(u + step * .99, .42), at(u + step * .99 + .09, .98), at(u + .09, .98)], [(0, 1, 2, 3) if side > 0 else (3, 2, 1, 0)], PAINT, col)
            for u in (a + .22, b - .22):
                p.tube([(u - .07, h - .02, mid), (u - .05, h + .06, mid), (u + .05, h + .06, mid), (u + .07, h - .02, mid)], .014, CONC, (.3, .16, .08), 6)
                S.puck(p, (u, .16, mid + w * .82), (0, .7, 1), .05, .012, PAINT, (.1, .09, .08), 12)
                S.puck(p, (u, .16, mid - w * .82), (0, .7, -1), .05, .012, PAINT, (.1, .09, .08), 12)
            # a warning lamp bolted to each block
            c = Vector(((a + b) / 2, h, mid))
            S.rbox(p, c.x - .09, c.x + .09, h - .01, h + .09, mid - .07, mid + .07, PAINT, (.1, .1, .11), r=.022)
            S.dome(p, (c.x, h + .09, mid), (0, 1, 0), .062, .075, PAINT + GLOW, (.95, .5, .05), 14)
            S.ring(p, (c.x, h + .095, mid), (0, 1, 0), .066, .008, METAL, S.STEEL, 16, 4)
        # where two blocks were hit: cracks, spalled corners and the steel inside
        cx = x0 + (x1 - x0) * .5
        for k in range(3):
            y = .28 + k * .2
            p.tube([(cx - .05, y, mid + w * .2), (cx + p.r.uniform(-.03, .12), y + .08, mid + p.r.uniform(-.1, .1)), (cx + .18, y + .05 + k * .03, mid)], .009, CONC, (.3, .17, .1), 4)
        for side in (-1, 1):
            z = mid + side * (w * .42)
            p.tube([(cx - .5, .66, z), (cx - .43, .58, z + side * .004), (cx - .46, .5, z + side * .03), (cx - .35, .44, z + side * .06)], .0028, FABRIC, S.BLACK, 3)
        for _ in range(16):
            x = p.r.uniform(x0 - .3, x1 + .3)
            d = p.r.uniform(.03, .11)
            boulder(p, (x, -.01, mid + p.r.choice((-1, 1)) * (w + p.r.uniform(.02, .34))), (d * 1.4, d * .8, d), int(p.r.random() * 900), False, 1, (.8, .77, .7))
        for _ in range(10):
            S.tuft(p, p.r.uniform(x0, x1), mid + p.r.choice((-1, 1)) * (w + .03), p.r.uniform(.07, .17), 7)
    # cones knocked over, and a tyre somebody left
    for x, z, yaw, lying in ((11.95, -34.3, 30, True), (8.3, -34.05, 0, False), (-5.7, -27.6, -70, True), (-9.25, -27.75, 0, False)):
        turn = rot('Y', yaw) @ rot('Z', -84) if lying else None
        base = Vector((x, .15 if lying else 0, z))

        def at(q):
            return base + (turn @ Vector(q) if turn else Vector(q))

        p.lathe([(.03, .66), (.05, .65), (.085, .47), (.105, .36), (.125, .25), (.145, .12), (.17, .045)], 18, PAINT, [(.95, .35, .04)] * 18 + [(.93, .92, .88)] * 18 + [(.95, .35, .04)] * 18 + [(.93, .92, .88)] * 18 + [(.95, .35, .04)] * 36 + [(.95, .35, .04)] * 2,
                at=base, rot=turn)
        S.rbox(p, -.21, .21, 0, .045, -.21, .21, FABRIC, (.05, .05, .055), r=.018, rot=turn, warp=lambda co: co + base)
    S.wheel(p, (-9.45, .13, -28.6), .36, .24, 'y', 'steel', (.5, .45, .38))


# -------------------------------------------------------------- billboards
@piece('Collapsed billboards')
def billboards(p, B):
    looks = (((.07, .42, .5), (.98, .74, .18), (.93, .3, .24)), ((.86, .33, .28), (.95, .9, .76), (.11, .2, .46)))
    steel, rust = (.3, .31, .33), (.3, .17, .09)
    for n, (x0, x1, _, h, z0, z1) in enumerate(B):
        sky, sun, band = looks[n % 2]
        mid, cx = (z0 + z1) / 2, (x0 + x1) / 2
        lean = rot('X', -7 if n else 7)
        pivot = Vector((cx, .7, mid))

        def on(dx, y, dz=0.):
            return pivot + lean @ Vector((dx, y - .7, dz))

        W = (x1 - x0) / 2 - .04
        front = 1
        # the face is separate sheets; one has torn loose
        cols = 4
        for i in range(cols):
            a, b = -W + 2 * W * i / cols + .012, -W + 2 * W * (i + 1) / cols - .012
            torn = i == (3 if n == 0 else 0)
            top = h - .1 - (.55 if torn else 0)
            S.rbox(p, -(b - a) / 2, (b - a) / 2, -(top - .74) / 2, (top - .74) / 2, -.03, .03, PAINT, shade(sky, p.r.uniform(.94, 1.05)), r=.008, rot=lean, warp=lambda co, a=a, b=b, top=top: co + on((a + b) / 2, (top + .74) / 2))
            if torn:
                corner = [on(a, top, .035), on(b, top + .12, .035), on((a + b) / 2 + .2, top - .12, .2), on(a + .1, top - .34, .34)]
                p.add(corner, [(0, 1, 2, 3)], PAINT, shade(sky, .85))
                p.add([on(a, top, -.032), on(b, top + .12, -.032), on(b, h - .1, -.032), on(a, h - .1, -.032)], [(0, 1, 2, 3)], TIMBER, (.55, .4, .24))
        # sun, rays and banners
        S.puck(p, on(-W * .52, 1.72, .034), lean @ Vector((0, 0, 1)), .36, .012, PAINT, sun, 30)
        for i in range(14):
            a = i / 14 * math.tau
            p.tube([on(-W * .52 + math.cos(a) * .42, 1.72 + math.sin(a) * .42, .042), on(-W * .52 + math.cos(a) * .55, 1.72 + math.sin(a) * .55, .042)], .014, PAINT, sun, 4)
        lines = (('NYE PARTY', 'TONIGHT', 'STRIKE 1000'), ('LAST NIGHT', 'ON EARTH', 'BE THERE'))[n % 2]
        for k, text in enumerate(lines):
            y = 2.02 - k * .36
            ww = .93 - k * .06
            S.rbox(p, -ww, ww, -.14, .14, -.006, .006, PAINT, band if k != 1 else sun, r=.004, rot=lean, warp=lambda co, y=y: co + on(W * .28, y, .038))
            details.word(p, text, on(W * .28, y, .045), lean @ Vector((1, 0, 0)), lean @ Vector((0, 1, 0)), .036 if len(text) < 11 else .031, (.97, .95, .88))
        # frame, catwalk and lamps
        for y in (.72, h - .07):
            p.tube([on(-W - .05, y, .02), on(W + .05, y, .02)], .045, METAL, steel, 8)
        for dx in (-W - .03, W + .03):
            p.tube([on(dx, .7, .02), on(dx, h - .07, .02)], .04, METAL, steel, 8)
        S.rbox(p, x0 + .05, x1 - .05, .62, .66, mid - .02, mid + .34, PAINT, rust, r=.008)
        for i in range(12):
            x = x0 + .2 + i * (x1 - x0 - .4) / 11
            S.bar(p, (x, .66, mid + .32), (x, .9 - (.16 if i > 8 else 0), mid + .34 + (.12 if i > 8 else 0)), .012, PAINT, rust, 5)
        p.tube([(x0 + .2, .9, mid + .34), (x0 + (x1 - x0) * .7, .9, mid + .34), (x1 - .2, .74, mid + .46)], .018, PAINT, rust, 6)
        for dx in (-W * .55, W * .5):
            p.tube([on(dx, h - .1, .0), on(dx, h + .08, .12), on(dx, h + .06, .32)], .018, PAINT, S.IRON, 6)
            p.lathe([(.025, .0), (.04, -.04), (.095, -.11), (.085, -.11), (0, -.07)], 14, PAINT, S.IRON, at=on(dx, h + .07, .34))
            S.dome(p, on(dx, h - .02, .34), (0, -1, 0), .045, .03, PAINT + GLOW, (1, .9, .6), 10)
        # lattice legs
        for x in (x0 + .45, x1 - .45):
            for dz in (-.3, -.04):
                S.bar(p, (x, 0, mid + dz), (x + .03, 1.9, mid - .1 + dz * .2), .042, METAL, steel, 8)
            for k in range(6):
                y = .12 + k * .28
                S.bar(p, (x, y, mid - .3 + .2 * y / 1.9), (x + .02, y + .28, mid - .05 - .05 * y / 1.9), .016, METAL, steel, 5)
                S.bar(p, (x, y, mid - .04 - .06 * y / 1.9), (x + .02, y, mid - .3 + .2 * y / 1.9), .016, METAL, steel, 5)
            S.rbox(p, x - .2, x + .2, 0, .1, mid - .42, mid + .06, CONC, (.8, .77, .7), r=.025)
            S.bolts(p, [(x + dx, .1, mid - .18 + dz) for dx in (-.13, .13) for dz in (-.17, .17)], (0, 1, 0), .024, rust)
        # what came down with it
        for k in range(9):
            u = x0 + .1 + p.r.random() * (x1 - x0 - .8)
            L = p.r.uniform(.45, 1.0)
            S.rbox(p, -L / 2, L / 2, -.028, .028, -.06, .06, TIMBER, shade((.66, .48, .28), p.r.uniform(.6, 1.1)), r=.01, rot=rot('Y', p.r.uniform(-60, 60)) @ rot('Z', p.r.uniform(-16, 16)),
                   warp=lambda co, u=u, k=k, L=L: co + Vector((u + L / 2, .08 + (k % 3) * .06, mid + .12 + (k % 4) * .09)))
        for _ in range(24):
            boulder(p, (p.r.uniform(x0, x1), -.02, mid + p.r.uniform(-.55, .6)), (p.r.uniform(.06, .17), p.r.uniform(.04, .1), p.r.uniform(.06, .15)), int(p.r.random() * 900), False, 1, (.75, .7, .62))
        details.litter(p, x0 - .4, x1 + .4, mid + .3, mid + 1.3, 50, .06, [sky, sun, band, (.94, .92, .86)])
        for _ in range(26):
            S.tuft(p, p.r.uniform(x0 - .3, x1 + .3), mid + p.r.uniform(-.55, -.05), p.r.uniform(.1, .26), 8)
        p.tube([on(W - .1, h - .2, -.05), (x1 + .1, 1.2, mid - .3), (x1 - .2, .04, mid - .1), (x1 - .9, .03, mid + .5)], .012, FABRIC, S.BLACK, 5)


# --------------------------------------------------------------- lamp post
@piece('Fallen lamp post')
def lamp_post(p, B):
    x0, x1, _, h, z0, z1 = B[0]
    mid, iron, green = (z0 + z1) / 2, (.11, .13, .13), (.13, .17, .16)
    rust = (.3, .16, .08)
    # the footing, its bolts and the torn stump
    S.rbox(p, x0 - .05, x0 + .5, 0, .13, mid - .27, mid + .27, CONC, (.8, .76, .68), r=.035)
    p.lathe([(.2, .12), (.2, .17), (.15, .2), (.145, .36), (.13, .4)], 16, PAINT, iron, at=(x0 + .2, 0, mid))
    for i in range(16):
        a = i / 16 * math.tau
        u, v = x0 + .2 + math.cos(a) * .13, mid + math.sin(a) * .13
        p.add([(u, .39, v), (x0 + .2 + math.cos(a + .4) * .13, .39, mid + math.sin(a + .4) * .13), (x0 + .2 + math.cos(a + .2) * .14, .43 + p.r.random() * .13, mid + math.sin(a + .2) * .14)], [(0, 1, 2)], PAINT, rust)
    S.bolts(p, [(x0 + .2 + math.cos(a) * .17, .17, mid + math.sin(a) * .17) for a in (i / 4 * math.tau + .78 for i in range(4))], (0, 1, 0), .028, rust)
    for i in range(4):
        p.tube([(x0 + .2, .2, mid), (x0 + .3 + i * .02, .42 + i * .05, mid - .06 + i * .04), (x0 + .46 + i * .05, .22 + i * .02, mid - .1 + i * .07)], .011, FABRIC, ((.55, .04, .03), (.05, .15, .5), (.85, .7, .05), S.BLACK)[i], 5)
    # the shaft: a fluted foot, collars, a long taper and a swan neck
    a, b = Vector((x0 + .55, .16, mid)), Vector((x1 - 1.15, .15, mid))
    p.tube([a, a.lerp(b, .5) + Vector((0, -.005, .015)), b], lambda t: .125 - .055 * t, PAINT, green, 14)
    for i in range(10):
        an = i / 10 * math.tau
        p.tube([a + Vector((0, math.cos(an) * .128, math.sin(an) * .128)), a + Vector((.9, math.cos(an) * .116, math.sin(an) * .116))], .016, PAINT, green, 5)
    for x, r in ((x0 + .56, .145), (x0 + 1.45, .135), (x0 + 3.4, .11), (x1 - 2.1, .095), (x1 - 1.18, .085)):
        S.ring(p, (x, .155, mid), (1, 0, 0), r, .024, METAL, (.5, .38, .18), 20, 6)
    S.rbox(p, x0 + 2.2, x0 + 2.55, .26, .275, mid - .05, mid + .05, PAINT, iron, r=.006)
    S.bolts(p, [(x0 + 2.24, .28, mid), (x0 + 2.51, .28, mid)], (0, 1, 0), .012)
    neck = [b, b + Vector((.34, .0, .03)), b + Vector((.62, .03, .07)), b + Vector((.76, .08, .1))]
    p.tube(neck, .045, PAINT, green, 10)
    p.tube([b + Vector((-.2, .0, .06)), b + Vector((.12, .01, .2)), b + Vector((.3, .01, .14)), b + Vector((.22, .01, .06))], .016, PAINT, iron, 7)
    # the lantern, on its side, half its glass gone
    c = Vector((x1 - .36, .22, mid + .1))
    turn = rot('Z', -82)
    axis = turn @ Vector((0, 1, 0))
    m = S.turn_to(axis)
    lo, hi = [], []
    for i in range(6):
        an = i / 6 * math.tau
        radial = m @ Vector((math.cos(an), 0, math.sin(an)))
        lo.append(c - axis * .19 + radial * .105)
        hi.append(c + axis * .14 + radial * .175)
    for i in range(6):
        j = (i + 1) % 6
        S.bar(p, lo[i], hi[i], .014, PAINT, iron, 6)
        S.bar(p, lo[i], lo[j], .014, PAINT, iron, 6)
        S.bar(p, hi[i], hi[j], .018, PAINT, iron, 6)
        if i % 3 != 1:
            p.add([lo[i], lo[j], hi[j], hi[i]], [(0, 1, 2, 3)], GLASSY, (.55, .5, .32))
    p.lathe([(.2, 0), (.19, .03), (.09, .1), (.05, .12), (.07, .15), (0, .19)], 6, PAINT, green, at=c + axis * .14, rot=turn)
    p.lathe([(.02, -.09), (.07, -.05), (.105, 0)], 6, PAINT, green, at=c - axis * .19, rot=turn)
    S.dome(p, c - axis * .02, axis, .05, .09, PAINT + GLOW, (1, .82, .45), 10)
    S.glass_litter(p, x1 - .7, x1 + .5, mid - .45, mid + .5, 60)
    p.tube([(x1 - .2, .12, mid + .12), (x1 + .05, .03, mid + .34), (x1 + .34, .02, mid + .3)], .01, FABRIC, S.BLACK, 5)
    for _ in range(20):
        boulder(p, (x0 + p.r.uniform(-.45, .9), -.02, mid + p.r.uniform(-.45, .45)), (p.r.uniform(.05, .13), p.r.uniform(.03, .08), p.r.uniform(.05, .11)), int(p.r.random() * 900), False, 1, (.8, .76, .68))


# ----------------------------------------------------------- bins and crates
def wheelie(p, x, z, col, yaw=0, lid=0):
    """A wheeled bin: tapered, ribbed, with a hinged lid."""
    turn = rot('Y', yaw)

    def put(co):
        return Vector((x, 0, z)) + turn @ co

    S.shell(p, [(-.28, .09), (.28, .09), (.35, 1.04), (-.35, 1.04)], -.32, .32, PAINT, col, r=.055, seg=3, warp=lambda co: put(Vector((co.x, co.y, co.z * (.86 + .14 * co.y / 1.04)))))
    for dx in (-.16, 0, .16):
        p.tube([put(Vector((dx * .84, .2, .285))), put(Vector((dx, .9, .324)))], .016, PAINT, shade(col, .9), 5)
    S.rbox(p, -.375, .375, 1.03, 1.1, -.35, .35, PAINT, shade(col, 1.1), r=.028, rot=rot('X', -lid) if lid else None, warp=lambda co: put(co + Vector((0, lid * .006, 0))))
    p.tube([put(Vector((-.3, 1.07, -.36))), put(Vector((-.3, 1.1, -.42))), put(Vector((.3, 1.1, -.42))), put(Vector((.3, 1.07, -.36)))], .022, PAINT, shade(col, .8), 7)
    for dx in (-.33, .33):
        c = put(Vector((dx, .11, -.26)))
        n = turn @ Vector((1 if dx > 0 else -1, 0, 0))
        S.puck(p, c, n, .11, .07, FABRIC, S.RUBBER, 16)
        S.puck(p, c + n * .07, n, .045, .012, METAL, S.STEEL, 10)
    S.rbox(p, -.13, .13, .55, .72, .3, .315, PAINT, (.9, .88, .8), r=.006, warp=put)


def bin_bag(p, x, z, r, seed):
    bm = bmesh.new()
    bmesh.ops.create_icosphere(bm, subdivisions=3, radius=1)
    off = Vector((seed, seed * 1.7, seed * .9))
    for v in bm.verts:
        d = v.co.copy()
        k = 1 + noise.noise(d * 2.2 + off) * .26 + abs(noise.noise(d * 6 + off)) * .14
        q = d * r * k
        if q.y < -r * .45:
            q.y = -r * .45
            q.x *= 1.12
            q.z *= 1.12
        if d.y > .72:
            q.x *= .45
            q.z *= .45
            q.y += (d.y - .72) * r * .9
        v.co = Vector((x, r * .45, z)) + q
    S.finish_bm(p, bm, PAINT, (.022, .024, .03))
    top = Vector((x, r * 1.55, z))
    for a in (0, 2.4, 4.4):
        p.tube([top, top + Vector((math.cos(a) * .06, .09, math.sin(a) * .06))], lambda t: .02 - .016 * t, PAINT, (.025, .027, .035), 5)


def slat_crate(p, x0, x1, y0, y1, z0, z1, col=(.7, .52, .3), yaw=0):
    """A crate you can see into: corner posts and gapped boards."""
    c = Vector(((x0 + x1) / 2, 0, (z0 + z1) / 2))
    turn = rot('Y', yaw)
    w, d, t = (x1 - x0) / 2, (z1 - z0) / 2, .022

    def plank(a0, a1, b0, b1, c0, c1, tone):
        S.rbox(p, a0, a1, b0, b1, c0, c1, TIMBER, tone, r=.006, seg=1, warp=lambda co: c + turn @ (co))

    for sx in (-w + .032, w - .032):
        for sz in (-d + .032, d - .032):
            plank(sx - .032, sx + .032, y0, y1, sz - .032, sz + .032, shade(col, .8))
    n = 4
    hh = (y1 - y0) / n
    for i in range(n):
        lo, hi = y0 + i * hh + .012, y0 + (i + 1) * hh - .012
        for sz in (-d, d - t):
            plank(-w, w, lo, hi, sz, sz + t, shade(col, p.r.uniform(.85, 1.12)))
        for sx in (-w, w - t):
            plank(sx, sx + t, lo, hi, -d + t, d - t, shade(col, p.r.uniform(.85, 1.12)))
    for i in range(4):
        a = -d + i * d / 2
        plank(-w, w, y1 - t, y1, a + .012, a + d / 2 - .012, shade(col, p.r.uniform(.9, 1.15)))
    plank(-w + .05, w - .05, y0, y0 + .02, -d + .05, d - .05, shade(col, .5))


@piece('Bins and crate stacks')
def bins(p, B):
    for n, (x0, x1, _, h, z0, z1) in enumerate(B):
        zm = (z0 + z1) / 2
        side = -1 if n else 1
        cx = x0 + .4 if side > 0 else x1 - .4
        wheelie(p, cx, zm - .08, (.12, .27, .2) if n == 0 else (.1, .2, .34), 6 * side, 16 if n else 0)
        a = x1 - .7 if side > 0 else x0
        slat_crate(p, a, a + .7, 0, .5, z0 + .05, z0 + .85, (.72, .54, .3))
        slat_crate(p, a + .02, a + .7, .5, .96, z0 + .08, z0 + .84, (.66, .48, .26), 5)
        slat_crate(p, a + .06, a + .66, .96, h, z0 + .14, z0 + .74, (.75, .57, .33), -9)
        for i in range(9):  # produce in the top one
            q = (a + .16 + p.r.random() * .4, h - .09, z0 + .24 + p.r.random() * .4)
            col = ((.45, .62, .1), (.85, .12, .06), (.95, .5, .05))[i % 3]
            S.dome(p, q, (0, 1, 0), .055, .055, PAINT, col, 8)
        bin_bag(p, a + .2, z1 - .22, .25, 3 + n)
        bin_bag(p, a + .62, z1 - .28, .2, 7 + n)
        # flattened and soggy cardboard, pizza boxes, cans and bottles
        for k in range(3):
            S.rbox(p, -.3, .3, -.012, .012, -.2, .2, FABRIC, shade((.6, .45, .26), .9 + k * .08), r=.004, rot=rot('Y', 17 * k - 12), warp=lambda co, k=k: co + Vector((cx + .1 * side, .016 + k * .025, z1 + .18 - k * .02)))
        details.word(p, 'PIZZA', (cx + .08 * side, .082, z1 + .14), (1, 0, 0), (0, 0, -1), .02, (.6, .08, .05))
        for i in range(9):
            details.can(p, p.r.uniform(x0 - .2, x1 + .2), z1 + p.r.uniform(-.05, .42), p.r.uniform(0, 3), ((.7, .08, .06), (.1, .3, .6), (.75, .76, .78))[i % 3])
        for i in range(6):
            details.lying_bottle(p, p.r.uniform(x0 - .2, x1 + .2), .0, z1 + p.r.uniform(.0, .5), p.r.uniform(0, 360), ((.1, .3, .12), (.35, .18, .05))[i % 2])
        details.litter(p, x0 - .5, x1 + .5, z0 - .3, z1 + .7, 46, .05, [(.9, .88, .82), (.6, .45, .26), (.75, .2, .15), (.2, .2, .22)])
        details.puddle(p, cx, z1 + .05, .45, .28, (.02, .022, .02), .006)


# ----------------------------------------------------- what fell off the house
def brick(p, c, yaw, pitch=0, col=None, L=.23, H=.078, W=.11):
    col = col or shade((.66, .29, .18), p.r.uniform(.7, 1.25))
    turn = rot('Y', yaw) @ rot('Z', pitch)
    S.rbox(p, -L / 2, L / 2, -H / 2, H / 2, -W / 2, W / 2, CONC, col, r=.007, seg=1, rot=turn, warp=lambda co: co + Vector(c))


def tile(p, a, along, across, w=.19, L=.3, col=None):
    """One curved clay tile: `a` is its upper end, `along` runs down the roof."""
    col = col or shade((.72, .3, .17), p.r.uniform(.72, 1.22))
    a, u, v = Vector(a), Vector(along).normalized(), Vector(across).normalized()
    n = v.cross(u).normalized()
    if n.y < 0:
        n = -n
    rows = []
    for t, lift in ((0, .006), (1, .026)):
        rows.append([a + u * L * t + v * (w * (k / 4 - .5)) + n * (lift + math.sin(k / 4 * math.pi) * .04) for k in range(5)])
    S.loft(p, rows, TILE, col, caps=False, closed=False)
    p.add([rows[1][k] for k in range(5)] + [rows[1][k] - n * .022 for k in range(4, -1, -1)], [(0, 1, 2, 3, 4, 5, 6, 7, 8, 9)], TILE, shade(col, .65))


def splinters(p, at, out, n, col, L=.3, spread=.08):
    at, o = Vector(at), Vector(out).normalized()
    u = o.cross(Vector((0, 1, 0)) if abs(o.y) < .9 else Vector((1, 0, 0))).normalized()
    w = o.cross(u)
    for _ in range(n):
        q = at + u * p.r.uniform(-spread, spread) + w * p.r.uniform(-spread, spread)
        tip = q + o * L * p.r.uniform(.3, 1.2) + u * p.r.uniform(-.04, .04) + w * p.r.uniform(-.04, .04)
        k = p.r.uniform(.012, .03)
        tone = shade(col, p.r.uniform(.8, 1.35))
        p.add([q - u * k, q + u * k, q + w * k, tip], [(0, 1, 3), (1, 2, 3), (2, 0, 3)], TIMBER, tone)


@piece('Slab of mansion roof')
def roof_slab(p, B):
    x0, x1, _, h, z0, z1 = B[0]
    wood, stone = (.46, .3, .18), (.93, .87, .74)
    lo, hi = Vector((0, .42, z1 + .02)), Vector((0, h - .08, z0 + .08))
    down = (lo - hi).normalized()
    up_n = Vector((1, 0, 0)).cross(down).normalized()
    if up_n.y < 0:
        up_n = -up_n
    # rafters, then battens, then what tiles stayed on
    for i in range(6):
        x = x0 + .18 + i * (x1 - x0 - .36) / 5
        a, b = Vector((x, hi.y, hi.z)) - up_n * .13, Vector((x, lo.y, lo.z)) - up_n * .13
        p.tube([a - down * p.r.uniform(.02, .16), b + down * p.r.uniform(.0, .1)], .06, TIMBER, wood, 4)
        splinters(p, a - down * .1, -down, 5, wood, .2, .04)
        splinters(p, b + down * .05, down, 4, wood, .16, .04)
    L = (lo - hi).length
    for k in range(9):
        q = hi + down * (.06 + k * L / 9) - up_n * .048
        S.bar(p, (x0 + .08, q.y, q.z), (x1 - .08 - p.r.random() * .2, q.y, q.z), .026, TIMBER, shade(wood, 1.3), 4)
    cols = int((x1 - x0 - .1) / .2)
    for k in range(7):
        for i in range(cols):
            broke = noise.noise(Vector((i * .41, k * .53, 3.1))) > .22 or (i > cols - 4 and k < 2)
            if broke:
                continue
            x = x0 + .15 + i * (x1 - x0 - .3) / (cols - 1) + (k % 2) * .05
            a = hi + down * (k * L / 7.4)
            tile(p, (x, a.y, a.z), down, (1, 0, 0), .2, .3)
    p.tube([(x0 + .05, hi.y + .06, hi.z - .02), (x1 - .3, hi.y + .06, hi.z - .02)], .06, PAINT + SHINY + TURN, (.3, .31, .33), 8)
    p.tube([(x0 + .02, lo.y - .09, lo.z + .06), (x1 - .9, lo.y - .09, lo.z + .06), (x1 - .2, lo.y - .3, lo.z + .14)], .065, CONC, (.35, .2, .1), 10)
    # it rests on a tumble of cornice and masonry
    for i, (x, z, sx, sy, sz) in enumerate(((x0 + .55, z0 + .42, .85, .9, .72), (x0 + 1.75, z0 + .45, .7, .72, .66), (x1 - .7, z0 + .4, .95, .95, .7), (x1 - .5, z1 - .55, .6, .42, .6), (x0 + .5, z1 - .4, .5, .36, .5))):
        boulder(p, (x, -.03, z), (sx, min(sy, h - .42), sz), 200 + i, False, 3, stone)
    S.rbox(p, -.55, .55, -.09, .09, -.14, .14, MARBLE, stone, r=.02, rot=rot('Y', 24) @ rot('Z', 9), warp=lambda co: co + Vector((x0 + 1.1, .16, z1 + .1)))
    for i in range(9):
        S.rbox(p, -.04, .04, -.045, .045, -.03, .03, MARBLE, stone, r=.008, rot=rot('Y', 24) @ rot('Z', 9), warp=lambda co, i=i: co + Vector((x0 + .66 + i * .11, .06 + i * .017, z1 + .25 - i * .05)))
    for _ in range(46):
        brick(p, (p.r.uniform(x0 - .3, x1 + .4), .035, p.r.uniform(z1 - .2, z1 + .7)), p.r.uniform(0, 180), p.r.uniform(-12, 12))
    for _ in range(40):
        x, z = p.r.uniform(x0 - .4, x1 + .5), p.r.uniform(z1 - .1, z1 + .9)
        a = Vector((math.cos(p.r.random() * 6), 0, math.sin(p.r.random() * 6)))
        tile(p, (x, .002, z), a, (-a.z, 0, a.x), .13, p.r.uniform(.08, .2))
    for i in range(22):
        boulder(p, (p.r.uniform(x0 - .4, x1 + .4), -.02, p.r.uniform(z0, z1 + .8)), (p.r.uniform(.07, .22), p.r.uniform(.05, .13), p.r.uniform(.07, .2)), 300 + i, False, 1, stone)
    # the weathervane it brought with it
    root = Vector((x1 - .55, .06, z1 + .45))
    tip = root + Vector((-.95, .1, .28))
    S.bar(p, root, tip, .022, PAINT, S.IRON, 8)
    p.tube([tip + Vector((-.08, 0, -.2)), tip + Vector((.08, 0, .2))], .012, METAL, (.7, .52, .2), 6)
    p.add([tip + Vector((-.08, .005, -.2)), tip + Vector((-.2, .005, -.22)), tip + Vector((-.08, .005, -.32))], [(0, 1, 2)], PAINT + SHINY + TURN, (.7, .52, .2), up=True)


@piece('Fallen chimney')
def chimney(p, B):
    x0, x1, _, h, z0, z1 = B[0]
    zm = (z0 + z1) / 2
    mortar, stone = (.78, .72, .62), (.93, .87, .74)
    BL, BH, BW = .235, .086, .115
    sections = ((x0 + .06, x0 + 1.22, h - .03, 0, 0), (x0 + 1.34, x0 + 2.3, h - .14, 3, .02), (x0 + 2.42, x1 - .1, h - .3, -5, -.05))
    for s, (a, b, top, yaw, shift) in enumerate(sections):
        c = Vector(((a + b) / 2, 0, zm + shift))
        turn = rot('Y', yaw)

        def put(co, c=c, turn=turn):
            return c + turn @ co

        hw, hl = (z1 - z0) / 2 - .09, (b - a) / 2
        S.rbox(p, -hl + .05, hl - .05, .02, top - .05, -hw + .045, hw - .045, CONC, mortar, r=.03, warp=put)
        rows = int(top / BH)
        for j in range(rows):
            y = j * BH + BH / 2
            stag = (j % 2) * BL / 2
            for side in (-hw, hw):
                x = -hl + stag
                while x < hl - .04:
                    w = min(BL - .014, hl - x)
                    ragged = (abs(x + w / 2) > hl - .16 and p.r.random() < .42) or p.r.random() < .025
                    if not ragged:
                        S.rbox(p, x, x + w, y - BH / 2 + .007, y + BH / 2 - .007, side - .05, side + .05, CONC, shade((.66, .29, .18), p.r.uniform(.68, 1.26)) if p.r.random() > .12 else (.34, .17, .13), r=.006, seg=1, warp=put)
                    x += BL
            for end in (-hl, hl):
                z = -hw + .1 + ((j + 1) % 2) * BL / 2
                while z < hw - .12:
                    if p.r.random() > .22:
                        S.rbox(p, end - .05, end + .05, y - BH / 2 + .007, y + BH / 2 - .007, z, min(z + BL - .014, hw - .05), CONC, shade((.6, .26, .17), p.r.uniform(.7, 1.2)), r=.006, seg=1, warp=put)
                    z += BL
        nx, nz = int((b - a) / BL), int(2 * hw / BW)
        for i in range(nx):
            for k in range(nz):
                if p.r.random() < .12:
                    continue
                x = -hl + i * (2 * hl) / nx + .006
                z = -hw + k * (2 * hw) / nz + .006
                S.rbox(p, x, x + 2 * hl / nx - .012, rows * BH - .03, rows * BH + .012 + p.r.random() * .012, z, z + 2 * hw / nz - .012, CONC, shade((.55, .24, .15), p.r.uniform(.6, 1.2)), r=.006, seg=1, warp=put)
    # stone cap and the pots, one still attached
    S.rbox(p, x0 - .06, x0 + .14, .0, h + .02, z0 - .02, z1 + .02, MARBLE, stone, r=.035, seg=3)
    S.rbox(p, x0 + .1, x0 + .2, .05, h - .05, z0 + .03, z1 - .03, MARBLE, shade(stone, .9), r=.02)
    clay = (.74, .36, .2)
    for z, broke in ((zm - .26, False), (zm + .28, True)):
        L = .24 if broke else .52
        c = Vector((x1 - .12, .58 if not broke else .4, z))
        p.lathe([(.15, 0), (.17, .04), (.14, .08), (.12, L * .8), (.15, L * .86), (.15, L), (.11, L), (.1, .04), (0, .04)], 18, CONC, clay, at=c, rot=rot('Z', -90))
        p.lathe([(0, .02), (.098, .02), (.1, .05), (0, .05)], 18, FABRIC, (.02, .014, .012), at=c + Vector((.02, 0, 0)), rot=rot('Z', -90))
    for i in range(7):
        a = p.r.random() * 6
        q = Vector((x1 + p.r.uniform(.0, .55), .012, zm + p.r.uniform(-.5, .55)))
        p.add([q, q + Vector((math.cos(a) * .12, .03, math.sin(a) * .12)), q + Vector((math.cos(a + 1.3) * .1, .008, math.sin(a + 1.3) * .1))], [(0, 1, 2)], CONC, shade(clay, .9))
    for _ in range(130):
        x, z = p.r.uniform(x0 - .3, x1 + .6), zm + p.r.choice((-1, 1)) * p.r.uniform(.55, 1.15)
        brick(p, (x, .04 + (p.r.random() < .15) * .07, z), p.r.uniform(0, 180), p.r.uniform(-10, 10))
    for i in range(40):
        boulder(p, (p.r.uniform(x0 - .3, x1 + .7), -.02, zm + p.r.uniform(-1.1, 1.1)), (p.r.uniform(.05, .18), p.r.uniform(.04, .1), p.r.uniform(.05, .16)), 400 + i, False, 1, mortar)
    details.puddle(p, x1 - .1, zm, .8, .75, (.05, .04, .035), .005)


@piece('Torn roof truss')
def truss(p, B):
    left, span, right = B
    x0, x1, z0, z1 = left[0], right[1], left[4], left[5]
    top, gap = left[3], span[2]
    wood, iron = (.5, .32, .18), (.16, .17, .19)

    def beam(a, b, w=.16, d=.16, col=wood, broken=()):
        a, b = Vector(a), Vector(b)
        u = (b - a).normalized()
        side = u.cross(Vector((0, 0, 1))).normalized() if abs(u.z) < .9 else Vector((1, 0, 0))
        thick = side.cross(u).normalized()
        L = (b - a).length
        m = Matrix((u, side, thick)).transposed()
        S.rbox(p, -L / 2, L / 2, -w / 2, w / 2, -d / 2, d / 2, TIMBER, shade(col, p.r.uniform(.85, 1.15)), r=.016, rot=m, warp=lambda co: co + (a + b) / 2)
        for k, end, out in ((0, a, -u), (1, b, u)):
            if k in broken:
                splinters(p, end, out, 9, col, .34, min(w, d) * .4)

    zf, zb = z1 - .12, z0 + .12
    for z in (zf, zb):
        front = 1 if z == zf else -1
        for x in (x0 + .2, x1 - .2):
            beam((x, 0, z), (x, top - .06, z), .2, .18)
        beam((x0 - .0, top - .1, z), (x1 + .0, top - .1, z), .18, .17, broken=(1,) if front > 0 else (0,))
        beam((x0 + .06, gap + .12, z), (x1 - .06, gap + .12, z), .17, .15, broken=(0,) if front > 0 else ())
        xs = [x0 + .3 + i * (x1 - x0 - .6) / 4 for i in range(5)]
        for i in range(4):
            a, b = xs[i], xs[i + 1]
            lo, hi = gap + .2, top - .2
            beam((a, lo if i % 2 == 0 else hi, z), (b, hi if i % 2 == 0 else lo, z), .11, .1, shade(wood, .9))
        for i in range(1, 4):
            beam((xs[i], gap + .2, z), (xs[i], top - .2, z), .09, .09, shade(wood, .85))
        # iron straps, peg heads and square bolts
        for x in (x0 + .2, x1 - .2):
            for y in (top - .12, gap + .12):
                S.rbox(p, x - .14, x + .14, y - .1, y + .1, z + front * .085 - .012, z + front * .085 + .012, PAINT, iron, r=.008)
                S.bolts(p, [(x + dx, y + dy, z + front * .098) for dx in (-.09, .09) for dy in (-.06, .06)], (0, 0, front), .022)
        for i in range(1, 4):
            S.bolts(p, [(xs[i], gap + .2, z + front * .065), (xs[i], top - .2, z + front * .065)], (0, 0, front), .02)
    for x in (x0 + .5, (x0 + x1) / 2, x1 - .5):
        beam((x, top - .02, zb - .08), (x, top - .02, zf + .16), .09, .11, broken=(1,))
    # battens, lath and the last of the tiles
    for k in range(3):
        z = zb + .1 + k * (zf - zb - .2) / 2
        beam((x0 + .1 + p.r.random() * .3, top + .03, z), (x1 - .2 - p.r.random() * .5, top + .04, z), .03, .06, shade(wood, 1.35), (0, 1))
    for i in range(int((x1 - x0) / .21)):
        x = x0 + .2 + i * .21
        for k in range(3):
            if noise.noise(Vector((i * .5, k * .9, 7))) > .05:
                continue
            tile(p, (x, top + .05, zb + .06 + k * .24), (0, -.05, 1), (1, 0, 0), .2, .3)
    for i in range(9):
        y = gap + .3 + i * .075
        a = x0 + .9 + p.r.random() * .3
        S.bar(p, (a, y, zb - .03), (a + p.r.uniform(.6, 1.4), y + p.r.uniform(-.02, .02), zb - .03), .016, TIMBER, (.72, .55, .34), 4)
    S.rbox(p, x0 + 1.0, x0 + 1.9, gap + .28, gap + .78, zb - .08, zb - .045, STUCCO, (.95, .9, .8), r=.008, warp=S.dent(31, .03, 4))
    p.tube([(x0 + 1.4, top - .1, zf), (x0 + 1.55, gap + .4, zf + .12), (x0 + 1.5, gap - .1, zf + .08), (x0 + 1.62, gap - .34, zf + .14)], .018, FABRIC, S.BLACK, 6)
    for k in range(3):
        p.tube([(x0 + 1.62, gap - .34, zf + .14), (x0 + 1.6 + k * .05, gap - .44, zf + .12 + k * .03)], .006, PAINT, ((.7, .1, .05), (.9, .75, .1), (.2, .4, .8))[k], 4)
    for x in (x0 + .2, x1 - .2):
        for i in range(14):
            boulder(p, (x + p.r.uniform(-.45, .45), -.02, (z0 + z1) / 2 + p.r.uniform(-.7, .7)), (p.r.uniform(.07, .2), p.r.uniform(.05, .12), p.r.uniform(.07, .18)), 500 + i, False, 1, (.92, .86, .74))
        for _ in range(12):
            brick(p, (x + p.r.uniform(-.5, .5), .035, (z0 + z1) / 2 + p.r.uniform(-.7, .7)), p.r.uniform(0, 180))
    for _ in range(30):
        x, z = p.r.uniform(x0, x1), p.r.uniform(z0 - .3, z1 + .4)
        a = Vector((math.cos(p.r.random() * 6), 0, math.sin(p.r.random() * 6)))
        tile(p, (x, .002, z), a, (-a.z, 0, a.x), .13, p.r.uniform(.08, .2))
    for _ in range(60):
        x, z, a = p.r.uniform(x0 - .2, x1 + .2), p.r.uniform(z0 - .4, z1 + .5), p.r.random() * 6
        splinters(p, (x, .02, z), (math.cos(a), .02, math.sin(a)), 1, wood, .2, 0)


# ------------------------------------------------------------ crater rubble
@piece('Crater rubble')
def crater_rubble(p, B):
    """What came through two floors: masonry, joists, bent steel and a bath tap or two."""
    stone, plaster, wood = (.9, .84, .72), (.93, .86, .74), (.45, .3, .18)
    for n, (x0, x1, base, top, z0, z1) in enumerate(B):
        cx, cz = (x0 + x1) / 2, (z0 + z1) / 2
        # the heap itself, big lumps low and smaller ones on top
        for i, (dx, dz, y, sx, sy, sz) in enumerate(((-.36, -.28, 0, .92, .78, .84), (.38, .2, 0, .9, .7, .92), (-.2, .38, 0, .8, .56, .66), (.34, -.38, 0, .72, .62, .66), (-.04, .0, .52, .9, .62, .8), (.3, .12, .72, .62, .5, .58), (-.34, -.12, .84, .56, .44, .52))):
            boulder(p, (cx + dx * (-1 if n else 1), base + y - .03, cz + dz), (sx, sy, sz), 600 + i + n * 20, False, 3, (.86, .8, .7))
        # a piece of wall with its paint and skirting still on
        turn = rot('Y', 28 if n else -24) @ rot('X', -22) @ rot('Z', 11)
        c = Vector((cx + (.16 if n else -.16), base + .7, z1 - .24))
        outline = [(-.6, -.42), (.55, -.46), (.62, .05), (.36, .14), (.42, .4), (.02, .34), (-.2, .5), (-.55, .3), (-.48, .02)]
        S.shell(p, outline, -.085, .085, STUCCO, plaster, r=.014, seg=1, warp=lambda co: c + turn @ co)
        S.rbox(p, -.58, .53, -.42, -.3, .08, .11, TIMBER, (.86, .82, .72), r=.008, rot=turn, warp=lambda co: co + c)
        for k in range(14):  # brick showing along the broken edge
            a, b = outline[2 + k % 7], outline[(3 + k % 7) % len(outline)]
            t = p.r.random()
            q = c + turn @ Vector((a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t - .02, -.02))
            brick(p, q, p.r.uniform(-30, 30), p.r.uniform(-30, 30), L=.16, H=.065, W=.09)
        # joists snapped and leaning, steel bent out of the concrete
        for k, (dx, dz, yaw, pitch, L) in enumerate(((-.3, .2, 30, 34, 1.3), (.25, -.3, -58, 24, 1.15), (.0, .35, 6, -14, 1.2))):
            turn = rot('Y', yaw) @ rot('Z', pitch)
            mid = Vector((cx + dx, base + .62 + k * .2, cz + dz))
            S.rbox(p, -L / 2, L / 2, -.075, .075, -.055, .055, TIMBER, shade(wood, p.r.uniform(.8, 1.25)), r=.012, rot=turn, warp=lambda co, mid=mid: co + mid)
            for end in (-1, 1):
                splinters(p, mid + turn @ Vector((end * L / 2, 0, 0)), turn @ Vector((end, 0, 0)), 7, wood, .24, .05)
        for k in range(8):
            a = p.r.random() * math.tau
            root = Vector((cx + math.cos(a) * .42, base + p.r.uniform(.45, .95), cz + math.sin(a) * .42))
            mid = root + Vector((math.cos(a) * .2, p.r.uniform(.08, .3), math.sin(a) * .2))
            end = mid + Vector((math.cos(a + .9) * .2, p.r.uniform(-.14, .12), math.sin(a + .9) * .2))
            tube = [root, mid, end]
            p.tube(tube, .012, CONC, (.34, .18, .09), 5)
        # a torn pipe and cables from the floor above
        p.tube([(x0 + .2, base + .5, cz), (cx - .1, base + 1.2, cz - .18), (cx + .34, base + 1.28, cz - .3), (cx + .4, base + 1.02, cz - .42)], .045, METAL, (.62, .42, .22), 10)
        S.ring(p, (cx + .4, base + 1.02, cz - .42), (.1, -1, -.3), .05, .014, METAL, (.62, .42, .22), 14, 5)
        for k, col in enumerate(((.55, .04, .03), (.04, .1, .4), S.BLACK)):
            p.tube([(cx + .1, base + 1.05, cz + k * .05), (x1 - .1, base + 1.0 - k * .08, cz + .3), (x1 + .1, base + .3, cz + .34 + k * .06), (x1 + .5, base + .02, cz + .2 + k * .18)], .01, FABRIC, col, 5)
        # bricks, tiles, splinters and grit round the foot
        for _ in range(70):
            a, d = p.r.random() * math.tau, p.r.uniform(.6, 1.5)
            brick(p, (cx + math.cos(a) * d * .95, base + .035 + (p.r.random() < .12) * .07, cz + math.sin(a) * d), p.r.uniform(0, 180), p.r.uniform(-14, 14))
        for _ in range(30):
            x, z = cx + p.r.gauss(0, .8), cz + p.r.gauss(0, .8)
            a = Vector((math.cos(p.r.random() * 6), 0, math.sin(p.r.random() * 6)))
            tile(p, (x, base + .002, z), a, (-a.z, 0, a.x), .13, p.r.uniform(.08, .2))
        for i in range(46):
            a, d = p.r.random() * math.tau, p.r.uniform(.55, 1.7)
            boulder(p, (cx + math.cos(a) * d, base - .02, cz + math.sin(a) * d), (p.r.uniform(.05, .16), p.r.uniform(.035, .09), p.r.uniform(.05, .14)), 700 + i, False, 1, stone)
        S.glass_litter(p, x0 - .5, x1 + .5, z0 - .5, z1 + .5, 40, base)
