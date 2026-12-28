"""The shape kit for the remade models: soft-edged panels, real wheels, glass.

Everything here builds into a `Prop` from `build-props.py`. Outlines are 2D and
get their corners rounded, then pushed along one axis with rounded side edges,
which is how a pressed steel panel actually looks.
"""
import math

import bmesh
from mathutils import Matrix, Vector, noise

import details

SHINY = 128
RUBBER = (.035, .035, .04)
CHROME = (.62, .64, .68)
STEEL = (.3, .31, .33)
IRON = (.09, .09, .1)
BLACK = (.03, .03, .034)
RUST = (.34, .16, .07)
GLASS = (.09, .14, .17)
LENS = (.9, .92, .95)
AMBER = (1, .5, .08)
TAIL = (.55, .03, .02)


def add(g):
    """`g` is the builder script's globals."""
    globals().update({k: v for k, v in g.items() if k[:1] != '_' and k not in globals()})
    globals()['GLASSY'] = g['GLASSY'] = PAINT + SHINY
    globals()['METAL'] = g['METAL'] = PAINT + SHINY + TURN
    g['SHINY'] = SHINY


def V(p):
    return Vector(p)


# ------------------------------------------------------------------ outlines
def fine(fn):
    """Marks what `fn` adds as small detail, which slow machines leave off."""
    def run(p, *a, **k):
        old, p.small = p.small, True
        try:
            return fn(p, *a, **k)
        finally:
            p.small = old
    return run


def fillet(pts, n=4):
    """Round the corners of an outline. A point is (u, v) or (u, v, radius)."""
    out = []
    N = len(pts)
    for i in range(N):
        cur = pts[i]
        r = cur[2] if len(cur) > 2 else 0
        c = Vector((cur[0], cur[1]))
        if r <= 0:
            out.append((c.x, c.y))
            continue
        a, b = Vector(pts[i - 1][:2]), Vector(pts[(i + 1) % N][:2])
        da, db = a - c, b - c
        p0 = c + da.normalized() * min(r, da.length * .48)
        p2 = c + db.normalized() * min(r, db.length * .48)
        for k in range(n + 1):
            t = k / n
            q = p0 * (1 - t) ** 2 + c * 2 * t * (1 - t) + p2 * t * t
            out.append((q.x, q.y))
    clean = [out[0]]
    for q in out[1:]:
        if math.dist(q, clean[-1]) > .004:
            clean.append(q)
    if math.dist(clean[0], clean[-1]) < .004:
        clean.pop()
    return clean


def arch(cx, y, R, n=10):
    """A wheel arch for the bottom edge of an outline, walked from +u to -u."""
    return [(cx + math.cos(a) * R, y + math.sin(a) * R) for a in (i / n * math.pi for i in range(n + 1))]


def _map(axis):
    """(u, v, along) -> (x, y, z) for an outline pushed along `axis`."""
    if axis == 'z':
        return lambda u, v, a: Vector((u, v, a))
    if axis == 'x':
        return lambda u, v, a: Vector((a, v, u))
    return lambda u, v, a: Vector((u, a, v))


def grid(bm, step=.34):
    """Slice big faces up, so baked shadow and bending stay where they belong."""
    if not bm.verts:
        return
    for axis in range(3):
        lo = min(v.co[axis] for v in bm.verts)
        hi = max(v.co[axis] for v in bm.verts)
        n = int((hi - lo) / step)
        for i in range(1, n + 1):
            at = lo + (hi - lo) * i / (n + 1)
            no = [0, 0, 0]
            no[axis] = 1
            co = [0, 0, 0]
            co[axis] = at
            bmesh.ops.bisect_plane(bm, geom=bm.verts[:] + bm.edges[:] + bm.faces[:], plane_co=co, plane_no=no, dist=.004)


