"""Garden, terrace, cliff and beach pieces."""
import math

import bmesh
from mathutils import Matrix, Vector, noise

import details
import ruins
import shapes as S

BUILD = {}


def add(obstacles, g):
    globals().update({k: v for k, v in vars(obstacles).items() if k[:1] != '_' and k not in globals()})
    globals().update({k: v for k, v in g.items() if k[:1] != '_' and k not in globals()})
    obstacles.REMADE.update(BUILD)
    kit = g['KIT']
    kit.update(lion=stone_lion, hedge=clipped_hedge, trellis=rose_trellis)
    details.ESTATE.pop('lion', None)
    details.ESTATE.pop('hedge', None)
    for name, more in MORE.items():
        kit[name] = lambda make=kit[name], more=more, old=details.ESTATE.pop(name, None): extended(make, old, more)


def extended(make, old, more):
    p = make()
    if old:
        old(p)
    more(p)
    return p


def piece(name):
    def keep(fn):
        BUILD[name] = fn
        return fn
    return keep


def weather(p, first=0, moss=True, amount=.13, base=0., surfs=None):
    """Mottle stone, run dark streaks down it and let moss in near the ground."""
    surfs = surfs or (MARBLE, ASHLAR, CONC, STUCCO)
    for i in range(first, len(p.f)):
        surf, col, tint = p.look[i]
        if surf not in surfs:
            continue
        cols = []
        for k, vi in enumerate(p.f[i]):
            v = p.v[vi]
            tone = 1 + noise.noise(v * 2.1) * amount + noise.noise(v * 7.3) * amount * .6
            tone -= max(0, noise.noise(Vector((v.x * 8, v.y * .7, v.z * 8))) - .2) * .34
            out = Vector(col[k] if isinstance(col, list) else col) * tone
            if moss:
                green = max(0, min(1, (noise.noise(v * 3.3) + max(0, .32 - (v.y - base)) * 1.7 - .45) * 2.4))
                out = out.lerp(Vector((.42, .55, .25)), green * .75)
            cols.append(tuple(out))
        p.look[i] = (surf, cols, tint)


def shaped(p, bm, surf, col, **k):
    """Add a mesh with its colour mottled corner by corner."""
    first = len(p.f)
    S.finish_bm(p, bm, surf, col)
    weather(p, first, surfs=(surf,), **k)


def blob(bm, c, r, turn=None, sub=2):
    m = Matrix.Translation(c) @ (turn.to_4x4() if turn else Matrix()) @ Matrix.Diagonal((*r, 1))
    bmesh.ops.create_icosphere(bm, subdivisions=sub, radius=1, matrix=m)


def limb(bm, a, b, r0, r1, n=7):
    a, b = Vector(a), Vector(b)
    for i in range(n + 1):
        t = i / n
        r = r0 + (r1 - r0) * t
        blob(bm, a.lerp(b, t), (r, r, r))


def small(p, on=True):
    """What follows may be left out on slow machines."""
    p.small = on


# --------------------------------------------------------------- stone lion
def stone_lion():
    p = Prop(14)
    H = .58
    stone = (.94, .9, .8)
    # the pedestal: stepped foot, panelled die, moulded cap
    for x, y0, y1 in ((.5, 0, .09), (.46, .09, .14), (.4, .14, .46), (.44, .46, .49), (.48, .49, .53), (.5, .53, H)):
        S.rbox(p, -x, x, y0, y1, -x, x, MARBLE, stone, r=.014)
    for a in range(4):
        turn = rot('Y', a * 90)

        def at(u, y, out):
            return turn @ Vector((u, y, .4 + out))

        S.seam(p, [at(-.3, .19, .004), at(.3, .19, .004), at(.3, .41, .004), at(-.3, .41, .004)], .011, True, (.5, .46, .38))
        for u, y in ((-.34, .18), (.34, .18), (-.34, .42), (.34, .42)):
            S.puck(p, at(u, y, 0), turn @ Vector((0, 0, 1)), .018, .012, MARBLE, stone, 8)
    # a shield on the front
    S.shell(p, S.fillet([(-.13, .42, .02), (.13, .42, .02), (.12, .27, .06), (0, .16, .03), (-.12, .27, .06)], 4), .4, .425, MARBLE, shade(stone, .96), r=.008)
    details.word(p, '1000', (0, .32, .426), (1, 0, 0), (0, 1, 0), .012, (.42, .36, .26))

    base = Vector((0, H, -.03))
    k = .9

    def at(x, y, z):
        return base + Vector((x, y, z)) * k

    bm = bmesh.new()

    def ell(c, r, turn=None):
        blob(bm, at(*c), [q * k for q in r], turn, 3)

    def cap(a, b, r0, r1):
        limb(bm, at(*a), at(*b), r0 * k, r1 * k)

    ell((0, .2, -.22), (.2, .19, .2))
    cap((0, .26, -.18), (0, .52, .07), .18, .19)
    ell((0, .47, .13), (.19, .23, .15))
    for s in (-1, 1):
        ell((s * .18, .2, -.17), (.12, .2, .22), rot('X', -18))
        cap((s * .25, .12, -.1), (s * .25, .06, .08), .07, .055)
        ell((s * .25, .045, .13), (.07, .05, .11))
        cap((s * .11, .44, .17), (s * .12, .12, .26), .085, .056)
        ell((s * .12, .048, .3), (.078, .052, .1))
        for i in range(4):  # toes
            ell((s * .12 + (i - 1.5) * .038, .032, .385), (.022, .032, .034))
            ell((s * .25 + (i - 1.5) * .033, .028, .225), (.019, .028, .03))
        ell((s * .085, .755, .27), (.065, .07, .07))  # cheek
        ell((s * .042, .735, .355), (.052, .042, .055))  # whisker pad
        ell((s * .062, .845, .325), (.052, .026, .04))  # brow
        ell((s * .125, .925, .16), (.045, .052, .024), rot('Z', -s * 24))  # ear
    cap((0, .56, .1), (0, .76, .18), .16, .13)
    ell((0, .8, .22), (.135, .13, .135))
    ell((0, .675, .32), (.055, .034, .055))  # chin
    cap((0, .83, .32), (0, .775, .405), .04, .03)  # nose
    out = modified(bm, [('REMESH', dict(mode='VOXEL', voxel_size=.013)), ('SMOOTH', dict(iterations=3, factor=.5)), ('DECIMATE', dict(ratio=.12))])
    shaped(p, out, MARBLE, stone, moss=False)

    # the tail, round to the front paws
    tail = [at(0, .11, -.38), at(.2, .045, -.42), at(.36, .04, -.24), at(.39, .045, .0), at(.34, .055, .16)]
    p.tube(tail, lambda t: .042 - .012 * t, MARBLE, stone, 9)
    for i in range(9):
        a = i * 1.9
        root = at(.34 + math.cos(a) * .012, .06 + math.sin(a) * .012, .15)
        p.tube([root, root + Vector((-.03 + math.cos(a) * .03, .015 + math.sin(a) * .02, .07)), root + Vector((-.065, .0, .12))], lambda t: .024 * (1 - t) ** .6 + .002, MARBLE, shade(stone, .9 + (i % 3) * .05), 6)

    def lock(a, mid, tip, r, tone):
        p.tube([a, a.lerp(mid, .6) + (mid - a) * .08, mid, mid.lerp(tip, .55), tip], lambda t: r * 1.18 * math.sin(math.pi * (.22 + .74 * t)) ** .7 + .002, MARBLE, shade(stone, tone), 6)

    # mane: carved locks in layers, swept back and down
    centre = Vector((0, .76, .16))
    for layer, (rx, ry, z, n, L) in enumerate(((.142, .15, .15, 24, .13), (.178, .19, .08, 26, .18), (.19, .2, -.0, 24, .15), (.16, .17, -.08, 18, .14))):
        for i in range(n):
            a = (i + (layer % 2) * .5) / n * math.tau
            u, v = math.cos(a), math.sin(a)
            if v < -.82 and layer == 0:
                continue
            root = centre + Vector((u * rx * .82, v * ry * .82, z - .03))
            way = Vector((u * .55, v * .4 - .55, -.75)).normalized()
            mid = centre + Vector((u * rx * 1.08, v * ry * 1.08, z - .06))
            tip = mid + way * L * (.75 + p.r.random() * .5) + Vector((p.r.uniform(-.02, .02), 0, 0))
            lock(at(*root), at(*mid), at(*tip), .03 * k, .86 + .14 * ((i + layer) % 3) / 2 + p.r.uniform(-.03, .05))
    for row, (y, z, n, w) in enumerate(((.62, .255, 9, .15), (.53, .27, 7, .12), (.45, .27, 5, .085), (.38, .265, 3, .045))):  # bib down the chest
        for i in range(n):
            x = (i / (n - 1) - .5) * 2 * w
            lock(at(x, y + .06, z - .04), at(x * 1.1, y - .01, z + .025), at(x * 1.15 + p.r.uniform(-.02, .02), y - .11, z + .01), .025 * k, .9 + (i % 2) * .08)
    # the face
    dark = (.34, .3, .24)
    for s in (-1, 1):
        S.dome(p, at(s * .056, .815, .338), (s * .3, .1, 1), .017 * k, .011, MARBLE, (.55, .5, .4), 10)
        S.dome(p, at(s * .056, .815, .349), (s * .3, .1, 1), .007, .004, PAINT, dark, 8)
        p.tube([at(s * .02, .822, .352), at(s * .056, .836, .356), at(s * .092, .82, .338)], .008, MARBLE, shade(stone, .93), 6)
        p.tube([at(s * .03, .808, .35), at(s * .058, .8, .35), at(s * .085, .81, .338)], .004, MARBLE, shade(stone, .8), 4)
        S.dome(p, at(s * .019, .774, .428), (s * .5, 0, 1), .009, .005, PAINT, dark, 7)
        for i in range(3):
            for j in range(2):
                S.dome(p, at(s * (.028 + i * .018), .744 - j * .017, .407 - i * .012), (s * .35, 0, 1), .0035, .003, PAINT, dark, 5)
        S.dome(p, at(s * .12, .918, .186), (s * .2, .2, 1), .022, .008, MARBLE, (.6, .54, .44), 10)
        for i in range(4):
            S.dome(p, at(s * .12 + (i - 1.5) * .038, .022, .415), (0, -.3, 1), .007, .016, MARBLE, shade(stone, .7), 6)
    p.add([at(-.028, .788, .43), at(.028, .788, .43), at(0, .766, .442)], [(0, 2, 1)], MARBLE, (.6, .54, .44))
    p.tube([at(0, .766, .44), at(0, .73, .415), at(-.045, .706, .38), at(-.072, .715, .34)], .0042, PAINT, dark, 4)
    p.tube([at(0, .73, .415), at(.045, .706, .38), at(.072, .715, .34)], .0042, PAINT, dark, 4)
    weather(p, moss=True, amount=.11)
    small(p)
    S.seam(p, [(-.4, .46, .41), (-.36, .34, .405), (-.38, .27, .405), (-.33, .17, .405)], .004, col=(.3, .26, .2))
    S.ivy(p, [(.41, .02, .42), (.42, .24, .42), (.38, .4, .41), (.45, .56, .46), (.36, .6, .4)], 70, .07, .04, .006, (1, 0, 1))
    for _ in range(9):
        a = p.r.random() * math.tau
        S.tuft(p, math.cos(a) * .53, math.sin(a) * .53, p.r.uniform(.07, .15), 7)
    for _ in range(30):
        x, z = p.r.uniform(-.75, .75), p.r.uniform(-.75, .75)
        if max(abs(x), abs(z)) > .52:
            p.leaf((x, .012, z), (0, 1, 0), .04, shade((.95, .7, .3), p.r.uniform(.6, 1.1)))
    small(p, False)
    return p


# ------------------------------------------------------------------- hedges
def clipped_hedge():
    """One metre of clipped yew: a dense core, layers of leaves and stray shoots."""
    p = Prop(5)

    def rounded(c):
        q = Vector(c) * 2
        k = (abs(q.x) ** 7 + abs(q.y) ** 7 + abs(q.z) ** 7) ** (1 / 7)
        return q * (max(abs(q.x), abs(q.y), abs(q.z)) / k) if k else q

    def place(q, k=0.):
        return Vector((q.x * (.53 + k), .12 + (q.y + 1) * (.96 + k), q.z * (.34 + k)))

    bm = bmesh.new()
    bmesh.ops.create_cube(bm, size=1)
    bmesh.ops.subdivide_edges(bm, edges=bm.edges[:], cuts=9, use_grid_fill=True)
    for v in bm.verts:
        q = rounded(v.co)
        v.co = place(q, noise.noise(q * 2.3) * .07 + noise.noise(q * 6) * .035)
    bm.normal_update()
    bm.verts.index_update()
    cols = [tuple(Vector((.4, .5, .34)) * (1 + noise.noise(v.co * 7) * .5)) for v in bm.verts]
    p.add([v.co.copy() for v in bm.verts], [[v.index for v in f.verts] for f in bm.faces], LEAF, [[cols[v.index] for v in f.verts] for f in bm.faces])
    bm.free()

    def surface():
        side = p.r.random()
        u, w = p.r.uniform(-.5, .5), p.r.uniform(-.5, .5)
        c = (u, w, .5 if side < .38 else -.5) if side < .76 else (u, .5, w) if side < .92 else (.5 if side < .96 else -.5, u, w)
        q = rounded(c)
        return q, Vector((q.x ** 5, q.y ** 5, q.z ** 5))

    for i in range(820):
        q, n = surface()
        tone = .72 + .5 * (noise.noise(q * 3.1) + .5) + p.r.uniform(-.15, .25)
        if i == 520:
            small(p)
        p.leaf(place(q, p.r.uniform(-.005, .045)), n, p.r.uniform(.045, .075), shade(GREENS[p.r.randrange(4)], tone))
    for i in range(34):  # shoots the shears missed
        q, n = surface()
        a = place(q, .01)
        way = (n.normalized() + Vector((p.r.uniform(-.5, .5), p.r.uniform(0, .8), p.r.uniform(-.5, .5)))).normalized()
        b = a + way * p.r.uniform(.05, .12)
        p.tube([a, b], .0035, LEAF, (.5, .62, .3), 3)
        for k in range(4):
            p.leaf(a.lerp(b, .4 + k * .2), way, .035, shade((.8, .98, .45), p.r.uniform(.85, 1.15)))
    for i in range(20):  # small white flowers
        q, n = surface()
        c = place(q, .055)
        for k in range(5):
            a = k * math.tau / 5
            side = n.normalized().orthogonal().normalized()
            p.leaf(c + Matrix.Rotation(a, 3, n.normalized()) @ side * .016, n, .014, (.98, .96, .9), PAINT, 1.2)
    small(p, False)
    for x in (-.36, -.08, .22, .4):
        p.tube([(x, 0, .02), (x + .03, .2, -.02), (x - .02, .36, 0)], .03, TIMBER, (.5, .36, .24), 6)
        p.tube([(x + .02, .08, 0), (x + .12, .22, .08)], .015, TIMBER, (.5, .36, .24), 4)
    S.rbox(p, -.55, .55, 0, .035, -.34, .34, PATH, (.34, .25, .18), r=.012, seg=1)
    for s in (-1, 1):
        for i in range(5):
            S.rbox(p, -.55 + i * .22 + .005, -.33 + i * .22 - .005, 0, .075 + p.r.random() * .02, s * .37 - .035, s * .37 + .035, MARBLE, shade((.93, .87, .74), p.r.uniform(.8, .98)), r=.018, seg=1)
    small(p)
    for _ in range(26):
        x, z = p.r.uniform(-.54, .54), p.r.choice((-1, 1)) * p.r.uniform(.1, .62)
        p.leaf((x, .045 if abs(z) < .34 else .012, z), (0, 1, 0), .032, shade((.75, .78, .35), p.r.uniform(.6, 1.1)))
    for _ in range(7):
        S.tuft(p, p.r.uniform(-.52, .52), p.r.choice((-1, 1)) * p.r.uniform(.41, .47), p.r.uniform(.07, .16), 6)
    small(p, False)
    return p


def rose(p, c, n, r, col):
    """A cupped bloom: three rings of petals round a tight middle."""
    c, n = Vector(c), Vector(n).normalized()
    side = n.orthogonal().normalized()
    for ring, (count, out, lift, tone) in enumerate(((5, 1., .15, 1.05), (4, .66, .42, .9), (3, .36, .62, .75))):
        for k in range(count):
            d = Matrix.Rotation(k * math.tau / count + ring * .7, 3, n) @ side
            w = n.cross(d)
            a = c + n * (r * .1 * ring)
            m = c + d * r * out * .7 + n * r * lift * .6
            t = c + d * r * out + n * r * lift
            p.add([a, m + w * r * out * .55, t, m - w * r * out * .55], [(0, 1, 2, 3)], PAINT, shade(col, tone))


def rose_trellis():
    """A timber planter with a lattice each side, smothered in roses."""
    p = Prop(21)
    p.floor = .6
    wood, white = (.66, .48, .3), (1, .98, .9)
    for y0, y1 in ((.04, .17), (.18, .31)):
        for z in (-.36, .33):
            S.rbox(p, -.55, .55, y0, y1, z, z + .03, TIMBER, shade(wood, p.r.uniform(.85, 1.1)), r=.01)
    S.rbox(p, -.55, .55, .31, .36, -.38, -.31, TIMBER, shade(wood, 1.15), r=.012)
    S.rbox(p, -.55, .55, .31, .36, .31, .38, TIMBER, shade(wood, 1.15), r=.012)
    S.rbox(p, -.54, .54, .05, .29, -.31, .31, PATH, (.3, .22, .16), r=.02, seg=1)
    for x in (-.52, .52):
        for z in (-.31, .31):
            S.rbox(p, x - .035, x + .035, 0, 2.06, z - .03, z + .03, TIMBER + TURN, white, r=.012)
            S.dome(p, (x, 2.06, z), (0, 1, 0), .042, .07, TIMBER, white, 10)
    for z in (-.31, .31):
        for y in (.44, 2.0):
            S.rbox(p, -.52, .52, y - .025, y + .025, z - .018, z + .018, TIMBER, white, r=.008, seg=1)
        step = .24
        k = -8
        while k < 9:
            for s in (-1, 1):  # diagonal laths, clipped to the frame
                x0, y0 = k * step, .44
                x1, y1 = x0 + s * 1.56, 2.0
                t0, t1 = 0., 1.
                for bound in (-.5, .5):
                    t = (bound - x0) / (x1 - x0)
                    if (x1 - x0) * (1 if bound < 0 else -1) > 0:
                        t0 = max(t0, t)
                    else:
                        t1 = min(t1, t)
                if t1 - t0 > .05:
                    a = (x0 + (x1 - x0) * t0, y0 + (y1 - y0) * t0, z + s * .007)
                    b = (x0 + (x1 - x0) * t1, y0 + (y1 - y0) * t1, z + s * .007)
                    S.bar(p, a, b, .0095, TIMBER, shade(white, .95), 4)
            k += 1
    # the foliage: a dark middle and leaves through the lattice
    bm = bmesh.new()
    bmesh.ops.create_cube(bm, size=1)
    bmesh.ops.subdivide_edges(bm, edges=bm.edges[:], cuts=7, use_grid_fill=True)
    for v in bm.verts:
        q = Vector((v.co.x * 1.0, 1.12 + v.co.y * 1.52, v.co.z * .42))
        k = 1 + noise.noise(q * 4) * .2 + noise.noise(q * 9) * .1
        v.co = Vector((q.x * (1 - abs(v.co.y) ** 3 * .25) * (.96 + noise.noise(q * 5) * .08), q.y + noise.noise(q * 6) * .09, q.z * k))
    S.finish_bm(p, bm, LEAF, (.34, .44, .3))

    def spot(out):
        side = p.r.choice((-1, 1))
        x, y = p.r.uniform(-.5, .5), p.r.uniform(.34, 1.98)
        z = side * (.23 + out + noise.noise(Vector((x * 4, y * 4, side))) * .07)
        return Vector((x, y, z)), side

    for i in range(560):
        q, side = spot(p.r.uniform(0, .1))
        if i == 380:
            small(p)
        p.leaf(q, (0, .2, side), p.r.uniform(.05, .085), shade(GREENS[p.r.randrange(4)], p.r.uniform(.7, 1.3)))
    for i in range(130):  # over the top
        x, z = p.r.uniform(-.52, .52), p.r.uniform(-.3, .3)
        p.leaf((x, 1.94 + p.r.uniform(0, .17) * (1 - abs(z) * 2), z), (0, 1, z), p.r.uniform(.05, .08), shade(GREENS[p.r.randrange(4)], p.r.uniform(.8, 1.4)))
    for i in range(90):  # round the ends
        x = p.r.choice((-1, 1)) * p.r.uniform(.47, .55)
        p.leaf((x, p.r.uniform(.4, 1.95), p.r.uniform(-.28, .28)), (x, .2, 0), p.r.uniform(.05, .08), shade(GREENS[p.r.randrange(4)], p.r.uniform(.8, 1.3)))
    small(p, False)
    reds = [(.95, .06, .14), (1, .18, .28), (1, .6, .68), (1, .97, .92)]
    for i in range(54):
        q, side = spot(p.r.uniform(.11, .15))
        rose(p, q, (p.r.uniform(-.3, .3), p.r.uniform(-.1, .5), side), p.r.uniform(.05, .075), reds[min(3, int(p.r.random() ** 1.4 * 4))])
    for i in range(7):
        rose(p, (p.r.uniform(-.45, .45), 2.1 + p.r.uniform(-.03, .05), p.r.uniform(-.2, .2)), (p.r.uniform(-.3, .3), 1, p.r.uniform(-.3, .3)), .055, reds[p.r.randrange(3)])
    for x in (-.52, .52):
        for z in (-.34, .34):
            S.ivy(p, [(x, .32, z), (x * .8, .8, z), (x * 1.02, 1.3, z), (x * .7, 1.8, z)], 18, .09, .05, .007, (0, 0, z))
    small(p)
    for _ in range(46):
        x, z = p.r.uniform(-.55, .55), p.r.choice((-1, 1)) * p.r.uniform(.4, .75)
        p.leaf((x, .012, z), (0, 1, 0), .022, reds[p.r.randrange(3)], PAINT, 1.2)
    for _ in range(5):
        S.tuft(p, p.r.uniform(-.5, .5), p.r.choice((-1, 1)) * .41, p.r.uniform(.06, .13), 6)
    small(p, False)
    return p


# ------------------------------------------------------------ statue plinth
def stone_head(p, c, turn, stone):
    c = Vector(c)

    def at(x, y, z):
        return c + turn @ Vector((x, y, z))

    bm = bmesh.new()
    blob(bm, at(0, 0, 0), (.17, .2, .18), turn, 3)
    blob(bm, at(0, -.1, .04), (.11, .1, .12), turn, 3)
    limb(bm, at(0, -.14, -.02), at(0, -.3, -.05), .085, .09)
    limb(bm, at(0, .04, .17), at(0, -.055, .215), .022, .032)
    for s in (-1, 1):
        blob(bm, at(s * .068, .045, .15), (.055, .022, .035), turn)
        blob(bm, at(s * .175, -.01, -.005), (.025, .05, .03), turn)
        blob(bm, at(s * .075, -.05, .12), (.05, .045, .05), turn)
    blob(bm, at(0, -.105, .15), (.05, .016, .025), turn)
    blob(bm, at(0, -.14, .145), (.045, .016, .022), turn)
    blob(bm, at(0, -.185, .11), (.045, .035, .04), turn)
    out = modified(bm, [('REMESH', dict(mode='VOXEL', voxel_size=.012)), ('SMOOTH', dict(iterations=2, factor=.4)), ('DECIMATE', dict(ratio=.16))])
    shaped(p, out, MARBLE, stone, moss=False)
    for s in (-1, 1):
        S.dome(p, at(s * .065, .012, .158), turn @ Vector((s * .2, 0, 1)), .024, .01, MARBLE, shade(stone, .82), 10)
        p.tube([at(s * .035, .012, .17), at(s * .066, .028, .176), at(s * .098, .012, .158)], .006, MARBLE, shade(stone, .9), 4)
    p.tube([at(-.04, -.122, .158), at(0, -.128, .168), at(.04, -.122, .158)], .005, MARBLE, shade(stone, .6), 4)
    for i in range(110):  # curls
        a, b = p.r.uniform(0, math.tau), p.r.uniform(-.5, 1.5)
        d = Vector((math.cos(a) * math.cos(b), math.sin(b), math.sin(a) * math.cos(b)))
        if d.z > .5 and d.y < .65:
            continue
        S.ring(p, at(d.x * .175, d.y * .205, d.z * .185), turn @ d, .022, .011, MARBLE, shade(stone, p.r.uniform(.84, 1)), 8, 4)
    for i in range(22):  # laurel
        a = i / 22 * math.tau
        if math.sin(a) > .93:
            continue
        q = at(math.cos(a) * .19, .09 + math.sin(a) * .02, math.sin(a) * .2)
        p.leaf(q, turn @ Vector((math.cos(a), .4, math.sin(a))), .032, (.82, .68, .3), PAINT, 2.2)