def shell(p, outline, a0, a1, surf, col, r=.06, seg=3, axis='z', warp=None, tint=False, paint=None):
    """An outline pushed from `a0` to `a1`, its two faces' edges rounded by `r`.

    `warp(co) -> co` bends the finished shape (taper, dents). `paint(centre,
    normal) -> (surf, col)` recolours face by face.
    """
    put = _map(axis)
    bm = bmesh.new()
    near = [bm.verts.new(put(u, v, a0)) for u, v in outline]
    far = [bm.verts.new(put(u, v, a1)) for u, v in outline]
    n = len(outline)
    for i in range(n):
        bm.faces.new((near[i], near[(i + 1) % n], far[(i + 1) % n], far[i]))
    caps = [bm.faces.new(near), bm.faces.new(far)]
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces[:])
    r = min(r, abs(a1 - a0) * .42)
    if r > .002:
        edges = list({e for f in caps for e in f.edges})
        bmesh.ops.bevel(bm, geom=edges, offset=r, segments=seg, affect='EDGES', clamp_overlap=True, profile=.5)
        bm.normal_update()
        # a thin ring round each flat face keeps its shading flat
        flats = sorted(bm.faces, key=lambda f: -f.calc_area())
        flats = [f for f in flats if len(f.verts) > 4][:2]
        if flats:
            bmesh.ops.inset_region(bm, faces=flats, thickness=min(.012, r * .4), use_even_offset=False)
    grid(bm)
    if warp:
        for v in bm.verts:
            v.co = warp(v.co.copy())
    finish_bm(p, bm, surf, col, tint, paint)


def finish_bm(p, bm, surf, col, tint=False, paint=None):
    bm.normal_update()
    bm.verts.index_update()
    vs = [v.co.copy() for v in bm.verts]
    fs = [[v.index for v in f.verts] for f in bm.faces]
    if paint:
        looks = [paint(f.calc_center_median(), f.normal) or (surf, col) for f in bm.faces]
        p.add(vs, fs, [l[0] for l in looks], [l[1] for l in looks], tint=tint)
    else:
        p.add(vs, fs, surf, col, tint=tint)
    bm.free()


def rbox(p, x0, x1, y0, y1, z0, z1, surf, col, r=.02, seg=2, rot=None, warp=None, tint=False, paint=None):
    """A box with properly rounded edges, about its own centre."""
    bm = bmesh.new()
    bmesh.ops.create_cube(bm, size=1)
    c = Vector(((x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2))
    s = Vector((x1 - x0, y1 - y0, z1 - z0))
    for v in bm.verts:
        v.co = Vector((v.co.x * s.x, v.co.y * s.y, v.co.z * s.z))
    r = min(r, min(s) * .45)
    if r > .002:
        bmesh.ops.bevel(bm, geom=bm.edges[:], offset=r, segments=seg, affect='EDGES')
    if sorted(s)[1] > .5:
        grid(bm, .4)
    for v in bm.verts:
        co = v.co
        if rot:
            co = rot @ co
        co = co + c
        v.co = warp(co) if warp else co
    finish_bm(p, bm, surf, col, tint, paint)


def loft(p, rings, surf, col, caps=True, closed=True, tint=False, paint=None):
    bm = bmesh.new()
    rows = [[bm.verts.new(v) for v in r] for r in rings]
    n = len(rings[0])
    for a, b in zip(rows, rows[1:]):
        for k in range(n if closed else n - 1):
            bm.faces.new((a[k], a[(k + 1) % n], b[(k + 1) % n], b[k]))
    if caps:
        bm.faces.new(rows[0])
        bm.faces.new(rows[-1])
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces[:])
    finish_bm(p, bm, surf, col, tint, paint)


def turn_to(n):
    """The rotation that carries +y onto `n`."""
    return Vector((0, 1, 0)).rotation_difference(Vector(n).normalized()).to_matrix()