@piece('Statue plinth')
def plinth(p, B):
    x0, x1, _, h, z0, z1 = B[0]
    cx, cz = (x0 + x1) / 2, (z0 + z1) / 2
    w = (x1 - x0) / 2
    stone, bronze = (.93, .89, .79), (.46, .36, .18)

    def slab(k, y0, y1, surf=MARBLE, col=stone, r=.022):
        S.rbox(p, cx - k, cx + k, y0, y1, cz - k, cz + k, surf, col, r=r)

    slab(w, 0, .14)
    slab(w - .06, .14, .2)
    slab(w - .11, .2, .25)
    slab(w - .17, .25, h - .34, col=shade(stone, .97), r=.012)
    slab(w - .12, h - .34, h - .29)
    slab(w - .07, h - .29, h - .23)
    slab(w - .01, h - .23, h - .14, r=.035)
    slab(w - .05, h - .14, h - .11)
    for a in range(4):
        turn = rot('Y', a * 90)

        def at(u, y, out):
            return Vector((cx, 0, cz)) + turn @ Vector((u, y, w - .17 + out))

        for (u0, v0), (u1, v1) in (((-.37, .36), (.37, .36)), ((.37, .36), (.37, h - .46)), ((.37, h - .46), (-.37, h - .46)), ((-.37, h - .46), (-.37, .36))):
            p.tube([at(u0, v0, .008), at(u1, v1, .008)], .02, MARBLE, shade(stone, 1.03), 6)
        for u in (-.42, .42):  # fluted corners
            for d in (-.022, .0, .022):
                S.bar(p, at(u + d, .29, .004), at(u + d, h - .38, .004), .006, MARBLE, shade(stone, .72), 4)
        if a % 2 == 0:
            S.rbox(p, -.27, .27, -.14, .14, -.012, .012, PAINT + SHINY + TURN, bronze, r=.008, rot=turn, warp=lambda co, turn=turn: co + at(0, .66, .012))
            details.word(p, 'VICTORY', at(0, .7, .028), turn @ Vector((1, 0, 0)), (0, 1, 0), .0115, (.9, .74, .38))
            details.word(p, '1000', at(0, .6, .028), turn @ Vector((1, 0, 0)), (0, 1, 0), .013, (.9, .74, .38))
            S.bolts(p, [at(u, y, .024) for u in (-.24, .24) for y in (.55, .77)], turn @ Vector((0, 0, 1)), .014, (.7, .56, .28))
        else:  # a carved wreath
            for i in range(30):
                q = i / 30 * math.tau
                c = at(math.cos(q) * .19, .66 + math.sin(q) * .19, .018)
                p.leaf(c, turn @ Vector((0, 0, 1)), .045, shade(stone, .9 + (i % 3) * .06), MARBLE, 2.0)
    # all that is left of him: two sandalled feet, snapped at the shin
    top = h - .11
    for s in (-1, 1):
        x = cx + s * .17
        S.rbox(p, x - .085, x + .085, top, top + .03, cz - .09, cz + .26, MARBLE, shade(stone, .86), r=.012)
        bm = bmesh.new()
        blob(bm, (x, top + .075, cz + .08), (.07, .055, .15), None, 3)
        blob(bm, (x, top + .1, cz - .02), (.068, .075, .075), None, 3)
        limb(bm, (x, top + .09, cz - .03), (x + s * .02, top + .34 + s * .04, cz - .035), .055, .078)
        for i in range(5):
            blob(bm, (x + (i - 2) * .03, top + .05, cz + .215 - abs(i - 1.2) * .012), (.016, .022, .032))
        out = modified(bm, [('REMESH', dict(mode='VOXEL', voxel_size=.012)), ('DECIMATE', dict(ratio=.2))])
        cut = top + .28 + s * .05
        for v in out.verts:
            if v.co.y > cut:
                v.co.y = cut + noise.noise(v.co * 23) * .07
        shaped(p, out, MARBLE, stone, moss=False)
        for k in (.02, .1):
            p.tube([(x - .072, top + .05, cz + k), (x, top + .135, cz + k), (x + .072, top + .05, cz + k)], .011, PAINT + SHINY + TURN, bronze, 5)
        for k in range(2):
            a = Vector((x + s * .01 + k * .03 - .015, cut - .03, cz - .04))
            p.tube([a, a + Vector((s * .02, .12, .01)), a + Vector((s * .09 + k * .04, .15, .05))], .008, CONC, (.34, .18, .09), 4)
    stone_head(p, (x1 + .34, .2, z1 - .12), rot('Y', 35) @ rot('Z', -72) @ rot('X', -12), stone)
    # the torso lies beside it, its cloak still folded
    a, b = Vector((x0 - .55, .24, z0 - .0)), Vector((x0 - .33, .2, z0 + .85))
    axis = (b - a).normalized()
    m = S.turn_to(axis)
    rows = []
    for i in range(12):
        t = i / 11
        r = .2 + .06 * math.sin(math.pi * (t * .8 + .15)) - (.04 if t > .85 else 0)
        row = []
        for k in range(26):
            q = k / 26 * math.tau
            fold = 1 + .13 * math.sin(q * 9 + t * 5) * (1 - t * .5)
            v = a + axis * (t * (b - a).length) + m @ Vector((math.cos(q) * r * fold * 1.1, 0, math.sin(q) * r * fold * .85))
            if i in (0, 11):
                v += axis * noise.noise(v * 14) * .1
            v.y = max(.02, v.y)
            row.append(v)
        rows.append(row)
    first = len(p.f)
    S.loft(p, rows, MARBLE, stone, caps=True, closed=True)
    weather(p, first, surfs=(MARBLE,))
    p.tube([a.lerp(b, .25) + Vector((-.22, .06, 0)), a.lerp(b, .4) + Vector((-.36, -.06, .05)), a.lerp(b, .6) + Vector((-.3, -.14, .2))], lambda t: .068 - .02 * t, MARBLE, stone, 9)
    weather(p, moss=True, amount=.1)
    small(p)
    for i in range(38):
        q = i * 2.39996
        d = .75 + p.r.random() * .6
        ruins.boulder(p, (cx + math.cos(q) * d, -.02, cz + math.sin(q) * d), (p.r.uniform(.04, .14), p.r.uniform(.03, .08), p.r.uniform(.04, .12)), 800 + i, False, 1, stone)
    S.ivy(p, [(x0 + .02, 0, z1 - .02), (x0 + .14, .4, z1 - .12), (x0 + .17, .85, z1 - .18), (x0 + .06, h - .16, z1 - .04), (x0 + .25, h - .09, z1 - .2)], 150, .13, .055, .01, (-1, 0, 1))
    S.seam(p, [(cx + .1, h - .34, z1 - .165), (cx + .16, .82, z1 - .165), (cx + .06, .66, z1 - .165), (cx + .2, .42, z1 - .165)], .005, col=(.28, .24, .18))
    for _ in range(16):
        q = p.r.random() * math.tau
        S.tuft(p, cx + math.cos(q) * (w + .05), cz + math.sin(q) * (w + .05), p.r.uniform(.08, .2), 8)
    small(p, False)


# ------------------------------------------------------------- potting shed
def board(p, ax, u0, u1, at, top, col, ragged=.0, thick=.06):
    """One upright board with a sawn or splintered top."""
    w = u1 - u0
    pts = [(u0, 0), (u1, 0)]
    for k in range(4, -1, -1):
        u = u0 + w * k / 4
        pts.append((u, top + (p.r.uniform(-ragged, ragged) if ragged else 0)))
    if ax == 'x':
        S.shell(p, pts, at, at + thick, TIMBER + TURN, col, r=.008, seg=1, axis='z')
    else:
        S.shell(p, pts, at, at + thick, TIMBER + TURN, col, r=.008, seg=1, axis='x')


def terracotta(p, x, y, z, r, tone=1.):
    col = shade((.78, .42, .28), tone)
    p.lathe([(0, 0), (r * .7, 0), (r * .96, r * 1.35), (r * 1.14, r * 1.37), (r * 1.14, r * 1.62), (r * .98, r * 1.62), (r * .92, r * 1.42), (0, r * 1.4)], 14, CONC, col, at=(x, y, z))


@piece('Collapsed potting shed')
def shed(p, B):
    x0, x1, _, h, z0, z1 = B[0]
    paint, wood, dark = (.55, .68, .6), (.66, .48, .3), (.42, .28, .18)

    def wall(ax, a0, a1, at, top, ragged):
        n = max(1, int((a1 - a0) / .2))
        for i in range(n):
            u, v = a0 + (a1 - a0) * i / n + .006, a0 + (a1 - a0) * (i + 1) / n - .006
            if p.r.random() < .04:
                continue
            board(p, ax, u, v, at, top((i + .5) / n) * p.r.uniform(.95, 1.0), shade(paint if p.r.random() > .14 else wood, p.r.uniform(.72, 1.08)), ragged)
            for y in (.22, top((i + .5) / n) * .7):
                q = ((u + v) / 2, y, at + .068) if ax == 'x' else (at + .068, y, (u + v) / 2)
                S.bolts(p, [q], (0, 0, 1) if ax == 'x' else (1, 0, 0), .011, (.25, .2, .18))

    wall('x', x0, x0 + 1.5, z0, lambda t: h - .08 - t * .06, .02)
    wall('x', x0 + 2.55, x1, z0, lambda t: h - .25 - t * .35, .1)
    wall('x', x0 + 1.5, x0 + 2.55, z0, lambda t: .92, .02)
    wall('z', z0 + .08, z1 - .08, x0, lambda t: h - .12 - t * .5, .05)
    wall('z', z0 + .08, z1 - .75, x1 - .06, lambda t: h - .55 - t * .5, .16)
    wall('x', x0 + .06, x0 + 1.25, z1 - .06, lambda t: 1.78 - t * .42, .12)
    wall('x', x1 - 1.45, x1 - .5, z1 - .06, lambda t: .62 + t * .65, .14)
    for y in (.3, 1.3):
        S.rbox(p, x0 + .07, x0 + .14, y, y + .09, z0 + .1, z1 - .1, TIMBER, dark, r=.012)
        S.rbox(p, x0 + .08, x0 + 1.25, y, y + .09, z1 - .13, z1 - .07, TIMBER, dark, r=.012)
    # the window in the back wall
    wx0, wx1 = x0 + 1.52, x0 + 2.53
    for a, b, c, d in ((wx0, wx1, .92, .99), (wx0, wx1, 1.72, 1.79), (wx0, wx0 + .07, .92, 1.79), (wx1 - .07, wx1, .92, 1.79), ((wx0 + wx1) / 2 - .02, (wx0 + wx1) / 2 + .02, .99, 1.72), (wx0 + .07, wx1 - .07, 1.34, 1.37)):
        S.rbox(p, a, b, c, d, z0 + .0, z0 + .1, TIMBER, (.9, .86, .76), r=.012, seg=1)
    for k, (a, b, c, d) in enumerate(((wx0 + .07, (wx0 + wx1) / 2 - .02, .99, 1.34), ((wx0 + wx1) / 2 + .02, wx1 - .07, .99, 1.34), (wx0 + .07, (wx0 + wx1) / 2 - .02, 1.37, 1.72))):
        S.shards(p, [(a, c, z0 + .06), (b, c, z0 + .06), (b, d, z0 + .06), (a, d, z0 + .06)], (0, 0, 1), 7 if k else 10)
    for x in (x0 + .04, x0 + 1.3, x1 - 1.55, x1 - .12):
        S.rbox(p, x - .05, x + .07, 0, 1.92 if x < x1 - 1 else 1.5, z1 - .15, z1 - .03, TIMBER + TURN, dark, r=.018)
    # the door, hanging by one hinge
    turn = rot('Y', -38) @ rot('Z', -7)
    hinge = Vector((x0 + 1.36, .05, z1 - .02))
    for i in range(4):
        S.rbox(p, .01 + i * .21, .2 + i * .21, 0, 1.72, -.022, .022, TIMBER + TURN, shade(paint, p.r.uniform(.75, 1)), r=.008, seg=1, rot=turn, warp=lambda co: co + hinge)
    for y in (.22, .86, 1.5):
        S.rbox(p, .02, .82, y, y + .1, .022, .045, TIMBER, shade(paint, .7), r=.008, seg=1, rot=turn, warp=lambda co: co + hinge)
    S.bar(p, hinge + turn @ Vector((.08, .3, .05)), hinge + turn @ Vector((.76, 1.5, .05)), .026, TIMBER, shade(paint, .7), 5)
    S.puck(p, hinge + turn @ Vector((.73, .93, .045)), turn @ Vector((0, 0, 1)), .032, .04, METAL, (.35, .3, .26), 10)
    for y in (.27, 1.55):
        S.rbox(p, -.02, .24, y - .02, y + .02, .045, .056, PAINT, (.2, .13, .08), r=.004, rot=turn, warp=lambda co: co + hinge)
    # corrugated iron roof, rusting, one sheet slipped
    def sheet(a, b, z_from, z_to, drop, rust):
        rows = []
        n = int((b - a) / .035)
        for i in range(n + 1):
            u = a + (b - a) * i / n
            y = h - .03 - 1.12 * (u - x0) / (x1 - x0) + math.sin(i * 1.45) * .022 - drop
            rows.append([Vector((u, y + noise.noise(Vector((u * 2, z * 2, 3))) * .03 - (z - z_from) * .02, z)) for z in (z_from + (z_to - z_from) * k / 4 for k in range(5))])
        first = len(p.f)
        S.loft(p, rows, PAINT, (.62, .66, .68), caps=False, closed=False)
        for i in range(first, len(p.f)):
            cols = []
            for vi in p.f[i]:
                v = p.v[vi]
                t = max(0, min(1, (noise.noise(v * 2.6) + rust) * 3))
                cols.append(tuple(Vector((.62, .66, .68)).lerp(Vector((.55, .27, .12)), t) * (1 + noise.noise(v * 9) * .15)))
            p.look[i] = (PAINT, cols, False)

    step = (x1 - x0) / 5
    for i, (drop, rust, lift) in enumerate(((0, -.1, 0), (0, .12, 0), (.02, -.15, .03), (.05, .2, 0), (.16, 0, .0))):
        sheet(x0 + i * step - .05, x0 + (i + 1) * step + .04, z0 - .07, z1 - .72 - (i % 2) * .08 + (.3 if i == 4 else 0), drop - lift, rust)
    for z in (z0 + .14, z1 - .9):
        p.tube([(x0, h - .12, z), (x1, h - 1.24, z)], .055, TIMBER, dark, 6)
        ruins.splinters(p, (x1, h - 1.24, z), (1, -.23, 0), 8, wood, .2, .04)
    p.tube([(x0 - .02, h - .1, z0 - .09), (x0 + (x1 - x0) * .5, h - .7, z0 - .09), (x1 - .3, h - 1.2, z0 - .09)], .05, PAINT + SHINY + TURN, (.3, .32, .34), 8)
    # benches of pots, tools and the barrow
    for y in (.74, 1.28):
        S.rbox(p, x0 + .2, x0 + 1.45, y, y + .045, z0 + .09, z0 + .42, TIMBER, wood, r=.012)
        for i in range(5):
            r = p.r.uniform(.065, .1)
            terracotta(p, x0 + .33 + i * .245, y + .045, z0 + .25, r, p.r.uniform(.8, 1.15))
            if i % 2 == 0:
                bush(p, (x0 + .33 + i * .245, y + .05 + r * 2, z0 + .25), (r, r, r), 22, [(1, .85, .3), (.95, .4, .55)], .035)
    for i in range(10):
        r = p.r.uniform(.08, .17)
        x, z = p.r.uniform(x0 + .4, x1 - 1.3), p.r.uniform(z0 + .9, z1 - .5)
        terracotta(p, x, 0, z, r, p.r.uniform(.8, 1.15))
        if i % 3 == 0:
            bush(p, (x, r * 1.9, z), (r, r * .8, r), 30, [(1, .85, .3), (.9, .3, .25)], .045)
    for k, (dx, hh) in enumerate(((.0, 1.5), (.16, 1.42), (.34, 1.56))):
        a, b = Vector((x1 - .42 - dx, .02, z1 + .16)), Vector((x1 - .34 - dx, hh, z1 - .08))
        p.tube([a.lerp(b, .14), b], .019, TIMBER, (.72, .52, .3), 7)
        base = a.lerp(b, .14)
        if k == 0:
            S.shell(p, S.fillet([(base.x - .085, .03, .03), (base.x + .085, .03, .03), (base.x + .07, .26, .02), (base.x - .07, .26, .02)], 3), base.z - .006, base.z + .012, PAINT + SHINY + TURN, (.45, .46, .48), r=.004)
        else:
            S.bar(p, base + Vector((-.09, 0, 0)), base + Vector((.09, 0, 0)), .016, PAINT, (.2, .2, .22))
            for i in range(5 if k == 1 else 7):
                x = base.x - .085 + i * (.17 / (4 if k == 1 else 6))
                p.tube([(x, base.y, base.z), (x, .02, base.z + .03)], .007, METAL, (.5, .5, .52), 4)
        S.ring(p, b + Vector((0, .04, 0)), (0, 0, 1), .045, .012, TIMBER, (.6, .2, .12), 12, 5)
    bx, bz = x1 - 1.55, z1 + .0
    S.shell(p, [(bx - .34, .46), (bx + .4, .46), (bx + .24, .2), (bx - .2, .2)], bz - .62, bz - .14, PAINT, (.2, .42, .28), r=.045, seg=3, warp=S.dent(41, .02))
    bm = bmesh.new()
    blob(bm, (bx + .02, .45, bz - .38), (.3, .1, .2), None, 3)
    for v in bm.verts:
        v.co += Vector((0, noise.noise(v.co * 14) * .05, 0))
    S.finish_bm(p, bm, PATH, (.36, .25, .17))
    S.wheel(p, (bx + .46, .15, bz - .38), .15, .09, 'z', 'steel', (.7, .15, .08))
    for z in (bz - .56, bz - .2):
        p.tube([(bx + .46, .15, z), (bx + .2, .22, z), (bx - .6, .46, z)], .02, PAINT, (.2, .2, .22), 6)
        p.tube([(bx - .2, .24, z), (bx - .26, .02, z)], .018, PAINT, (.2, .2, .22), 6)
        S.bar(p, (bx - .6, .46, z), (bx - .74, .5, z), .028, FABRIC, S.BLACK)
    # watering can, sacks and hose
    c = Vector((x0 + 2.0, 0, z1 - .28))
    p.lathe([(0, 0), (.14, 0), (.15, .02), (.15, .28), (.11, .31), (.06, .32)], 20, PAINT, (.14, .5, .5), at=c)
    p.tube([c + Vector((.12, .08, 0)), c + Vector((.34, .26, 0)), c + Vector((.4, .32, 0))], lambda t: .034 - .014 * t, PAINT, (.14, .5, .5), 9)
    S.puck(p, c + Vector((.4, .32, 0)), (.7, .7, 0), .05, .03, PAINT, (.14, .5, .5), 14)
    p.tube([c + Vector((-.12, .22, 0)), c + Vector((-.24, .26, 0)), c + Vector((-.16, .38, 0)), c + Vector((.04, .4, 0)), c + Vector((.1, .3, 0))], .014, METAL, (.6, .62, .64), 6)
    for i, (x, z, a) in enumerate(((x0 + 2.55, z0 + .42, 12), (x0 + 3.05, z0 + .46, -20), (x0 + 2.8, z0 + .75, 70))):
        S.rbox(p, -.22, .22, 0, .17 + (i % 2) * .04, -.15, .15, FABRIC, shade((.76, .66, .46), 1 - i * .08), r=.075, seg=3, rot=rot('Y', a), warp=lambda co, x=x, z=z: co + Vector((x, 0, z)) + Vector((0, noise.noise(co * 8) * .025, 0)))
    for k in range(4):
        S.ring(p, (x0 + .16, 1.55 - k * .012, z0 + 1.5), (1, 0, 0), .19 - k * .024, .018, FABRIC, (.2, .45, .18), 22, 6)
    crate(p, x1 - 1.0, x1 - .35, 0, .55, z0 + .2, z0 + .85)
    small(p)
    for i in range(70):
        x, z = p.r.uniform(x0, x1 + .4), p.r.uniform(z0 + .6, z1 + .6)
        a = p.r.random() * 6
        if i % 2:
            p.add([(x, .012, z), (x + math.cos(a) * .09, .02, z + math.sin(a) * .09), (x + math.cos(a + 1.9) * .06, .012, z + math.sin(a + 1.9) * .06)], [(0, 1, 2)], CONC, shade((.74, .4, .26), p.r.uniform(.7, 1.1)), up=True)
        else:
            p.leaf((x, .012, z), (0, 1, 0), .035, shade((.8, .72, .3), p.r.uniform(.5, 1.1)))
    S.glass_litter(p, wx0 - .2, wx1 + .2, z0 + .12, z0 + .5, 26)
    for _ in range(22):
        S.tuft(p, p.r.uniform(x0 - .08, x1 + .08), p.r.choice((z0 - .09, z1 + .03)), p.r.uniform(.08, .22), 8)
    S.ivy(p, [(x0 - .02, 0, z0 + .5), (x0 - .03, .8, z0 + .8), (x0 - .02, 1.5, z0 + .6), (x0 + .05, h - .15, z0 + .2)], 110, .2, .065, .012, (-1, 0, 0))
    small(p, False)


# ------------------------------------------------------- logs and stone pile
def log(p, x, y, z0, z1, r, seed, split=False):
    """A sawn length lying along z: rough bark, pale end grain with its rings."""
    bark = (.46, .33, .23)
    n, m = 14, 7
    rows = []
    for i in range(m):
        z = z0 + (z1 - z0) * i / (m - 1)
        row = []
        for k in range(n):
            a = k / n * math.tau
            q = 1 + noise.noise(Vector((math.cos(a) * 3, math.sin(a) * 3, z * 2 + seed))) * .13 + (.05 if k % 2 else -.03)
            yy = math.sin(a)
            if split and yy > .05:
                yy = .05
            row.append(Vector((x + math.cos(a) * r * q, y + yy * r * q, z)))
        rows.append(row)
    first = len(p.f)
    S.loft(p, rows, TIMBER + TURN, bark, caps=False, closed=True)
    for i in range(first, len(p.f)):
        cols = []
        for vi in p.f[i]:
            v = p.v[vi]
            t = 1 + noise.noise(Vector((v.x * 14, v.y * 14, v.z * 2.5))) * .55
            moss = max(0, min(1, (noise.noise(v * 3.2 + Vector((seed, 0, 0))) - .15) * 3)) if v.y > y + r * .4 else 0
            cols.append(tuple((Vector(bark) * t).lerp(Vector((.36, .5, .2)), moss)))
        p.look[i] = (TIMBER + TURN, cols, False)
    for row, s in ((rows[0], -1), (rows[-1], 1)):
        c = sum(row, Vector()) / n
        previous = [v.copy() for v in row]
        for j, (k, tone) in enumerate(((.86, (.5, .33, .2)), (.8, (1, .8, .55)), (.56, (.86, .64, .42)), (.5, (.98, .77, .52)), (.26, (.82, .6, .38)), (.18, (.96, .74, .5)), (.0, (.6, .4, .24)))):
            ring = [c + (v - c) * k + Vector((0, 0, s * .004 * (j + 1) * .3)) for v in row]
            p.add(previous + ring, [((i, (i + 1) % n, n + (i + 1) % n, n + i) if s > 0 else (n + i, n + (i + 1) % n, (i + 1) % n, i)) for i in range(n)], TIMBER, shade(tone, p.r.uniform(.9, 1.08)))
            previous = ring
        a = p.r.random() * math.tau
        p.tube([c + Vector((0, 0, s * .012)), c + Vector((math.cos(a) * r * .75, math.sin(a) * r * (.1 if split and math.sin(a) > 0 else .75), s * .012))], .006, FABRIC, (.16, .09, .05), 3)


@piece('Log stack and stone pile')
def logs(p, B):
    for n_, (x0, x1, _, h, z0, z1) in enumerate(B):
        split = x0 + (x1 - x0) * .52
        r, L = .2, z1 - z0
        row, y, n = 0, r * .95, int((split - x0 - .1) / (2 * r))
        while n > 0 and y + r <= h + .03:
            for i in range(n):
                x = x0 + .08 + row * r * 1.02 + r + i * 2 * r * 1.03
                rr = r * p.r.uniform(.84, 1.06)
                off = p.r.uniform(-.05, .05)
                log(p, x, y + p.r.uniform(-.012, .012), z0 + .03 + off, z0 + L - .03 + off, rr, 30 * n_ + row * 9 + i, split=(row * 5 + i) % 7 == 3)
            row, y, n = row + 1, y + r * 1.74, n - 1
        for x in (x0 + .03, split - .02):
            for z in (z0 + .1, z1 - .1):
                S.rbox(p, x - .045, x + .045, 0, h * .78, z - .045, z + .045, TIMBER + TURN, (.38, .25, .15), r=.02)
        for z in (z0 + .1, z1 - .1):
            p.tube([(x0 + .03, h * .7, z), (x0 + .3, h * .55, z), (split - .02, h * .7, z)], .012, FABRIC, (.7, .58, .38), 5)
        # the stones: lumps of the same cliff, piled
        w = x1 - split
        for i, (u, v, sx, sy, yy) in enumerate(((.24, .5, .95, .78, 0), (.66, .48, 1.05, .72, 0), (.89, .5, .55, .5, 0), (.34, .52, .82, .66, .6), (.69, .5, .86, .72, .58), (.5, .48, .72, .62, 1.15), (.3, .5, .42, .34, 1.14))):
            ruins.boulder(p, (split + w * u, yy - .05, z0 + L * v), (min(w * .5, sx), sy, L * p.r.uniform(.9, 1.06)), 40 * n_ + 11 + i, i > 3, 3, (.92, .86, .74))
        # chopping block, the axe left in it
        side = 1 if n_ == 0 else -1
        c = Vector((x0 + 1.25, 0, z1 + .42))
        p.lathe([(0, 0), (.24, 0), (.21, .06), (.19, .34), (.2, .4), (0, .4)], 16, TIMBER + TURN, (.46, .33, .23), at=c)
        for k, (rr, tone) in enumerate(((.18, (1, .8, .55)), (.12, (.84, .62, .4)), (.07, (.98, .78, .52)))):
            p.lathe([(rr, 0), (0, .001)], 16, TIMBER, tone, at=c + Vector((0, .402 + k * .001, 0)))
        S.shell(p, [(c.x - .02, .37), (c.x + .015, .38), (c.x + .085, .52), (c.x + .06, .58), (c.x - .08, .55), (c.x - .1, .47)], c.z - .014, c.z + .014, PAINT + SHINY + TURN, (.42, .44, .47), r=.008)
        p.tube([(c.x - .02, .53, c.z), (c.x - .22, .7, c.z + .02), (c.x - .46, .86, c.z + .05)], lambda t: .02 + .008 * t, TIMBER, (.7, .48, .28), 8)
        for k in range(3):
            log(p, c.x + .55 + k * .22, .09, z1 + .2 + (k % 2) * .14, z1 + .68, .09, 77 + k, split=True)
        small(p)
        for _ in range(130):
            x, z, a = p.r.gauss(c.x, .55), z1 + abs(p.r.gauss(.3, .3)), p.r.random() * 6
            k = p.r.uniform(.02, .055)
            p.add([(x - math.cos(a) * k, .01, z - math.sin(a) * k), (x + math.sin(a) * k * .35, .016, z - math.cos(a) * k * .35), (x + math.cos(a) * k, .01, z + math.sin(a) * k)], [(0, 1, 2)], TIMBER, shade((.95, .74, .46), p.r.uniform(.6, 1.1)), up=True)
        for i in range(7):
            x, z = p.r.uniform(x0, x1), p.r.choice((z0 - p.r.uniform(.02, .16), z1 + p.r.uniform(.02, .16)))
            details.mushroom(p, x, 0, z, p.r.uniform(.6, 1.2))
        for _ in range(24):
            S.tuft(p, p.r.uniform(x0 - .15, x1 + .15), p.r.choice((z0 - .08, z1 + .08)), p.r.uniform(.08, .2), 8)
        for i in range(20):
            ruins.boulder(p, (p.r.uniform(split, x1 + .2), -.02, p.r.choice((z0 - .2, z1 + .2)) + p.r.uniform(-.12, .12)), (p.r.uniform(.05, .15), p.r.uniform(.04, .09), p.r.uniform(.05, .13)), 850 + i, False, 1, (.9, .84, .72))
        small(p, False)


# ------------------------------------------------------------------- pergola
def lilac(p, at, n=34, L=.34):
    """A hanging cluster of wisteria."""
    at = Vector(at)
    p.tube([at, at + Vector((.01, -L, 0))], .004, LEAF, (.5, .62, .3), 3)
    for i in range(n):
        t = i / n
        a = i * 2.39996
        w = .065 * (1 - t) ** .7 + .012
        q = at + Vector((math.cos(a) * w, -L * t - .02, math.sin(a) * w))
        p.leaf(q, (math.cos(a), -.2, math.sin(a)), .038 * (1 - t * .4), shade(((.66, .48, .9), (.8, .66, .97), (.55, .38, .82))[i % 3], p.r.uniform(.85, 1.15)), PAINT, 1.25)