def puck(p, c, n, r, t, surf, col, segs=12, bevel=.3):
    """A short rounded cylinder standing off a surface, facing `n`."""
    b = min(r, t) * bevel
    p.lathe([(r, 0), (r, t - b), (r - b, t), (0, t)], segs, surf, col, at=c, rot=turn_to(n))


def dome(p, c, n, r, h, surf, col, segs=12):
    p.lathe([(r, 0), (r * .92, h * .45), (r * .66, h * .78), (r * .34, h * .96), (0, h)], segs, surf, col, at=c, rot=turn_to(n))


def ring(p, c, n, R, r, surf, col, segs=18, sides=5):
    m = turn_to(n)
    pts = [V(c) + m @ Vector((math.cos(a) * R, 0, math.sin(a) * R)) for a in (i / segs * math.tau for i in range(segs + 1))]
    p.tube(pts, r, surf, col, sides)


# ------------------------------------------------------------------ car parts
def tyre(p, c, R, w, axis='z', flat=0., segs=24):
    """A tyre with rounded shoulders, grooves and sidewall ribs. `flat` sags it."""
    put = _map(axis)
    c = V(c)
    prof = [(.62, -.40), (.66, -.47), (.80, -.52), (.84, -.505), (.92, -.49), (.975, -.42), (1., -.34), (1., -.24),
            (.955, -.215), (.955, -.175), (1., -.15), (1., -.035), (.955, -.02), (.955, .02), (1., .035), (1., .15),
            (.955, .175), (.955, .215), (1., .24), (1., .34), (.975, .42), (.92, .49), (.84, .505), (.80, .52), (.66, .47), (.62, .40)]
    rows = []
    for kr, ka in prof:
        row = []
        for i in range(segs):
            a = i / segs * math.tau
            u, v = math.cos(a) * R * kr, math.sin(a) * R * kr
            along = ka * w
            if flat:
                low = -R * (1 - flat)
                if v < low:
                    along *= 1 + (low - v) / R * 2.2
                    v = low + (v - low) * .12
                v += R * flat * .85
            row.append(c + put(u, v, along))
        rows.append(row)
    loft(p, rows, FABRIC, RUBBER, caps=False)


def rim(p, c, R, w, axis='z', side=1, style='alloy', col=CHROME, hub=None, flat=0.):
    """The wheel inside a tyre, on one face."""
    put = _map(axis)
    c = V(c) + put(0, R * flat * .85, 0)
    n = put(0, 0, side)
    hub = hub or col

    def at(u, v, d):
        return c + put(u, v, side * d)

    r = R * .63
    p.lathe([(r * 1.02, w * .36), (r * .99, w * .47), (r * .9, w * .47), (r * .86, w * .3), (r * .8, w * .22), (0, w * .22)], 22, METAL, col, at=c, rot=turn_to(n))
    if style == 'spoke':
        puck(p, at(0, 0, w * .22), n, r * .2, w * .24, METAL, hub)
        for i in range(14):
            a = i / 14 * math.tau
            p.tube([at(math.cos(a) * r * .14, math.sin(a) * r * .14, w * .42), at(math.cos(a + .25) * r * .87, math.sin(a + .25) * r * .87, w * .33)], R * .018, METAL, col, 4)
        return
    puck(p, at(0, 0, w * .22), n, r * .55, w * .14, METAL, hub, 18)
    if style in ('alloy', 'sport'):
        k = 5 if style == 'alloy' else 7
        for i in range(k):
            a = i / k * math.tau + .3
            for s in (-.1, .1):
                p.tube([at(math.cos(a + s) * r * .42, math.sin(a + s) * r * .42, w * .38), at(math.cos(a + s * .5) * r * .9, math.sin(a + s * .5) * r * .9, w * .34)], R * .035, METAL, col, 5)
            a2 = a + math.pi / k
            puck(p, at(math.cos(a2) * r * .68, math.sin(a2) * r * .68, w * .221), n, r * .15, .006, FABRIC, BLACK, 8)
    else:
        for i in range(8):
            a = i / 8 * math.tau
            puck(p, at(math.cos(a) * r * .68, math.sin(a) * r * .68, w * .221), n, r * .12, .008, FABRIC, BLACK, 8)
    dome(p, at(0, 0, w * .36), n, r * .26, w * .16, METAL, hub)
    for i in range(5):
        a = i / 5 * math.tau
        puck(p, at(math.cos(a) * r * .4, math.sin(a) * r * .4, w * .36), n, R * .03, w * .07, METAL, STEEL, 6)