@piece('Pergola piers')
def piers(p, B):
    stone, warm, wood = (.93, .88, .77), (.94, .84, .66), (.5, .34, .2)
    for n_, (x0, x1, _, h, z0, z1) in enumerate(B):
        cx, cz = (x0 + x1) / 2, (z0 + z1) / 2
        for k, y0, y1 in ((.0, 0, .2), (.05, .2, .27), (.1, .27, .32)):
            S.rbox(p, x0 + k, x1 - k, y0, y1, z0 + k, z1 - k, MARBLE, stone, r=.02)
        S.rbox(p, x0 + .2, x1 - .2, .32, h - .34, z0 + .2, z1 - .2, CONC, (.6, .54, .44), r=.02, seg=1)
        courses = 5
        ch = (h - .34 - .32) / courses
        for j in range(courses):
            y0, y1 = .32 + j * ch + .008, .32 + (j + 1) * ch - .008
            # long faces
            for face, sign in ((x0 + .16, -1), (x1 - .16, 1)):
                z = z0 + .46
                first = True
                while z < z1 - .47:
                    L = min(p.r.uniform(.55, .9) * (.6 if first and j % 2 else 1), z1 - .46 - z)
                    S.rbox(p, face - .065, face + .065, y0, y1, z + .007, z + L - .007, ASHLAR, shade(warm, p.r.uniform(.85, 1.1)), r=.026, seg=2)
                    z += L
                    first = False
            for face in (z0 + .16, z1 - .16):
                xa, xb = x0 + .46, x1 - .46
                for k in range(2):
                    S.rbox(p, xa + (xb - xa) * k / 2 + .007, xa + (xb - xa) * (k + 1) / 2 - .007, y0, y1, face - .065, face + .065, ASHLAR, shade(warm, p.r.uniform(.85, 1.1)), r=.026)
            # quoins, long and short turn about
            for sx, x in ((1, x0 + .07), (-1, x1 - .07)):
                for sz, z in ((1, z0 + .07), (-1, z1 - .07)):
                    a, b = (.46, .34) if j % 2 else (.34, .46)
                    S.rbox(p, min(x, x + sx * a), max(x, x + sx * a), y0, y1, min(z, z + sz * b), max(z, z + sz * b), MARBLE, shade(stone, p.r.uniform(.92, 1.03)), r=.028)
        for k, y0, y1 in ((.08, h - .34, h - .28), (.04, h - .28, h - .18), (.0, h - .18, h - .06), (.05, h - .06, h)):
            S.rbox(p, x0 + k, x1 - k, y0, y1, z0 + k, z1 - k, MARBLE, stone, r=.024)
        for i in range(int((z1 - z0 - .3) / .16)):  # dentils
            z = z0 + .15 + i * .16
            for x in (x0 + .05, x1 - .05):
                S.rbox(p, x - .035, x + .035, h - .335, h - .28, z, z + .085, MARBLE, stone, r=.01, seg=1)
        weather(p, amount=.12) if n_ == len(B) - 1 else None
        # a spout in an arched niche, facing the lawn
        s = 1 if cx < 0 else -1
        face = x1 - .085 if s > 0 else x0 + .085
        arch = [(cz - .42, .46), (cz + .42, .46), (cz + .42, 1.4)] + [(cz + math.cos(t) * .42, 1.4 + math.sin(t) * .42) for t in (i / 12 * math.pi for i in range(1, 12))] + [(cz - .42, 1.4)]
        S.shell(p, arch, face - .012, face + .012, CONC, (.5, .45, .38), r=.006, seg=1, axis='x')
        out = face + s * .03
        p.tube([(out, v, u) for u, v in arch + arch[:1]], .042, MARBLE, stone, 8)
        S.rbox(p, out - .05, out + .05, 1.78, 1.9, cz - .08, cz + .08, MARBLE, stone, r=.02)
        for i in range(16):
            a = i / 16 * math.tau
            S.dome(p, (out, 1.22 + math.sin(a) * .15, cz + math.cos(a) * .15), (s, math.sin(a) * .5, math.cos(a) * .5), .045, .075, MARBLE, shade(stone, .9), 6)
        S.dome(p, (out - s * .01, 1.22, cz), (s, 0, 0), .13, .1, MARBLE, stone, 18)
        S.dome(p, (out + s * .08, 1.18, cz), (s, -.2, 0), .055, .05, MARBLE, stone, 12)
        for dz in (-.05, .05):
            S.dome(p, (out + s * .085, 1.255, cz + dz), (s, 0, 0), .017, .01, PAINT, (.3, .26, .2), 8)
        S.puck(p, (out + s * .11, 1.15, cz), (s, 0, 0), .03, .05, PAINT + SHINY + TURN, (.45, .36, .2), 10)
        p.tube([(out + s * .16, 1.15, cz), (out + s * .2, 1.0, cz), (out + s * .2, .66, cz)], .012, GLASSY, (.55, .8, .86), 5)
        S.shell(p, [(.5, cz - .34), (.66, cz - .42), (.66, cz + .42), (.5, cz + .34)], 0, .1, MARBLE, stone, r=.01) if False else None
        lip = out + s * .26
        for a, b, c, d in ((out, lip, .5, .56), (lip - s * .06, lip, .56, .66)):
            S.rbox(p, min(a, b), max(a, b), c, d, cz - .42, cz + .42, MARBLE, stone, r=.02)
        for dz in (-.39, .39):
            S.rbox(p, min(out, lip), max(out, lip), .56, .66, cz + dz - .03, cz + dz + .03, MARBLE, stone, r=.02)
        p.add([(out, .62, cz - .36), (lip - s * .06, .62, cz - .36), (lip - s * .06, .62, cz + .36), (out, .62, cz + .36)], [(0, 1, 2, 3)], GLASSY, (.3, .62, .68), up=True)
        S.rbox(p, min(out, lip - s * .05), max(out, lip - s * .05), .32, .5, cz - .12, cz + .12, MARBLE, stone, r=.04)
        # the timber pergola on top
        for x in (x0 + .25, x1 - .25):
            for z in (z0 + .1, z1 - .1):
                S.rbox(p, x - .05, x + .05, h - .01, h + .09, z - .05, z + .05, TIMBER, shade(wood, .7), r=.012)
            S.rbox(p, x - .06, x + .06, h + .08, h + .2, z0 - .12, z1 + .12, TIMBER, wood, r=.02)
        for i in range(9):
            z = z0 + .15 + i * (z1 - z0 - .3) / 8
            end = [(x0 - .3, h + .26), (x0 - .22, h + .2), (x0 - .08, h + .2), (x1 + .08, h + .2), (x1 + .22, h + .2), (x1 + .3, h + .26), (x1 + .3, h + .32), (x0 - .3, h + .32)]
            S.shell(p, end, z - .04, z + .04, TIMBER, shade(wood, p.r.uniform(.85, 1.15)), r=.012)
        # wisteria and ivy
        for k, x in enumerate((x0 + .3, x1 - .4)):
            path = [(x, h + .33, z0 + .1 + k * .3), (x + .2, h + .36, z0 + 1.2), (x - .05, h + .34, cz), (x + .25, h + .37, z1 - 1.3), (x, h + .34, z1 - .2)]
            S.ivy(p, path, 240, .22, .075, .016, (0, 1, 0))
        for i in range(30):
            z = p.r.uniform(z0 + .1, z1 - .1)
            x = p.r.choice((x0 - .06 - p.r.random() * .1, x1 + .06 + p.r.random() * .1, p.r.uniform(x0 + .2, x1 - .2)))
            y = h + .2 if x < x0 or x > x1 else h + .34
            if x0 < x < x1:
                S.tuft(p, x, z, .09, 6, (.5, .7, .3), h)
            else:
                lilac(p, (x, y, z), 30, p.r.uniform(.24, .46))
        small(p)
        twist = [(face + s * .1, 0, z0 + .42), (face + s * .13, .55, z0 + .7), (face + s * .1, 1.2, z0 + .5), (face + s * .11, 1.9, z0 + .72), (face + s * .06, h + .2, z0 + .6)]
        S.ivy(p, twist, 150, .2, .065, .022, (s, 0, 0))
        S.ivy(p, [(2 * cx - a, b, z1 - (c - z0)) for a, b, c in twist], 130, .2, .065, .02, (-s, 0, 0))
        lx = face + s * .17
        for z in (z0 + 1.15, z1 - 1.15):
            p.tube([(face, 1.92, z), (lx, 1.98, z), (lx, 1.9, z)], .014, PAINT, S.IRON, 5)
            p.lathe([(0, .16), (.1, .1), (.09, .09), (.02, .09)], 6, PAINT, S.IRON, at=(lx, 1.72, z))
            p.lathe([(.05, -.08), (.075, -.05), (.08, .1)], 6, PAINT + GLOW, (1, .72, .34), at=(lx, 1.72, z))
            p.lathe([(0, -.11), (.055, -.09), (.055, -.075)], 6, PAINT, S.IRON, at=(lx, 1.72, z))
        for _ in range(60):
            x, z = p.r.uniform(x0 - .5, x1 + .5), p.r.uniform(z0 - .3, z1 + .3)
            if not (x0 < x < x1 and z0 < z < z1):
                p.leaf((x, .012, z), (0, 1, 0), .028, (.72, .55, .92), PAINT, 1.2)
        for _ in range(20):
            x = p.r.choice((x0 - .06, x1 + .06))
            S.tuft(p, x, p.r.uniform(z0, z1), p.r.uniform(.07, .17), 7)
        small(p, False)