def wheel(p, c, R, w=.24, axis='z', style='alloy', col=CHROME, hub=None, flat=0., sides=(1, -1)):
    tyre(p, c, R, w, axis, flat)
    for s in sides:
        rim(p, c, R, w, axis, s, style, col, hub, flat)


def well(p, x, y, z0, z1, R, axis='z', segs=10):
    """The dark inside of a wheel arch, so nobody sees daylight through it."""
    outline = [(x - R * 1.02, y - .02)] + [(x - math.cos(a) * R * .98, y + math.sin(a) * R * .98) for a in (i / segs * math.pi for i in range(1, segs))] + [(x + R * 1.02, y - .02)]
    shell(p, outline, z0, z1, FABRIC, BLACK, r=0, axis=axis)


def flare(p, x, y, z, R, r, col, axis='z', surf=None, n=14, tint=False):
    """The lip round a wheel arch."""
    put = _map(axis)
    pts = [put(x + math.cos(a) * R, y + math.sin(a) * R, z) for a in (i / n * math.pi for i in range(n + 1))]
    p.tube(pts, r, PAINT if surf is None else surf, col, 6, tint=tint)


def pane(p, loop, out, col=GLASS, seal=.014, lift=.006, sealcol=BLACK):
    """A window: glossy glass standing just proud of the panel, in a rubber seal."""
    o = V(out).normalized()
    pts = [V(q) + o * lift for q in loop]
    n = (pts[1] - pts[0]).cross(pts[2] - pts[0])
    face = list(range(len(pts)))
    if n.dot(o) < 0:
        face.reverse()
    p.add(pts, [face], GLASSY, col)
    if seal:
        p.tube(pts + [pts[0]], seal, FABRIC, sealcol, 4)


def shards(p, loop, out, n=7, col=(.17, .24, .27), lift=.008):
    """What is left in a smashed window: a dark hole and teeth of glass."""
    o = V(out).normalized()
    pts = [V(q) + o * lift for q in loop]
    mid = sum(pts, Vector()) / len(pts)
    face = list(range(len(pts)))
    if (pts[1] - pts[0]).cross(pts[2] - pts[0]).dot(o) < 0:
        face.reverse()
    p.add(pts, [face], FABRIC, (.012, .012, .014))
    for _ in range(n):
        i = p.r.randrange(len(pts))
        a, b = pts[i], pts[(i + 1) % len(pts)]
        t = p.r.uniform(0, .8)
        q0, q1 = a.lerp(b, t), a.lerp(b, min(1, t + p.r.uniform(.06, .18)))
        tip = q0.lerp(mid, p.r.uniform(.1, .34))
        p.add([q0 + o * .002, q1 + o * .002, tip + o * .002], [(0, 1, 2)], GLASSY, col)
    p.tube(pts + [pts[0]], .012, FABRIC, BLACK, 4)


@fine
def crack(p, c, out, up, R, n=7):
    """A star in a pane."""
    o, u = V(out).normalized(), V(up).normalized()
    r = o.cross(u).normalized()
    c = V(c) + o * .012
    spokes = []
    for i in range(n):
        a = i / n * math.tau + p.r.uniform(-.3, .3)
        L = R * p.r.uniform(.5, 1.)
        mid = c + (r * math.cos(a + .15) + u * math.sin(a + .15)) * L * .5
        end = c + (r * math.cos(a) + u * math.sin(a)) * L
        p.tube([c, mid, end], .0022, PAINT, (.72, .82, .85), 3)
        spokes.append(mid)
    p.tube(spokes + [spokes[0]], .0016, PAINT, (.66, .76, .8), 3)