# ---------------------------------------------------------------- boathouse
@piece('Stilt boathouse')
def boathouse(p, B):
    x0, x1, y0, y1, z0, z1 = B[0]
    teal, white, wood = (.45, .88, .86), (.92, .9, .82), (.55, .38, .23)
    deck, eave = y0 + .7, y0 + 2.1
    mid, xm = (z0 + z1) / 2, (x0 + x1) / 2
    for x in (x0 + .18, xm, x1 - .18):
        for z in (z0 + .18, z1 - .18):
            p.tube([(x, y0 - .1, z), (x, deck, z)], .11, TIMBER + TURN, (.36, .25, .16), 12)
            S.ring(p, (x, y0 + .32, z), (0, 1, 0), .11, .022, LEAF, (.3, .42, .22), 14, 5)
            S.ring(p, (x, deck - .12, z), (0, 1, 0), .118, .014, PAINT, S.IRON, 14, 4)
            for i in range(14):  # barnacles
                a = p.r.random() * math.tau
                S.dome(p, (x + math.cos(a) * .108, y0 + p.r.uniform(.02, .26), z + math.sin(a) * .108), (math.cos(a), 0, math.sin(a)), p.r.uniform(.012, .026), .018, CONC, (.86, .84, .76), 6)
    for z in (z0 + .18, z1 - .18):
        for a, b in (((x0, .05), (xm, deck - y0 - .1)), ((xm, deck - y0 - .1), (x1, .05))):
            p.tube([(a[0] + (.18 if a[0] == x0 else 0), y0 + a[1], z), (b[0] - (.18 if b[0] == x1 else 0), y0 + b[1], z)], .045, TIMBER, (.4, .28, .18), 7)
    S.rbox(p, x0, x1, deck - .02, deck + .06, z0, z1, TIMBER, (.34, .23, .15), r=.012, seg=1)
    n = int((x1 - x0) / .17)
    for i in range(n):
        u = x0 + i * (x1 - x0) / n
        S.rbox(p, u + .006, u + (x1 - x0) / n - .006, deck + .055, deck + .14, z0 - .02 - p.r.random() * .02, z1 + .02 + p.r.random() * .02, TIMBER, shade((.72, .52, .32), p.r.uniform(.78, 1.12)), r=.012, seg=1)
        for z in (z0 + .08, z1 - .08):
            S.bolts(p, [(u + (x1 - x0) / n / 2, deck + .14, z)], (0, 1, 0), .012, (.3, .26, .22))
    # weatherboards, each lapped over the one below
    a, b, c, d = x0 + .18, x1 - .18, z0 + .2, z1 - .2
    boards = 9
    bh = (eave - deck - .14) / boards
    S.rbox(p, a + .03, b - .03, deck + .14, eave, c + .03, d - .03, TIMBER, shade(teal, .5), r=.01, seg=1)
    for j in range(boards):
        y = deck + .14 + j * bh
        for z, s in ((c, -1), (d, 1)):
            S.rbox(p, a, b, y, y + bh + .012, z - .012, z + .012, TIMBER, shade(teal, p.r.uniform(.82, 1.1)), r=.005, seg=1, rot=rot('X', -s * 7))
        for x, s in ((a, -1), (b, 1)):
            S.rbox(p, x - .012, x + .012, y, y + bh + .012, c, d, TIMBER, shade(teal, p.r.uniform(.82, 1.1)), r=.005, seg=1, rot=rot('Z', s * 7))
    for x in (a, b):
        for z in (c, d):
            S.rbox(p, x - .045, x + .045, deck + .14, eave, z - .045, z + .045, TIMBER, white, r=.012)
    ridge = y1 - .08
    S.shell(p, [(c, eave), (d, eave), (mid, ridge)], a, b, TIMBER, shade(teal, .85), r=.008, seg=1, axis='x')
    for x in (a - .008, b + .008):
        for k in range(1, 6):
            y = eave + k * (ridge - eave) / 6
            half = (d - c) / 2 * (1 - k / 6)
            S.seam(p, [(x, y, mid - half), (x, y, mid + half)], .007, col=(.08, .18, .18))
        S.ring(p, (x, eave + .26, mid), (1, 0, 0), .13, .03, TIMBER, white, 20, 6)
        S.puck(p, (x, eave + .26, mid), (-1 if x < xm else 1, 0, 0), .11, .012, PAINT + GLOW, (.98, .74, .36), 18)
    # tiled roof in courses, with ridge tiles and bargeboards
    over = .2
    for s in (-1, 1):
        top = Vector((0, y1 - .02, mid))
        foot = Vector((0, eave - .06, mid + s * ((z1 - z0) / 2 + .06)))
        down = foot - top
        rows = 7
        for k in range(rows):
            q0 = top + down * (k / rows)
            q1 = top + down * ((k + 1.12) / rows)
            x = x0 - over + .02 + (k % 2) * .09
            while x < x1 + over - .1:
                w = min(.2, x1 + over - x)
                lift = .014 + p.r.random() * .008
                p.add([(x, q0.y, q0.z), (x + w - .008, q0.y, q0.z), (x + w - .008, q1.y + lift, q1.z), (x + w / 2, q1.y + lift + .012, q1.z), (x, q1.y + lift, q1.z),
                       (x, q1.y, q1.z), (x + w - .008, q1.y, q1.z)],
                      [(0, 1, 2, 3, 4) if s < 0 else (4, 3, 2, 1, 0), (4, 3, 2, 6, 5) if s < 0 else (5, 6, 2, 3, 4)], TILE, shade((.95, .72, .58), p.r.uniform(.72, 1.18)))
                x += .2
        for x in (x0 - over + .03, x1 + over - .03):
            S.bar(p, (x, top.y - .05, top.z), (x, foot.y - .05, foot.z), .04, TIMBER, white, 4)
        S.bar(p, (x0 - over, foot.y - .03, foot.z), (x1 + over, foot.y - .03, foot.z), .04, PAINT + SHINY + TURN, (.3, .32, .34), 8)
    for i in range(int((x1 - x0 + 2 * over) / .24)):
        x = x0 - over + i * .24
        p.tube([(x, y1 - .005, mid), (x + .26, y1 + .006, mid)], .062, TILE, shade((.9, .66, .52), p.r.uniform(.8, 1.15)), 10)
    # door, window with shutters, lantern and lifebuoy on the side facing the house
    f = c - .03
    for i in range(4):
        S.rbox(p, a + .3 + i * .19, a + .48 + i * .19, deck + .14, eave - .14, f - .02, f + .01, TIMBER + TURN, shade(white, p.r.uniform(.86, 1.0)), r=.007, seg=1)
    for y in (deck + .34, eave - .4):
        S.rbox(p, a + .29, a + 1.06, y, y + .08, f - .038, f - .02, TIMBER, shade(white, .8), r=.006)
        S.rbox(p, a + .29, a + .56, y + .025, y + .055, f - .045, f - .037, PAINT, S.IRON, r=.003)
    S.ring(p, (a + .95, deck + .72, f - .035), (0, 0, 1), .04, .01, METAL, (.75, .58, .25), 12, 5)
    S.shell(p, [(a + .22, eave - .12), (a + 1.14, eave - .12), (a + .68, eave + .03)], f - .09, f + .02, TIMBER, white, r=.012)
    wa, wb = b - 1.32, b - .55
    wy0, wy1 = deck + .6, deck + 1.14
    S.rbox(p, wa, wb, wy0, wy1, f - .008, f + .02, PAINT + GLOW, (.98, .72, .36), r=.004, seg=1)
    for u0, u1, v0, v1 in ((wa - .05, wb + .05, wy0 - .05, wy0), (wa - .05, wb + .05, wy1, wy1 + .06), (wa - .05, wa, wy0, wy1), (wb, wb + .05, wy0, wy1), ((wa + wb) / 2 - .015, (wa + wb) / 2 + .015, wy0, wy1), (wa, wb, (wy0 + wy1) / 2 - .015, (wy0 + wy1) / 2 + .015)):
        S.rbox(p, u0, u1, v0, v1, f - .045, f - .01, TIMBER, white, r=.008, seg=1)
    for u, sign in ((wa - .06, -1), (wb + .06, 1)):
        for i in range(8):
            S.rbox(p, min(u, u + sign * .24), max(u, u + sign * .24), wy0 + i * .068, wy0 + i * .068 + .055, f - .04, f - .018, TIMBER, (.82, .3, .2), r=.006, seg=1)
    S.rbox(p, wa - .08, wb + .08, wy0 - .16, wy0 - .06, f - .15, f - .02, TIMBER, wood, r=.018)
    for i in range(46):
        x = p.r.uniform(wa - .05, wb + .05)
        p.leaf((x, wy0 - .04 + p.r.random() * .07, f - .09 + p.r.uniform(-.05, .05)), (0, 1, -.5), .045, shade(GREENS[p.r.randrange(4)], p.r.uniform(.8, 1.3)))
        if i % 3 == 0:
            rose(p, (x, wy0 + .02, f - .14), (0, .6, -1), .028, ((.92, .2, .25), (1, .85, .3), (.95, .5, .7))[i % 9 // 3])
    ring = Vector((a + 1.52, deck + .78, f - .06))
    S.ring(p, ring, (0, 0, 1), .23, .06, PAINT, (.95, .36, .14), 32, 12)
    for i in range(4):
        q = i * math.pi / 2 + math.pi / 4
        S.ring(p, ring + Vector((math.cos(q) * .23, math.sin(q) * .23, 0)), (-math.sin(q), math.cos(q), 0), .063, .016, PAINT, white, 14, 5)
    lx = b - .22
    p.tube([(lx, deck + 1.3, f), (lx, deck + 1.36, f - .18), (lx, deck + 1.26, f - .18)], .012, PAINT, S.IRON, 5)
    p.lathe([(0, .11), (.08, .06), (.02, .06)], 6, PAINT, S.IRON, at=(lx, deck + 1.14, f - .18))
    p.lathe([(.04, -.07), (.06, -.04), (.062, .065)], 6, PAINT + GLOW, (1, .74, .36), at=(lx, deck + 1.14, f - .18))
    details.word(p, 'BOATS', (xm + .2, eave - .11, f - .026), (-1, 0, 0), (0, 1, 0), .022, white)
    # nets on one end, oars on the other
    for i in range(12):
        u = c + .15 + i * (d - c - .3) / 11
        p.tube([(a - .045, eave - .15, u), (a - .09, deck + .7, u + .12), (a - .05, deck + .28, u + .24)], .0055, FABRIC, (.62, .52, .34), 3)
        p.tube([(a - .045, eave - .15, u + .24), (a - .09, deck + .7, u + .12), (a - .05, deck + .28, u)], .0055, FABRIC, (.62, .52, .34), 3)
    for k, z in enumerate((c + .3, c + .9, d - .3)):
        S.dome(p, (a - .09, deck + .6 + k % 2 * .2, z), (-1, 0, 0), .085, .09, PAINT, ((.2, .5, .4), (.9, .55, .15), (.85, .2, .15))[k], 14)
    for y in (deck + .5, deck + .86):
        S.rbox(p, b + .01, b + .09, y, y + .05, c + .15, d - .15, TIMBER, wood, r=.012)
    for k, z in enumerate((c + .45, c + .85)):
        S.bar(p, (b + .12, deck + .2, z), (b + .12, eave - .2, z + .25), .022, TIMBER, (.75, .55, .34), 8)
        S.shell(p, S.fillet([(z - .05, deck + .16, .04), (z + .07, deck + .15, .04), (z + .13, deck + .52, .03), (z + .03, deck + .53, .03)], 4), b + .1, b + .14, TIMBER, ((.8, .2, .15), (.15, .35, .6))[k], r=.01, axis='x')
    # steps, a barrel, rope and the vane
    for k in range(3):
        y = y0 + .16 + k * .2
        S.rbox(p, x0 - .04, x0 + .52, y, y + .055, z0 - .06 - (2 - k) * .2, z0 + .14 - (2 - k) * .2, TIMBER, wood, r=.012)
    for x in (x0 - .03, x0 + .5):
        S.bar(p, (x, y0, z0 - .5), (x, deck + .1, z0 + .08), .032, TIMBER, shade(wood, .7), 4)
    bx, bz = x1 - .2, z0 + .02
    p.lathe([(0, 0), (.12, 0), (.15, .12), (.155, .2), (.15, .28), (.12, .4), (0, .4)], 16, TIMBER, (.5, .3, .16), at=(bx, deck + .14, bz))
    for y, r in ((.05, .135), (.35, .135)):
        S.ring(p, (bx, deck + .14 + y, bz), (0, 1, 0), r, .01, PAINT, S.IRON, 20, 4)
    details.rope_coil(p, x0 + .25, deck + .14, z0 + .08, .13, 3)
    base = Vector((xm, y1 + .02, mid))
    S.bar(p, base, base + Vector((0, .4, 0)), .012, PAINT, S.IRON, 6)
    for dx, dz in ((.16, 0), (0, .16)):
        S.bar(p, base + Vector((-dx, .18, -dz)), base + Vector((dx, .18, dz)), .007, PAINT, S.IRON, 4)
    S.shell(p, [(xm - .24, y1 + .42), (xm - .12, y1 + .48), (xm - .16, y1 + .42), (xm - .12, y1 + .36)], mid - .008, mid + .008, PAINT + SHINY + TURN, (.8, .62, .24), r=.003)
    S.shell(p, S.fillet([(xm - .14, y1 + .42, .02), (xm + .02, y1 + .5, .06), (xm + .2, y1 + .42, .03), (xm + .02, y1 + .34, .06)], 5), mid - .012, mid + .012, PAINT + SHINY + TURN, (.8, .62, .24), r=.008)
    small(p)
    for i in range(60):
        x = p.r.uniform(x0 - .3, x1 + .3)
        z = p.r.uniform(z0 - .5, z1 + .3)
        S.dome(p, (x, y0, z), (0, 1, 0), p.r.uniform(.02, .05), p.r.uniform(.01, .025), CONC, shade((.94, .86, .78), p.r.uniform(.7, 1.05)), 7)
    small(p, False)


# ---------------------------------------------------------------- driftwood
@piece('Driftwood')
def driftwood(p, B):
    silver = (.74, .68, .58)
    for n_, (x0, x1, y0, y1, z0, z1) in enumerate(B):
        mid, r = (z0 + z1) / 2, (z1 - z0) / 2 * 1.05
        flip = -1 if n_ else 1

        def along(t, dy=0., dz=0.):
            x = (x0 if flip > 0 else x1) + (x1 - x0) * t * flip
            return Vector((x, y0 + r * .82 + math.sin(t * 7) * .025 + dy, mid + math.sin(t * 5 + n_) * .09 + dz))

        def bleached(first):
            for i in range(first, len(p.f)):
                cols = []
                for vi in p.f[i]:
                    v = p.v[vi]
                    grain = noise.noise(Vector((v.x * 2.2, v.y * 26, v.z * 26)))
                    cols.append(tuple(Vector(silver) * (1 + grain * .5 + noise.noise(v * 4) * .2)))
                p.look[i] = (p.look[i][0], cols, False)

        first = len(p.f)
        rows = []
        for i in range(34):
            t = i / 33
            c = along(t)
            rr = r * (1.22 - .55 * t) * (1 + noise.noise(Vector((t * 9, n_, 0))) * .2)
            row = []
            for k in range(16):
                a = k / 16 * math.tau
                g = 1 + noise.noise(Vector((math.cos(a) * 3.2, math.sin(a) * 3.2, t * 3 + n_ * 5))) * .28
                v = c + Vector((0, math.sin(a) * rr * g, math.cos(a) * rr * g))
                if i == 33:
                    v.x += noise.noise(v * 30) * .18 * flip
                v.y = max(y0 - .03, v.y)
                row.append(v)
            rows.append(row)
        S.loft(p, rows, TIMBER, silver, caps=True, closed=True)
        for i in range(11):  # roots torn out of the ground
            a = i / 11 * math.tau
            root = along(.02)
            u = Vector((0, math.sin(a), math.cos(a)))
            m = root + Vector((-flip * p.r.uniform(.05, .2), 0, 0)) + u * p.r.uniform(.1, .24)
            tip = m + Vector((-flip * p.r.uniform(.02, .22), 0, 0)) + u * p.r.uniform(.03, .14) + Vector((p.r.uniform(-.06, .06), p.r.uniform(-.06, .06), p.r.uniform(-.08, .08)))
            for v in (m, tip):
                v.y = max(y0 + .012, v.y)
            p.tube([root, root.lerp(m, .6) + u * .04, m, m.lerp(tip, .5) + Vector((0, .03, 0)), tip], lambda t: .052 * (1 - t) ** .8 + .007, TIMBER, silver, 7)
        for t, s, L in ((.3, 1, .55), (.52, -1, .42), (.7, 1, .34)):
            a = along(t)
            b = a + Vector((flip * .2, .17, s * .2))
            c = b + Vector((flip * L * .55, .05, s * L * .5))
            p.tube([a, b, c], lambda t: r * .42 * (1 - t) + .02, TIMBER, silver, 8)
            ruins.splinters(p, c, (flip, .2, s), 6, silver, .1, .018)
        bleached(first)
        for t in (.22, .44, .63):
            S.ring(p, along(t, r * .55, r * .5), (0, .7, .7), .04, .014, TIMBER, (.34, .26, .18), 12, 5)
        for i in range(3):
            S.seam(p, [along(.1 + i * .28 + k * .045, r * (1.1 - (.1 + i * .28) * .5), math.sin(k * 2 + i) * .02) for k in range(5)], .006, col=(.2, .16, .12))
        small(p)
        for i in range(14):  # weed thrown over it
            t = p.r.uniform(.05, .95)
            s = p.r.choice((-1, 1))
            rr = r * (1.22 - .55 * t) * 1.13
            lean = p.r.uniform(-.05, .05)
            tone = shade((.42, .46, .18), p.r.uniform(.7, 1.3))
            line = [along(t + lean * k / 7, math.cos(k * .34) * rr, s * math.sin(k * .34) * rr) for k in range(int(p.r.uniform(4, 8)))]
            for v in line:
                v.y = max(y0 + .012, v.y)
            u = Vector((.022, 0, 0))
            for a, b in zip(line, line[1:]):
                p.add([a - u, a + u, b + u * .8, b - u * .8], [(0, 1, 2, 3)], LEAF, tone, up=True)
        for i in range(36):
            x, z = p.r.uniform(x0 - .5, x1 + .5), mid + p.r.choice((-1, 1)) * p.r.uniform(.2, .75)
            k = i % 3
            if k == 0:  # scallop
                for j in range(7):
                    a = -1.1 + j * .37
                    q = p.r.uniform(.026, .045)
                    p.tube([(x, y0 + .006, z), (x + math.sin(a) * q * .6, y0 + .022, z + math.cos(a) * q * .6), (x + math.sin(a) * q, y0 + .01, z + math.cos(a) * q)], lambda t: .002 + .008 * t, PAINT, shade((.96, .82, .74), .9 + j % 2 * .1), 4)
            elif k == 1:
                S.dome(p, (x, y0, z), (0, 1, 0), p.r.uniform(.02, .04), .02, CONC, shade((.8, .76, .68), p.r.uniform(.6, 1.1)), 8)
            else:
                p.tube([(x, y0 + .01, z), (x + p.r.uniform(-.14, .14), y0 + .012, z + p.r.uniform(-.14, .14))], .007, TIMBER, silver, 5)
        c = along(.8, 0, .36 * flip)
        for j in range(5):  # a starfish
            a = j * math.tau / 5 + .3
            p.tube([(c.x, y0 + .022, c.z), (c.x + math.cos(a) * .065, y0 + .018, c.z + math.sin(a) * .065), (c.x + math.cos(a + .12) * .13, y0 + .008, c.z + math.sin(a + .12) * .13)], lambda t: .03 * (1 - t) + .004, PAINT, (.94, .44, .16), 7)
        S.pebbles(p, x0 - .6, x1 + .6, z0 - .6, z1 + .6, 40, .03, (.75, .68, .55), y0)
        small(p, False)


# ---------------------------------------------------------- smugglers' crates
def plank_crate(p, x0, x1, y0, y1, z0, z1, col, stencil=None):
    """A shipping crate: boards with gaps on a dark inside, battens and nails."""
    S.rbox(p, x0 + .03, x1 - .03, y0 + .03, y1 - .03, z0 + .03, z1 - .03, TIMBER, shade(col, .35), r=.008, seg=1)
    n = max(3, int((y1 - y0) / .15))
    h = (y1 - y0) / n
    for i in range(n):
        a, b = y0 + i * h + .006, y0 + (i + 1) * h - .006
        for z in (z0 + .008, z1 - .032):
            S.rbox(p, x0 + .012, x1 - .012, a, b, z, z + .024, TIMBER, shade(col, p.r.uniform(.8, 1.14)), r=.008, seg=1)
        for x in (x0 + .008, x1 - .032):
            S.rbox(p, x, x + .024, a, b, z0 + .03, z1 - .03, TIMBER, shade(col, p.r.uniform(.8, 1.14)), r=.008, seg=1)
    m = max(3, int((z1 - z0) / .16))
    for i in range(m):
        S.rbox(p, x0 + .012, x1 - .012, y1 - .03, y1 - .006, z0 + i * (z1 - z0) / m + .006, z0 + (i + 1) * (z1 - z0) / m - .006, TIMBER, shade(col, p.r.uniform(.9, 1.2)), r=.007, seg=1)
    batten = shade(col, .72)
    for x in (x0, x1 - .075):
        for z in (z0 - .004, z1 - .018):
            S.rbox(p, x, x + .075, y0, y1, z, z + .022, TIMBER + TURN, batten, r=.007, seg=1)
            S.bolts(p, [(x + .037, y, z + (.022 if z > z0 + .1 else 0)) for y in (y0 + .06, y1 - .06)], (0, 0, 1 if z > z0 + .1 else -1), .012, (.2, .18, .16))
        for z in (z0, z1 - .075):
            S.rbox(p, x, x + .075, y1 - .008, y1 + .012, z, z + .075, TIMBER, batten, r=.006, seg=1)
    for z in (z0 - .004, z1 - .018):
        for y in (y0, y1 - .07):
            S.rbox(p, x0 + .075, x1 - .075, y, y + .07, z, z + .022, TIMBER, batten, r=.007, seg=1)
        S.bar(p, (x0 + .08, y0 + .08, z + .011), (x1 - .08, y1 - .08, z + .011), .024, TIMBER, batten, 4)
    if stencil:
        details.word(p, stencil, ((x0 + x1) / 2, (y0 + y1) / 2, z0 - .012), (-1, 0, 0), (0, 1, 0), .02, (.1, .07, .05))


@piece("Smugglers' crates")
def smugglers(p, B):
    wood = (.68, .47, .27)
    for n_, (x0, x1, y0, y1, z0, z1) in enumerate(B):
        xm, step = (x0 + x1) / 2, y0 + .7
        plank_crate(p, x0, xm - .02, y0, step, z0, z0 + .7, shade(wood, .92), 'RUM')
        plank_crate(p, xm + .02, x1, y0, step - .04, z0 + .09, z0 + .8, shade(wood, .8), 'SL-1000')
        plank_crate(p, x0 + .06, xm + .12, y0, step - .02, z1 - .57, z1, wood)
        plank_crate(p, x0 + .2, x1 - .42, step, y1, z0 + .2, z1 - .34, shade(wood, 1.08), 'TEA')
        # a barrel fills the last corner
        bx, bz = x1 - .3, z1 - .3
        p.lathe([(0, 0), (.22, 0), (.25, .05), (.28, .2), (.29, .34), (.28, .48), (.25, .62), (.22, .67), (.2, .63), (0, .63)], 22, TIMBER + TURN, (.52, .32, .17), at=(bx, y0, bz))
        for y, r in ((.07, .258), (.2, .283), (.48, .283), (.61, .256)):
            S.ring(p, (bx, y0 + y, bz), (0, 1, 0), r, .013, PAINT, (.2, .14, .1), 26, 4)
        for i in range(14):
            a = i / 14 * math.tau
            p.tube([(bx + math.cos(a) * r, y0 + y, bz + math.sin(a) * r) for y, r in ((.02, .236), (.2, .284), (.34, .293), (.48, .284), (.66, .228))], .004, FABRIC, (.14, .08, .04), 3)
        S.puck(p, (bx, y0 + .34, bz - .29), (0, 0, -1), .03, .03, TIMBER, (.3, .18, .09), 10)
        # tarpaulin half over the top, hanging in folds
        rows = []
        for i in range(16):
            u = i / 15
            row = []
            for k in range(14):
                w = k / 13
                x = xm - .05 + u * (x1 - xm + .12)
                z = z0 + .16 + w * (z1 - z0 - .3)
                top = y1 + .02 if x < x1 - .42 else step + .03
                drop = max(0, x - (x1 - .42)) / .2
                y = top + (y1 - step) * max(0, 1 - drop) * (x >= x1 - .42) + noise.noise(Vector((x * 9, z * 9, n_))) * .035
                edge = max(0, x - (x1 - .06)) * 3.4
                row.append(Vector((x + noise.noise(Vector((z * 11, x * 5, 0))) * .03 * (edge > 0), y - edge, z)))
            rows.append(row)
        S.loft(p, rows, FABRIC, (.22, .34, .3), caps=False, closed=False)
        for k in (2, 11):
            p.tube([rows[i][k] + Vector((0, .012, 0)) for i in range(16)], .014, FABRIC, (.74, .62, .4), 5)
        # the chest, forced open
        cx, cz = x0 - .02 if n_ == 0 else x1 + .02, z0 - .4
        chest, iron = (.46, .26, .13), (.2, .19, .18)
        for a, b, c, d in ((-.3, .3, -.18, -.15), (-.3, .3, .15, .18), (-.3, -.27, -.15, .15), (.27, .3, -.15, .15)):
            S.rbox(p, cx + a, cx + b, y0 + .02, y0 + .27, cz + c, cz + d, TIMBER, chest, r=.01)
        S.rbox(p, cx - .29, cx + .29, y0 + .02, y0 + .06, cz - .17, cz + .17, TIMBER, shade(chest, .6), r=.008)
        for dx in (-.22, .22):
            for a, b in ((-.188, -.178), (.178, .188)):
                S.rbox(p, cx + dx - .03, cx + dx + .03, y0 + .015, y0 + .275, cz + a, cz + b, PAINT, iron, r=.003)
                S.bolts(p, [(cx + dx, y, cz + (a if a < 0 else b)) for y in (y0 + .05, y0 + .23)], (0, 0, -1 if a < 0 else 1), .011, (.6, .5, .3))
        hinge = Vector((cx, y0 + .27, cz + .17))
        turn = rot('X', 108)
        lid = [(-.36, 0), (-.36, .03), (-.3, .1), (-.18, .14), (-.06, .12), (0, .04), (0, 0)]
        S.shell(p, [(q, w) for q, w in lid], -.3, .3, TIMBER, chest, r=.012, axis='x', warp=lambda co: hinge + turn @ Vector((co.x, co.y, co.z)))
        for dx in (-.22, .22):
            p.tube([hinge + turn @ Vector((dx, w + .008, q)) for q, w in lid[:-1]], .016, PAINT, iron, 5)
        S.rbox(p, cx - .045, cx + .045, y0 + .17, y0 + .28, cz - .2, cz - .18, METAL, (.8, .64, .26), r=.008)
        heap = bmesh.new()
        blob(heap, (cx, y0 + .17, cz), (.25, .085, .13), None, 3)
        S.finish_bm(p, heap, PAINT + SHINY + TURN, (.9, .66, .2))
        for i in range(120):
            if i < 70:
                x, z = cx + p.r.uniform(-.22, .22), cz + p.r.uniform(-.11, .11)
                y = y0 + .17 + .085 * max(0, 1 - ((x - cx) / .25) ** 2 - ((z - cz) / .13) ** 2) ** .5 + p.r.random() * .012
            else:
                x, z, y = cx + p.r.gauss(0, .3), cz - .22 - abs(p.r.gauss(0, .2)), y0 + .004
            S.puck(p, (x, y, z), (p.r.uniform(-.4, .4), 1, p.r.uniform(-.4, .4)), .026, .007, PAINT + SHINY + TURN, shade((1, .76, .24), p.r.uniform(.75, 1.15)), 9)
        for i, col in enumerate(((.8, .05, .1), (.1, .45, .85), (.1, .7, .35))):
            S.dome(p, (cx - .12 + i * .12, y0 + .25, cz - .02 + (i % 2) * .07), (0, 1, 0), .028, .03, PAINT + SHINY + TURN, col, 6)
        p.tube([(cx + .1 + math.sin(i * .5) * .05, y0 + .26 - (i > 8) * (i - 8) * .02, cz - .06 - i * .012) for i in range(16)], .011, PAINT + SHINY + TURN, (.95, .93, .86), 6)
        p.lathe([(.05, 0), (.012, .015), (.012, .08), (.045, .11), (.055, .18), (.048, .18), (.038, .115), (0, .1)], 14, PAINT + SHINY + TURN, (.9, .68, .24), at=(cx + .4, y0, cz - .12))
        # lantern, bottles, rope and a flag
        lx, lz = x0 + .3, z0 + .14
        p.lathe([(0, 0), (.085, 0), (.085, .03), (.05, .045)], 8, PAINT, S.IRON, at=(lx, step, lz))
        p.lathe([(.05, .045), (.07, .09), (.065, .17), (.045, .2)], 12, PAINT + GLOW, (1, .72, .32), at=(lx, step, lz))
        p.lathe([(.09, .2), (.05, .245), (.02, .26), (0, .265)], 8, PAINT, S.IRON, at=(lx, step, lz))
        for a in range(4):
            q = a * math.pi / 2 + .8
            S.bar(p, (lx + math.cos(q) * .075, step + .03, lz + math.sin(q) * .075), (lx + math.cos(q) * .075, step + .2, lz + math.sin(q) * .075), .006, PAINT, S.IRON, 4)
        S.ring(p, (lx, step + .3, lz), (0, 0, 1), .045, .007, PAINT, S.IRON, 14, 4)
        for i in range(3):
            x = xm - .3 + i * .1
            p.lathe([(0, 0), (.038, 0), (.04, .15), (.016, .2), (.015, .27), (.02, .28), (0, .28)], 10, PAINT + SHINY + TURN, ((.06, .2, .09), (.26, .1, .04), (.06, .16, .1))[i], at=(x, y1, z0 + .3 + (i % 2) * .08))
            S.ring(p, (x, y1 + .09, z0 + .3 + (i % 2) * .08), (0, 1, 0), .041, .022, PAINT, (.9, .86, .72), 12, 3)
        details.rope_coil(p, x1 - .3, y0 + .67, z1 - .3, .17, 4)
        for i in range(3):
            details.lying_bottle(p, x0 + p.r.uniform(-.3, 1.6), y0, z0 - p.r.uniform(.1, .7), p.r.uniform(0, 360), ((.1, .3, .12), (.35, .18, .05))[i % 2])
        small(p)
        for i in range(40):
            S.dome(p, (p.r.uniform(x0 - .6, x1 + .6), y0, p.r.uniform(z0 - .8, z1 + .4)), (0, 1, 0), p.r.uniform(.015, .045), p.r.uniform(.008, .022), CONC, shade((.92, .86, .76), p.r.uniform(.65, 1.05)), 6)
        S.pebbles(p, x0 - .6, x1 + .6, z0 - .8, z1 + .5, 30, .03, (.75, .68, .55), y0)
        small(p, False)


# ------------------------------------------------- more on the party things
def more_planter(p):
    weather(p, amount=.1, moss=False)
    small(p)
    for _ in range(14):
        S.tuft(p, p.r.uniform(-1.32, 1.32), p.r.choice((-.53, .53)), p.r.uniform(.07, .15), 7)
    for _ in range(50):
        x, z = p.r.uniform(-1.6, 1.6), p.r.choice((-1, 1)) * p.r.uniform(.54, .95)
        p.leaf((x, .012, z), (0, 1, 0), .022, ((.95, .25, .4), (1, .55, .62), (.98, .9, .86))[p.r.randrange(3)], PAINT, 1.2)
    for x in (-.75, 0, .75):  # swags between the rosettes
        for s in (-1, 1):
            p.tube([(x - .34, .5, s * .462), (x - .17, .455, s * .474), (x, .44, s * .478), (x + .17, .455, s * .474), (x + .34, .5, s * .462)], lambda t: .012 + .022 * math.sin(math.pi * t), MARBLE, (.9, .84, .7), 8) if False else None
    S.ivy(p, [(-1.31, .02, .3), (-1.3, .3, .46), (-1.28, .62, .5), (-1.0, .66, .52)], 60, .09, .045, .007, (-1, 0, 1))
    small(p, False)


def more_palm(p):
    for i in range(7):
        a = i * 2.1
        q = Vector((math.cos(a) * p.r.uniform(.4, .85), .08, math.sin(a) * p.r.uniform(.4, .85)))
        if i < 3:
            p.rock((q.x, .0, q.z), (.17, .19, .17), (.55, .4, .24), 60 + i, 2, TIMBER)
    small(p)
    for _ in range(30):
        a, d = p.r.random() * math.tau, p.r.uniform(.22, .6)
        S.tuft(p, math.cos(a) * d, math.sin(a) * d, p.r.uniform(.1, .28), 8, (.6, .75, .3))
    # a frond that has come down
    spine = [Vector((.35 + i * .2, .05 + math.sin(i / 8 * math.pi) * .07, .3 + i * .09)) for i in range(9)]
    p.tube(spine, lambda t: .022 * (1 - t) + .004, LEAF, (.72, .55, .3), 4)
    side = Vector((-.41, 0, .91))
    for i in range(1, 24):
        t = i / 24
        j = min(7, int(t * 8))
        c = spine[j].lerp(spine[j + 1], t * 8 - j)
        w = .34 * math.sin(math.pi * min(1, t * .86 + .13)) ** .7
        for s in (-1, 1):
            tip = c + side * s * w + Vector((w * .55, 0, w * .25))
            tip.y = .012
            p.add([c, c.lerp(tip, .5) + Vector((.04, .02, 0)), tip, c.lerp(tip, .5) - Vector((.02, .0, .01))], [(0, 1, 2, 3)], LEAF, shade((.8, .62, .3), p.r.uniform(.7, 1.2)), up=True)
    small(p, False)


def more_banquet(p):
    gold, wax = (.92, .72, .3), (.97, .94, .84)
    for x in (-.55, .6):
        p.lathe([(.075, 0), (.08, .012), (.03, .03), (.016, .06), (.028, .1), (.014, .14), (.014, .26), (.028, .28), (.02, .3)], 12, PAINT + SHINY + TURN, gold, at=(x, .806, .02))
        for s in (-1, 0, 1):
            top = Vector((x + s * .13, 1.12 if s else 1.17, .02))
            if s:
                p.tube([(x, .98, .02), (x + s * .07, .96, .02), (x + s * .13, 1.01, .02), top], .008, PAINT + SHINY + TURN, gold, 6)
            else:
                p.tube([(x, 1.1, .02), top], .009, PAINT + SHINY + TURN, gold, 6)
            p.lathe([(.02, 0), (.026, .016), (.014, .02), (.011, .022), (.011, .13), (0, .13)], 8, PAINT, wax, at=top)
            p.lathe([(0, .132), (.011, .148), (.006, .168), (0, .19)], 6, PAINT + GLOW, (1, .7, .22), at=top)
    for i in range(26):  # grapes
        a = i * 2.39996
        d = .016 * math.sqrt(i)
        r = .018
        q = (.36 + math.cos(a) * d, .824 + max(0, .05 - d * .55), -.22 + math.sin(a) * d)
        S.dome(p, q, (0, 1, 0), r, r, PAINT + SHINY + TURN, (.34, .08, .34), 7)
        S.dome(p, q, (0, -1, 0), r, r, PAINT + SHINY + TURN, (.34, .08, .34), 7)
    S.shell(p, [(-.34, -.3), (-.18, -.34), (-.2, -.18)], .81, .87, PAINT, (.98, .8, .3), r=.008, axis='y')
    for x, z in ((-.28, -.3), (-.23, -.25), (-.24, -.31)):
        S.puck(p, (x, .871, z), (0, 1, 0), .012, .001, PAINT, (.82, .62, .18), 8)
    p.tube([(-.95, .84, -.2), (-.75, .845, -.26), (-.52, .84, -.24)], lambda t: .012 + .026 * math.sin(math.pi * t), CONC, (.86, .6, .3), 9)
    small(p)
    for i in range(60):
        x, z = p.r.uniform(-1.6, 1.6), p.r.choice((-1, 1)) * p.r.uniform(.5, 1.1)
        p.leaf((x, .012, z), (0, 1, 0), .022, ((.95, .72, .2), (.85, .2, .35), (.25, .6, .8), (.93, .91, .85))[i % 4], PAINT, 1.4)
    S.glass_litter(p, .2, 1.3, .55, .95, 22)
    p.lathe([(0, -.14), (.04, -.14), (.042, .04), (.016, .1), (.016, .16), (0, .16)], 10, PAINT + SHINY + TURN, (.06, .2, .09), at=(-.7, .042, .72), rot=rot('Z', 90))
    small(p, False)


def more_booth(p):
    black, chrome = (.05, .05, .055), S.STEEL
    for x in (-1.36, 1.36):  # speakers set into the ends
        S.rbox(p, x - .2, x + .2, .14, .95, .36, .47, FABRIC, black, r=.035, seg=3)
        for y, r in ((.34, .14), (.66, .1), (.84, .05)):
            S.ring(p, (x, y, .47), (0, 0, 1), r, .014, METAL, chrome, 22, 6)
            S.dome(p, (x, y, .462), (0, 0, 1), r * .5, .035, PAINT + SHINY + TURN, (.14, .15, .18), 14)
    S.ring(p, (.34, 1.19, .2), (0, 0, 1), .11, .016, PAINT, black, 20, 6) if False else None
    p.tube([(.3 + math.cos(t) * .11, 1.085 + math.sin(t) * .13, .27) for t in (i / 12 * math.pi for i in range(13))], .016, PAINT, black, 7)
    for x in (.19, .41):
        S.puck(p, (x, 1.1, .27), (1 if x < .3 else -1, 0, 0), .055, .045, FABRIC, black, 14)
        S.ring(p, (x, 1.1, .27), (1, 0, 0), .05, .014, FABRIC, (.6, .08, .06), 14, 5)
    p.tube([(-.34, 1.06, .1), (-.4, 1.3, .14), (-.34, 1.42, .26)], .009, METAL, chrome, 6)
    S.dome(p, (-.33, 1.44, .28), (0, .5, .8), .035, .055, PAINT + SHINY + TURN, (.3, .32, .35), 12)
    small(p)
    p.tube([(.41, 1.07, .28), (.6, 1.08, .42), (.66, .7, .47), (.7, .02, .56), (1.1, .012, .7), (1.5, .012, .55)], .008, FABRIC, black, 5)
    for i in range(40):
        x, z = p.r.uniform(-1.8, 1.8), p.r.uniform(.55, 1.2)
        p.leaf((x, .012, z), (0, 1, 0), .022, ((.95, .72, .2), (.85, .2, .35), (.25, .6, .8))[i % 3], PAINT, 1.4)
    small(p, False)


def more_column(p):
    weather(p, amount=.12)
    small(p)
    S.seam(p, [(.19, .5, .03), (.185, .82, .06), (.19, 1.05, .01), (.182, 1.4, .05)], .0045, col=(.34, .3, .22))
    S.seam(p, [(-.04, 2.3, .175), (-.07, 2.08, .178), (-.02, 1.9, .182)], .004, col=(.34, .3, .22))
    for _ in range(10):
        a = p.r.random() * math.tau
        S.tuft(p, math.cos(a) * .29, math.sin(a) * .29, p.r.uniform(.07, .16), 7)
    for i in range(9):
        a = p.r.random() * math.tau
        ruins.boulder(p, (math.cos(a) * p.r.uniform(.3, .55), -.01, math.sin(a) * p.r.uniform(.3, .55)), (p.r.uniform(.04, .09), p.r.uniform(.03, .06), p.r.uniform(.04, .08)), 870 + i, False, 1, (.93, .89, .8))
    small(p, False)


def more_bar(p):
    chrome, gold = (.72, .74, .78), (.92, .72, .3)
    S.rbox(p, -.5, .1, 1.33, 1.35, -.22, .02, METAL, chrome, r=.008)
    for i, col in enumerate(((.9, .1, .1), (.95, .75, .15), (.15, .5, .3))):
        x = -.38 + i * .18
        p.tube([(x, 1.35, -.1), (x, 1.56, -.1), (x, 1.58, -.02), (x, 1.52, .02)], .018, METAL, chrome, 8)
        p.tube([(x, 1.57, -.1), (x, 1.72, -.13)], lambda t: .016 + .014 * t, PAINT + SHINY + TURN, col, 9)
    for x in (-3.1, 1.9):  # ice buckets
        p.lathe([(.085, 0), (.1, .01), (.13, .22), (.14, .23), (.12, .22), (.09, .03), (0, .03)], 20, METAL, chrome, at=(x, 1.33, -.14))
        for i in range(14):
            S.rbox(p, x - .08 + p.r.random() * .11, x - .03 + p.r.random() * .11, 1.49 + p.r.random() * .04, 1.53 + p.r.random() * .04, -.2 + p.r.random() * .08, -.15 + p.r.random() * .08, GLASSY, (.72, .86, .9), r=.008, seg=1)
        p.tube([(x, 1.45, -.14), (x + .1, 1.68, -.14)], .032, PAINT + SHINY + TURN, (.06, .2, .09), 10)
        p.tube([(x + .1, 1.68, -.14), (x + .14, 1.77, -.14)], .014, PAINT + SHINY + TURN, gold, 8)
    for x in (-1.5, 3.3):  # shaker and napkins
        p.lathe([(0, 0), (.038, 0), (.052, .15), (.044, .16), (.04, .19), (.022, .2), (.022, .23), (0, .235)], 14, METAL, chrome, at=(x, 1.33, -.18))
        for i in range(9):
            S.rbox(p, -.07, .07, 1.33 + i * .006, 1.335 + i * .006, -.07, .07, FABRIC, (.96, .94, .9), r=.002, seg=1, rot=rot('Y', i * 4), warp=lambda co, x=x: co + Vector((x + .22, 0, -.2)))
    for i in range(10):
        x = -3.55 + i * .789
        S.puck(p, (x, .66, .41), (0, 0, 1), .06, .012, METAL, gold, 16)
    for x in (-3.95, -1.98, 0, 1.98, 3.95):
        S.bar(p, (x, .06, .42), (x, .2, .5), .016, METAL, gold, 7)
    S.rbox(p, 2.2, 2.62, 1.34, 1.66, -.3, -.27, TIMBER, (.6, .42, .26), r=.008)
    S.rbox(p, 2.23, 2.59, 1.37, 1.63, -.268, -.262, PAINT, (.07, .09, .09), r=.003)
    details.word(p, 'MENU', (2.41, 1.57, -.26), (1, 0, 0), (0, 1, 0), .012, (.95, .93, .85))
    for i in range(4):
        S.bar(p, (2.28, 1.5 - i * .033, -.259), (2.28 + p.r.uniform(.18, .27), 1.5 - i * .033, -.259), .004, PAINT, (.8, .82, .78), 3)
    small(p)
    for i in range(80):
        x, z = p.r.uniform(-4, 4), p.r.uniform(.55, 1.15)
        p.leaf((x, .012, z), (0, 1, 0), .022, ((.95, .72, .2), (.85, .2, .35), (.25, .6, .8), (.93, .91, .85))[i % 4], PAINT, 1.4)
    for i in range(7):
        details.lying_bottle(p, p.r.uniform(-3.8, 3.8), 0, p.r.uniform(.6, 1.0), p.r.uniform(0, 360), ((.1, .3, .12), (.35, .18, .05))[i % 2])
    S.glass_litter(p, -3, -1.6, .6, 1.0, 24)
    small(p, False)


def more_backbar(p):
    chrome, gold = (.72, .74, .78), (.92, .72, .3)
    for s in (-1, 1):
        S.bar(p, (-2.85, 2.25, s * .19), (2.85, 2.25, s * .19), .007, METAL, chrome, 5)
        for i in range(34):
            x = -2.75 + i * .167
            if min(abs(x - 1), abs(x + 1)) > .1:
                p.lathe([(.03, 0), (.028, .06), (.008, .075), (.004, .13), (.026, .14), (0, .143)], 9, GLASSY, (.75, .86, .9), at=(x, 2.105, s * .19))
        for x in (-2.0, 0, 2.0):
            p.tube([(x, 2.33, s * .25), (x, 2.36, s * .31), (x, 2.3, s * .33)], .008, METAL, gold, 5)
            p.lathe([(.02, .03), (.07, -.02), (.06, -.02), (0, .01)], 12, METAL, gold, at=(x, 2.28, s * .33))
            S.dome(p, (x, 2.27, s * .33), (0, -1, 0), .028, .025, PAINT + GLOW, (1, .82, .5), 9)
    for x in (-2.95, 2.95):
        p.lathe([(.04, 0), (.07, .06), (.04, .16), (.055, .2)], 14, PAINT + SHINY + TURN, (.16, .4, .5), at=(x, 2.4, 0))
        for i in range(9):
            a = i * 2.4
            top = (x + math.cos(a) * .12, 2.72 + (i % 3) * .06, math.sin(a) * .1)
            p.tube([(x, 2.55, 0), top], .005, LEAF, (.45, .62, .3), 3)
            rose(p, top, (math.cos(a) * .5, 1, math.sin(a) * .5), .042, ((.92, .2, .3), (.98, .9, .86), (1, .6, .65))[i % 3])


def more_lounger(p):
    p.lathe([(.19, 0), (.18, .012), (.09, .02), (.085, .09), (.06, .115), (0, .12)], 22, FABRIC, (.92, .78, .48), at=(.06, .3, -.25), rot=rot('Z', 6))
    S.ring(p, (.06, .34, -.25), (.1, 1, 0), .087, .012, FABRIC, (.12, .3, .4), 24, 5)
    S.rbox(p, -.27, -.07, .292, .318, .08, .34, PAINT, (.16, .28, .56), r=.006, rot=rot('Y', -14))
    S.rbox(p, -.262, -.078, .296, .322, .09, .33, PAINT, (.94, .92, .86), r=.003, rot=rot('Y', -14))
    p.lathe([(0, 0), (.035, 0), (.038, .12), (.02, .15), (.018, .18), (0, .18)], 12, PAINT, (.95, .52, .12), at=(.46, 0, -.55))
    p.lathe([(.022, 0), (.022, .03), (0, .03)], 10, PAINT, (.95, .95, .93), at=(.46, .18, -.55))


def more_parasol(p):
    for i in range(8):
        a = (i + .5) / 8 * math.tau
        p.tube([(0, 2.3, 0), (math.cos(a) * .7, 2.45, math.sin(a) * .7)], .008, METAL, (.7, .7, .72), 4)
    S.ring(p, (0, 2.3, 0), (0, 1, 0), .035, .016, METAL, (.7, .7, .72), 14, 5)


MORE = dict(planter=more_planter, palm=more_palm, banquet=more_banquet, booth=more_booth, column=more_column,
            bar=more_bar, backbar=more_backbar, lounger=more_lounger, parasol=more_parasol)