@fine
def seam(p, pts, r=.0045, closed=False, col=BLACK):
    """A panel gap."""
    pts = [V(q) for q in pts]
    p.tube(pts + [pts[0]] if closed else pts, r, FABRIC, col, 3)


def bar(p, a, b, r, surf, col, segs=7, **k):
    p.tube([a, b], r, surf, col, segs, **k)


def lamp(p, c, n, r, col=(1, .93, .78), lit=False, bezel=True, segs=14):
    """A headlamp or tail lamp: chrome ring, domed lens."""
    n = V(n).normalized()
    c = V(c)
    if bezel:
        ring(p, c + n * .012, n, r * 1.08, r * .17, METAL, CHROME, segs)
    dome(p, c, n, r, r * .5, PAINT + GLOW if lit else GLASSY, col, segs)
    if not lit and r > .06:
        puck(p, c + n * r * .46, n, r * .22, .008, METAL, CHROME, 8)


def mirror(p, at, side, col, arm=.14, size=(.07, .17, .11), axis='z'):
    """A wing mirror on a stalk; `side` is which way out it points."""
    put = _map(axis)
    at = V(at)
    out = put(0, 0, side)
    tip = at + out * arm + Vector((0, .06, 0))
    p.tube([at, at + out * arm * .7 + Vector((0, .02, 0)), tip], .016, FABRIC, BLACK, 5)
    w, h, d = size
    c = tip + Vector((0, h * .2, 0))
    sx, sz = (w, d) if axis == 'z' else (d, w)
    rbox(p, c.x - sx / 2, c.x + sx / 2, c.y - h / 2, c.y + h / 2, c.z - sz / 2, c.z + sz / 2, PAINT, col, r=.03, seg=3)


def handle(p, c, n, along=(1, 0, 0), L=.13):
    c, n, a = V(c), V(n).normalized(), V(along).normalized()
    puck(p, c, n, .035, .006, FABRIC, BLACK, 10)
    p.tube([c - a * L / 2 + n * .006, c - a * L / 2 + n * .03, c + a * L / 2 + n * .03, c + a * L / 2 + n * .006], .011, METAL, CHROME, 6)


def plate(p, c, n, w=.42, h=.11, text=None):
    """A number plate facing `n`."""
    n = V(n).normalized()
    c = V(c)
    right = Vector((0, 1, 0)).cross(n).normalized()
    up = Vector((0, 1, 0))
    pts = [c - right * w / 2 - up * h / 2, c + right * w / 2 - up * h / 2, c + right * w / 2 + up * h / 2, c - right * w / 2 + up * h / 2]
    p.add([q + n * .008 for q in pts], [(0, 1, 2, 3)], PAINT, (.85, .84, .76))
    p.tube([q + n * .008 for q in pts] + [pts[0] + n * .008], .007, FABRIC, BLACK, 4)
    if text:
        details.word(p, text, c + n * .009, right, up, h * .12, (.05, .05, .06))


@fine
def bolts(p, pts, n, r=.016, col=STEEL):
    for q in pts:
        puck(p, q, n, r, r * .7, METAL, col, 6)


# ------------------------------------------------------------------ litter
@fine
def glass_litter(p, x0, x1, z0, z1, n, y=.012, s=.035):
    for _ in range(n):
        x, z, a = p.r.uniform(x0, x1), p.r.uniform(z0, z1), p.r.uniform(0, math.tau)
        k = s * p.r.uniform(.4, 1.3)
        p.add([(x + math.cos(a) * k, y, z + math.sin(a) * k), (x + math.cos(a + 2.3) * k * .7, y + .008, z + math.sin(a + 2.3) * k * .7),
               (x + math.cos(a + 4.1) * k * .5, y + .003, z + math.sin(a + 4.1) * k * .5)], [(0, 1, 2)], GLASSY, (.6, .78, .82), up=True)


@fine
def pebbles(p, x0, x1, z0, z1, n, s, col=(.62, .58, .52), y=0.):
    for _ in range(n):
        d = s * p.r.uniform(.4, 1.3)
        p.rock((p.r.uniform(x0, x1), y - d * .2, p.r.uniform(z0, z1)), (d * p.r.uniform(1, 1.7), d * .8, d * p.r.uniform(.9, 1.4)),
               tuple(c * p.r.uniform(.6, 1.15) for c in col), p.r.random() * 40, 1)


@fine
def tuft(p, x, z, h=.16, n=9, col=(.55, .78, .3), y=0.):
    """A clump of grass blades, each a bent sliver."""
    for _ in range(n):
        a = p.r.uniform(0, math.tau)
        d = Vector((math.cos(a), 0, math.sin(a)))
        side = Vector((-d.z, 0, d.x)) * p.r.uniform(.006, .011)
        base = Vector((x, y, z)) + d * p.r.uniform(0, .05)
        k = h * p.r.uniform(.55, 1.3)
        mid = base + Vector((0, k * .65, 0)) + d * k * .22
        tip = base + Vector((0, k * p.r.uniform(.8, 1.), 0)) + d * k * p.r.uniform(.45, .75)
        c = tuple(v * p.r.uniform(.7, 1.3) for v in col)
        p.add([base - side, base + side, mid + side * .7, mid - side * .7, tip], [(0, 1, 2, 3), (3, 2, 4)], LEAF, c)


def flower(p, x, z, h, col, y=0.):
    top = Vector((x + p.r.uniform(-.03, .03), y + h, z + p.r.uniform(-.03, .03)))
    p.tube([(x, y, z), top], .004, LEAF, (.45, .65, .25), 3)
    for i in range(5):
        a = i / 5 * math.tau
        u, v = math.cos(a) * .032, math.sin(a) * .032
        p.add([top, top + Vector((u - v * .5, .008, v + u * .5)), top + Vector((u * 1.4, .004, v * 1.4)), top + Vector((u + v * .5, .008, v - u * .5))],
              [(0, 1, 2, 3)], PAINT, col, up=True)
    dome(p, top, (0, 1, 0), .012, .012, PAINT, (1, .75, .15), 6)


@fine
def ivy(p, path, n, spread=.12, size=.055, stem=.009, out=(0, 0, 1), flowers=None):
    """A creeping stem with leaves lying against whatever it climbs."""
    path = [V(q) for q in path]
    p.tube(path, stem, TIMBER, (.34, .24, .15), 4)
    o = V(out).normalized()
    for _ in range(n):
        i = p.r.randrange(len(path) - 1)
        q = path[i].lerp(path[i + 1], p.r.random())
        q += Vector((p.r.gauss(0, spread), p.r.gauss(0, spread), p.r.gauss(0, spread)))
        q -= o * o.dot(q - path[i]) * .9
        q += o * p.r.uniform(.008, .045)
        if flowers and p.r.random() < .14:
            p.leaf(q + o * .02, o, size * .8, flowers[p.r.randrange(len(flowers))], PAINT, 1.1)
        else:
            k = p.r.uniform(.75, 1.3)
            p.leaf(q, o, size * p.r.uniform(.7, 1.35), (.55 * k, .78 * k, .34 * k))


def dent(seed, amount, freq=2.2):
    """A warp that crumples a panel a little."""
    off = Vector((seed * 2.1, seed * 3.3, seed * 1.7))

    def f(co):
        q = co * freq + off
        return co + Vector((noise.noise(q), noise.noise(q + Vector((5.2, 1.3, 2.8))), noise.noise(q + Vector((1.1, 7.4, 3.9))))) * amount

    return f
