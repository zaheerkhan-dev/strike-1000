"""The furniture inside the house and the thing in the cellar."""
import math

import bmesh
from mathutils import Matrix, Vector, noise

import details
import ruins
import shapes as S

BUILD = {}
#: pieces that are fine as they are and only get more on them
EXTRA = {}


def add(obstacles, g):
    globals().update({k: v for k, v in vars(obstacles).items() if k[:1] != '_' and k not in globals()})
    globals().update({k: v for k, v in g.items() if k[:1] != '_' and k not in globals()})
    obstacles.REMADE.update(BUILD)
    for name, more in EXTRA.items():
        def build(p, B, first=obstacles.BUILD[name], second=details.OBSTACLE[name], more=more):
            p.floor_to = .55
            first(p, B)
            second(p, B)
            more(p, B)
        obstacles.REMADE[name] = build


def piece(name, table=BUILD):
    def keep(fn):
        table[name] = fn
        return fn
    return keep


def polished():
    return PAINT + SHINY + TURN


def cloth_rows(p, rows, col, surf=None, hem=None):
    S.loft(p, rows, FABRIC if surf is None else surf, col, caps=False, closed=False)
    if hem:
        p.tube([r[-1] for r in rows], .012, FABRIC, hem, 5)


# -------------------------------------------------------------- potted palms
@piece('Garden room palms')
def potted(p, B):
    stone = (.93, .9, .8)
    glaze, gold = (.06, .2, .36), (.85, .66, .28)
    for n, (x0, x1, _, h, z0, z1) in enumerate(B):
        cx, cz = (x0 + x1) / 2, (z0 + z1) / 2
        for k, y0, y1 in ((.04, 0, .07), (.08, .07, .13)):
            S.rbox(p, x0 + k, x1 - k, y0, y1, z0 + k, z1 - k, MARBLE, stone, r=.018)
        at = (cx, .13, cz)
        p.lathe([(.2, 0), (.22, .04), (.17, .08), (.16, .11), (.3, .2), (.4, .36), (.43, .52), (.4, .66), (.33, .76), (.32, .82), (.38, .86), (.42, .9), (.42, .95), (.37, .95), (.34, .9), (0, .88)],
                32, polished(), glaze, at=at)
        for y, r in ((.085, .172), (.2, .303), (.76, .335), (.95, .395)):
            S.ring(p, (cx, .13 + y, cz), (0, 1, 0), r, .012, polished(), gold, 36, 6)
        for i in range(10):  # a painted flower round the belly
            a = i / 10 * math.tau
            d = Vector((math.cos(a), 0, math.sin(a)))
            side = Vector((-d.z, 0, d.x))
            c = Vector((cx, .13 + .5, cz)) + d * .434
            for k in range(5):
                q = k * math.tau / 5
                p.leaf(c + side * math.cos(q) * .04 + Vector((0, math.sin(q) * .04, 0)), d, .03, (.94, .92, .85), PAINT, 1.2)
            S.dome(p, c, d, .018, .012, polished(), gold, 8)
        p.lathe([(.35, 0), (.2, .025), (0, .035)], 24, PATH, (.24, .17, .12), at=(cx, 1.02, cz))
        S.pebbles(p, cx - .2, cx + .2, cz - .2, cz + .2, 24, .035, (.6, .55, .48), 1.05)
        base = Vector((cx, 1.03, cz))
        canes = ((0, .1, .95), (2.2, .16, .62), (4.3, .14, .4))
        for c_i, (a, lean, height) in enumerate(canes):
            top = base + Vector((math.cos(a) * lean, height, math.sin(a) * lean))
            foot = base + Vector((math.cos(a) * .08, 0, math.sin(a) * .08))
            p.tube([foot, foot.lerp(top, .5) + Vector((math.cos(a) * .03, 0, math.sin(a) * .03)), top], lambda t: .042 - .016 * t, TIMBER, (.52, .55, .3), 9)
            for i in range(1, int(height / .09)):
                q = foot.lerp(top, i * .09 / height)
                S.ring(p, q, (0, 1, 0), .042 - .016 * i * .09 / height, .006, TIMBER, (.62, .5, .3), 12, 4)
            for k in range(6 if c_i == 0 else 5):
                an = k * 2.39996 + c_i * 1.3 + n
                d = Vector((math.cos(an), 0, math.sin(an)))
                side = Vector((-d.z, 0, d.x))
                L = p.r.uniform(.62, .92)
                up = p.r.uniform(.35, .85) - k * .05
                spine = [top + d * (L * t * .82) + Vector((0, up * t * 1.1 - .75 * t * t * t, 0)) for t in (i / 8 for i in range(9))]
                col = shade(GREENS[(k + c_i) % 4], p.r.uniform(.8, 1.2))
                p.tube(spine, lambda t: .012 * (1 - t) + .002, LEAF, shade(col, .85), 4)
                for i in range(1, 18):
                    t = i / 18
                    j = min(7, int(t * 8))
                    q = spine[j].lerp(spine[j + 1], t * 8 - j)
                    w = .24 * math.sin(math.pi * min(1, t * .85 + .12)) ** .7
                    for s in (-1, 1):
                        tip = q + side * s * w + d * w * .7 + Vector((0, -w * .4, 0))
                        m = q.lerp(tip, .5) + Vector((0, .03, 0))
                        e = d * .022
                        p.add([q - e * .4, m - e, tip, m + e, q + e * .4], [(0, 1, 3, 4), (1, 2, 3)], LEAF, shade(col, p.r.uniform(.82, 1.18)))
        small(p)
        for i in range(16):
            x, z = cx + p.r.uniform(-.75, .75), cz + p.r.uniform(-.75, .75)
            if max(abs(x - cx), abs(z - cz)) > .46:
                p.leaf((x, .012, z), (0, 1, 0), .03, shade((.85, .72, .3), p.r.uniform(.6, 1.1)), LEAF, 3)
        small(p, False)


def small(p, on=True):
    p.small = on


# ---------------------------------------------------------------- armour
@piece('Suits of armour')
def armour(p, B):
    steel, dim, dark, gold = (.66, .69, .74), (.42, .45, .5), (.06, .06, .07), (.86, .66, .28)
    M = polished()
    for x0, x1, y0, y1, z0, z1 in B:
        cx, cz = (x0 + x1) / 2, (z0 + z1) / 2
        S.rbox(p, x0, x1, y0, y0 + .08, z0, z1, MARBLE, (.9, .86, .76), r=.015)
        S.rbox(p, x0 + .03, x1 - .03, y0 + .08, y0 + .18, z0 + .03, z1 - .03, MARBLE, (.93, .9, .8), r=.02)
        S.rbox(p, cx - .11, cx + .11, y0 + .095, y0 + .15, z1 - .034, z1 - .022, M, gold, r=.004)
        b = y0 + .18

        def plate(prof, at, segs=18, col=steel, rot=None):
            p.lathe(prof, segs, M, col, at=at, rot=rot)

        for s in (-1, 1):
            x = cx + s * .095
            # sabatons with lames and a point
            S.shell(p, S.fillet([(cz - .07, b), (cz + .13, b), (cz + .2, b + .018), (cz + .1, b + .065), (cz + .01, b + .095), (cz - .07, b + .085)], 4), x - .052, x + .052, M, steel, r=.022, seg=3, axis='x')
            for k in range(4):
                S.seam(p, [(x - .05, b + .06 - k * .008, cz + .02 + k * .032), (x, b + .094 - k * .013, cz + .02 + k * .032), (x + .05, b + .06 - k * .008, cz + .02 + k * .032)], .0035, col=dark)
            plate([(.052, .08), (.05, .13), (.068, .24), (.074, .32), (.06, .42), (.055, .45)], (x, b, cz))
            p.tube([(x, b + .1, cz + .052), (x, b + .3, cz + .078), (x, b + .44, cz + .058)], .007, M, dim, 5)
            S.dome(p, (x, b + .485, cz + .035), (0, 0, 1), .062, .05, M, steel, 14)
            S.shell(p, [(x + s * .045, b + .44), (x + s * .105, b + .485), (x + s * .045, b + .53)], cz - .012, cz + .012, M, steel, r=.006)
            for k in (-1, 1):
                S.ring(p, (x, b + .485 + k * .045, cz), (0, 1, 0), .06, .009, M, dim, 16, 5)
            plate([(.06, .52), (.072, .6), (.088, .74), (.086, .84), (.07, .86)], (x, b, cz))
            for k in (.55, .82):
                S.ring(p, (x, b + k, cz), (0, 1, 0), .064 + (k - .55) * .08, .007, M, gold, 18, 4)
        # mail, faulds and tassets
        plate([(.17, .78), (.15, .9), (.135, .96)], (cx, b, cz), 24, dim)
        for row in range(5):
            y = b + .78 + row * .022
            r = .172 - row * .005
            for i in range(36):
                a = (i + row % 2 * .5) / 36 * math.tau
                S.ring(p, (cx + math.cos(a) * r, y, cz + math.sin(a) * r), (math.cos(a), 0, math.sin(a)), .013, .0035, M, steel, 8, 3)
        for k in range(3):
            y = b + .97 - k * .045
            plate([(.137 + k * .016, -.04), (.13 + k * .014, .012)], (cx, y, cz), 24, steel if k % 2 else shade(steel, .92))
        for s in (-1, 1):
            turn = rot('Y', s * 24)
            S.shell(p, S.fillet([(-.075, b + .9, .01), (.075, b + .9, .01), (.068, b + .72, .03), (0, b + .68, .02), (-.068, b + .72, .03)], 3), .135, .155, M, steel, r=.008,
                    warp=lambda co, turn=turn, cx=cx, cz=cz: Vector((cx, 0, cz)) + turn @ Vector((co.x, co.y, co.z - (co.x / .075) ** 2 * .02)))
        S.ring(p, (cx, b + .975, cz), (0, 1, 0), .138, .022, FABRIC, (.24, .12, .06), 28, 8)
        S.rbox(p, cx - .03, cx + .03, b + .95, b + 1.0, cz + .145, cz + .17, M, gold, r=.008)
        # breastplate with its ridge
        rows = []
        for y, w, d in ((.98, .128, .105), (1.06, .136, .12), (1.18, .175, .14), (1.3, .19, .135), (1.4, .17, .11), (1.46, .1, .08)):
            row = []
            for i in range(28):
                a = i / 28 * math.tau
                ca, sa = math.cos(a), math.sin(a)
                ridge = 1 + max(0, sa) ** 14 * .13
                row.append(Vector((cx + ca * w, b + y, cz + sa * d * ridge)))
            rows.append(row)
        S.loft(p, rows, M, steel, caps=True, closed=True)
        p.tube([(cx, b + 1.0, cz + .12), (cx, b + 1.22, cz + .162), (cx, b + 1.42, cz + .112)], .006, M, gold, 5)
        S.puck(p, (cx - .08, b + 1.3, cz + .127), (-.3, 0, 1), .032, .012, M, gold, 14)
        for k, y in enumerate((1.46, 1.49, 1.52)):
            plate([(.105 - k * .012, 0), (.098 - k * .012, .03)], (cx, b + y, cz), 24, steel if k % 2 == 0 else dim)
        # arms
        for s in (-1, 1):
            sh = Vector((cx + s * .2, b + 1.36, cz))
            el = sh + Vector((s * .055, -.3, .015))
            hand = el + Vector((-s * .025, -.19, .13))
            for k in range(3):  # layered pauldron
                S.dome(p, sh + Vector((s * (.012 + k * .014), .02 - k * .052, 0)), (s * (.45 + k * .28), 1, 0), .098 - k * .012, .07 - k * .008, M, steel if k % 2 == 0 else shade(steel, .9), 18)
            S.puck(p, sh + Vector((s * .03, .03, .082)), (0, .2, 1), .02, .012, M, gold, 10)
            p.tube([sh, el], lambda t: .055 - .012 * t, M, steel, 14)
            S.dome(p, el + Vector((0, 0, -.02)), (s * .3, 0, -1), .058, .05, M, steel, 14)
            S.shell(p, [(el.x + s * .03, el.y - .045), (el.x + s * .11, el.y), (el.x + s * .03, el.y + .045)], el.z - .01, el.z + .01, M, steel, r=.005)
            p.tube([el, hand], lambda t: .048 - .012 * t, M, steel, 14)
            way = (hand - el).normalized()
            p.tube([hand - way * .05, hand - way * .005], lambda t: .05 - .006 * t, M, dim, 14)
            blob_at = hand + way * .035
            S.rbox(p, blob_at.x - .033, blob_at.x + .033, blob_at.y - .045, blob_at.y + .035, blob_at.z - .028, blob_at.z + .028, M, dim, r=.022, seg=3)
            for f in range(4):
                a = blob_at + Vector(((f - 1.5) * .017, -.035, .014))
                p.tube([a, a + Vector((0, -.035, .012)), a + Vector((0, -.052, -.012))], .0095, M, steel, 6)
        # helm: a rounded skull, a pointed visor, a comb and a plume
        hy = b + 1.55
        plate([(.075, 0), (.09, .012), (.082, .03), (.102, .08), (.104, .14), (.09, .19), (.058, .222), (0, .235)], (cx, hy, cz), 24)
        S.shell(p, S.fillet([(cz + .04, hy + .035), (cz + .14, hy + .075), (cz + .158, hy + .105), (cz + .11, hy + .175), (cz + .04, hy + .19)], 4), cx - .072, cx + .072, M, steel, r=.04, seg=4, axis='x')
        for k, y in enumerate((.108, .132)):
            S.seam(p, [(cx - .066, hy + y, cz + .09), (cx - .03, hy + y, cz + .146 - k * .012), (cx, hy + y, cz + .162 - k * .016), (cx + .03, hy + y, cz + .146 - k * .012), (cx + .066, hy + y, cz + .09)], .0065, col=dark)
        for i in range(10):
            S.dome(p, (cx - .045 + (i % 5) * .022, hy + .058 + (i // 5) * .018, cz + .128 - abs(i % 5 - 2) * .014), (0, 0, 1), .0045, .003, PAINT, dark, 6)
        for s in (-1, 1):
            S.puck(p, (cx + s * .09, hy + .13, cz + .045), (s, 0, .3), .022, .014, M, gold, 12)
        p.tube([(cx, hy + .18, cz + .11), (cx, hy + .24, cz + .02), (cx, hy + .22, cz - .07), (cx, hy + .15, cz - .1)], .012, M, gold, 8)
        for i in range(42):
            t = p.r.random()
            a = Vector((cx + p.r.uniform(-.02, .02), hy + .235, cz - .02))
            m = a + Vector((p.r.uniform(-.06, .06), .08 + p.r.random() * .07, -.07 - t * .08))
            e = m + Vector((p.r.uniform(-.06, .06), -.1 - t * .16, -.08 - t * .08))
            p.tube([a, m, e], lambda u: .011 * math.sin(math.pi * min(.92, u + .12)) + .001, FABRIC, shade((.8, .06, .1), p.r.uniform(.7, 1.25)), 3)
        # sword at the hip, shield on the arm, halberd in the other hand
        sx = cx - .185
        p.tube([(sx, b + .97, cz + .04), (sx - .035, b + .42, cz - .09)], lambda t: .024 - .007 * t, FABRIC, (.2, .08, .06), 8)
        p.tube([(sx + .002, b + .99, cz + .045), (sx + .016, b + 1.11, cz + .074)], .013, FABRIC, (.24, .12, .06), 8)
        S.bar(p, (sx - .055, b + .98, cz + .05), (sx + .06, b + 1.0, cz + .04), .011, M, gold, 8)
        S.dome(p, (sx + .018, b + 1.12, cz + .078), (.1, 1, .25), .022, .03, M, gold, 10)
        s = -1 if cx < 0 else 1
        sh_c = Vector((cx + s * .27, b + 1.0, cz + .13))
        turn = rot('Y', s * 18)

        def shield(k, y_off, t0, t1, col, surf):
            pts = [(-.13 * k, .14 * k), (.13 * k, .14 * k), (.125 * k, 0), (.08 * k, -.1 * k), (0, -.17 * k), (-.08 * k, -.1 * k), (-.125 * k, 0)]
            S.shell(p, pts, t0, t1, surf, col, r=.006, warp=lambda co: sh_c + turn @ Vector((co.x, co.y + y_off, co.z - (co.x / .13) ** 2 * .03)))

        shield(1, 0, -.012, .006, gold, M)
        shield(.86, 0, .004, .016, (.09, .14, .34), PAINT + SHINY)
        for i in range(14):
            a = i / 14 * math.tau
            S.dome(p, sh_c + turn @ Vector((math.cos(a) * .045, math.sin(a) * .045 - .005, .02)), turn @ Vector((0, 0, 1)), .013, .008, M, gold, 7)
        S.dome(p, sh_c + turn @ Vector((0, -.005, .016)), turn @ Vector((0, 0, 1)), .032, .022, M, gold, 14)
        px = cx - s * .27
        pz = cz + .14
        p.tube([(px, b, pz), (px, y1 - .1, pz)], .017, TIMBER + TURN, (.32, .2, .11), 9)
        for k in range(5):
            S.ring(p, (px, b + 1.04 - k * .035, pz), (0, 1, 0), .019, .005, FABRIC, (.5, .08, .08), 10, 4)
        p.lathe([(.022, 0), (.026, .05), (.012, .08), (.02, .12), (0, .3)], 6, M, steel, at=(px, y1 - .2, pz))
        S.shell(p, S.fillet([(px - s * .012, y1 - .2), (px - s * .15, y1 - .1, .02), (px - s * .12, y1 - .2, .04), (px - s * .16, y1 - .31, .02), (px - s * .012, y1 - .24)], 4), pz - .007, pz + .007, M, steel, r=.004)
        S.shell(p, [(px + s * .012, y1 - .2), (px + s * .12, y1 - .19), (px + s * .09, y1 - .225), (px + s * .012, y1 - .235)], pz - .007, pz + .007, M, steel, r=.004)


# ------------------------------------------------------------- four-poster
@piece('Four-poster bed')
def fourposter(p, B):
    x0, x1, y0, y1, z0, z1 = B[0]
    wood, deep, gold = (.46, .24, .14), (.34, .17, .1), (.86, .66, .28)
    red, linen = (.55, .06, .1), (.94, .92, .86)
    xm = (x0 + x1) / 2
    top = y0 + 2.3
    # frame, carved side rails
    for x in (x0 + .09, x1 - .17):
        S.rbox(p, x, x + .08, y0 + .2, y0 + .46, z0 + .12, z1 - .12, TIMBER, wood, r=.02)
        S.rbox(p, x - .012, x + .092, y0 + .43, y0 + .48, z0 + .12, z1 - .12, TIMBER, deep, r=.015)
    for z in (z0 + .08, z1 - .16):
        S.rbox(p, x0 + .12, x1 - .12, y0 + .2, y0 + .46, z, z + .08, TIMBER, wood, r=.02)
    # posts, turned
    for x in (x0 + .09, x1 - .09):
        for z in (z0 + .09, z1 - .09):
            p.lathe([(.05, 0), (.085, .04), (.085, .1), (.055, .13), (.07, .2), (.07, .52), (.05, .56), (.08, .62), (.085, .72), (.04, .86), (.035, .9), (.058, .94), (.045, .99),
                     (.05, 1.2), (.038, 1.9), (.055, 1.96), (.035, 2.0), (.04, 2.2), (.06, 2.24), (.06, 2.3)], 14, TIMBER + TURN, wood, at=(x, y0, z), flute=.0)
            p.lathe([(.02, 0), (.055, .03), (.02, .07), (.045, .11), (0, .18)], 12, TIMBER, deep, at=(x, top + .06, z))
    # headboard: an arched panel with carving
    head = [(x0 + .12, y0 + .3), (x1 - .12, y0 + .3), (x1 - .12, y0 + 1.12)] + [(xm + (x1 - x0 - .24) / 2 * math.cos(t), y0 + 1.12 + math.sin(t) * .3) for t in (i / 14 * math.pi for i in range(1, 14))] + [(x0 + .12, y0 + 1.12)]
    S.shell(p, head, z0 + .06, z0 + .12, TIMBER, wood, r=.018)
    p.tube([(u, v, z0 + .125) for u, v in head[2:]], .028, TIMBER, deep, 8)
    for i in range(3):
        a = x0 + .24 + i * (x1 - x0 - .48) / 3
        w = (x1 - x0 - .48) / 3 - .08
        for ua, ub, va, vb in ((a, a + w, .52, .56), (a, a + w, 1.04, 1.08), (a, a + .04, .56, 1.04), (a + w - .04, a + w, .56, 1.04)):
            S.rbox(p, ua, ub, y0 + va, y0 + vb, z0 + .115, z0 + .145, TIMBER, deep, r=.008, seg=1)
    for i in range(22):  # carved fan
        a = math.pi * i / 21
        p.tube([(xm, y0 + 1.13, z0 + .13), (xm + math.cos(a) * .24, y0 + 1.13 + math.sin(a) * .2, z0 + .14)], lambda t: .007 + .012 * t, TIMBER, shade(gold, .9) if i % 2 else wood, 5)
    S.dome(p, (xm, y0 + 1.13, z0 + .125), (0, 0, 1), .06, .045, METAL, gold, 16)
    # footboard
    S.rbox(p, x0 + .12, x1 - .12, y0 + .3, y0 + .72, z1 - .12, z1 - .06, TIMBER, wood, r=.018)
    S.rbox(p, x0 + .1, x1 - .1, y0 + .72, y0 + .77, z1 - .135, z1 - .045, TIMBER, deep, r=.016)
    for i in range(3):
        u = x0 + .26 + i * (x1 - x0 - .52) / 3
        S.rbox(p, u + .03, u + (x1 - x0 - .52) / 3 - .03, y0 + .37, y0 + .66, z1 - .065, z1 - .045, TIMBER, shade(wood, 1.18), r=.012)
        S.dome(p, (u + (x1 - x0 - .52) / 6, y0 + .515, z1 - .045), (0, 0, 1), .03, .022, METAL, gold, 10)
    # mattress, then a duvet that falls over the sides in folds
    S.rbox(p, x0 + .17, x1 - .17, y0 + .44, y0 + .66, z0 + .12, z1 - .14, FABRIC, linen, r=.08, seg=4)

    def cover(za, zb, lift, col, over=.0):
        rows = []
        nz = 26
        for j in range(nz + 1):
            z = za + (zb - za) * j / nz
            row = []
            for i in range(31):
                u = i / 30 * 2 - 1
                a = abs(u)
                half = (x1 - x0) / 2 - .15
                if a < .72:
                    x = xm + math.copysign(a / .72 * half, u)
                    y = y0 + .69 + lift + noise.noise(Vector((x * 3.3, z * 3.3, lift * 9))) * .035 + math.sin(z * 9 + x * 4) * .006
                else:
                    t = (a - .72) / .28
                    fold = math.sin(z * 19 + u * 2) * .022 * t
                    x = xm + math.copysign(half + math.sin(t * math.pi / 2) * .035 + t * over + fold, u)
                    y = y0 + .69 + lift - (1 - math.cos(t * math.pi / 2)) * .05 - t * .34
                row.append(Vector((x, y, z)))
            rows.append(row)
        S.loft(p, rows, FABRIC, col, caps=False, closed=False)
        return rows

    rows = cover(z0 + .68, z1 - .15, .0, red, .02)
    for edge in (rows[0], rows[-1]):
        p.tube(edge, .012, FABRIC, gold, 5)
    cover(z0 + .55, z0 + .86, .035, linen, .025)
    band = cover(z1 - .62, z1 - .36, .022, (.82, .62, .26), .032)
    for edge in (band[0], band[-1]):
        p.tube(edge, .009, FABRIC, red, 4)
    # pillows
    for dx, z, w, h_, col, tilt in ((-.44, z0 + .3, .34, .16, linen, -28), (.44, z0 + .3, .34, .16, linen, -28), (-.3, z0 + .52, .26, .13, red, -18), (.34, z0 + .54, .24, .12, (.82, .62, .26), -14)):
        bm = bmesh.new()
        bmesh.ops.create_cube(bm, size=2)
        bmesh.ops.subdivide_edges(bm, edges=bm.edges[:], cuts=7, use_grid_fill=True)
        turn = rot('X', tilt)
        for v in bm.verts:
            a, c, d = v.co
            puff = max(0, 1 - a * a) ** .42 * max(0, 1 - d * d) ** .42
            q = Vector((a * w * (.93 + .07 * d * d), c * h_ * (.12 + .88 * puff), d * h_ * 1.25 * (.93 + .07 * a * a)))
            v.co = Vector((xm + dx, y0 + .76, z)) + turn @ q
        S.finish_bm(p, bm, FABRIC, col)
    # canopy, pleated valance with fringe, curtains tied back
    for x in (x0 + .09, x1 - .09):
        S.rbox(p, x - .06, x + .06, top - .04, top + .07, z0 + .03, z1 - .03, TIMBER, wood, r=.022)
    for z in (z0 + .09, z1 - .09):
        S.rbox(p, x0 + .03, x1 - .03, top - .04, top + .07, z - .06, z + .06, TIMBER, wood, r=.022)
    rows = []
    for j in range(13):
        w = j / 12
        rows.append([Vector((x0 + .1 + (x1 - x0 - .2) * i / 16, top + .04 - math.sin(math.pi * w) * math.sin(math.pi * i / 16) * .09, z0 + .1 + (z1 - z0 - .2) * w)) for i in range(17)])
    S.loft(p, rows, FABRIC, shade(red, .8), caps=False, closed=False)

    def drape(a, b, out):
        a, b, out = Vector(a), Vector(b), Vector(out)
        n = int((b - a).length / .035)
        rows = []
        for i in range(n + 1):
            t = i / n
            q = a.lerp(b, t)
            fold = math.sin(i * 1.25) * .022
            swag = .2 + .07 * abs(math.sin(math.pi * t * 3))
            rows.append([q + out * (.07 + fold * k) + Vector((0, -swag * k / 1.0, 0)) for k in (0, .33, .66, 1.0)])
        cloth_rows(p, rows, red, hem=gold)
        for i in range(0, n, 2):
            v = rows[i][-1]
            p.tube([v + Vector((0, -.008, 0)), v + Vector((0, -.06, 0))], lambda t: .006 + .004 * t, FABRIC, gold, 4)

    drape((x0 + .08, top - .03, z1 - .09), (x1 - .08, top - .03, z1 - .09), (0, 0, 1))
    drape((x0 + .09, top - .03, z0 + .08), (x0 + .09, top - .03, z1 - .08), (-1, 0, 0))
    drape((x1 - .09, top - .03, z0 + .08), (x1 - .09, top - .03, z1 - .08), (1, 0, 0))
    for x, sx in ((x0 + .09, 1), (x1 - .09, -1)):
        for z, sz, wide in ((z0 + .09, 1, .42), (z1 - .09, -1, .26)):
            rows = []
            for y, w in ((top - .05, 1.0), (top - .5, .86), (y0 + 1.42, .36), (y0 + 1.3, .2), (y0 + 1.18, .34), (y0 + .9, .55), (y0 + .5, .66)):
                row = []
                for i in range(19):
                    t = i / 18
                    fold = math.sin(i * 1.7) * .035 * (.4 + w)
                    row.append(Vector((x + sx * (.02 + t * wide * w) , y - (t * .1 if y < y0 + 1.6 else 0), z - sz * (.05 - fold * .8))))
                rows.append(row)
            S.loft(p, rows, FABRIC, red, caps=False, closed=False)
            p.tube([r[-1] for r in rows], .014, FABRIC, gold, 5)
            S.ring(p, (x + sx * .05, y0 + 1.3, z), (0, 1, 0), .082, .014, FABRIC, gold, 18, 6)
            for k in range(2):
                p.tube([(x + sx * .11, y0 + 1.3, z - sz * .06), (x + sx * (.13 + k * .03), y0 + 1.1, z - sz * .08)], lambda t: .01 + .014 * t, FABRIC, gold, 6)
    # a trunk at the foot and slippers
    for i in range(2):
        x = x0 - .05 + i * .16
        S.rbox(p, x - .055, x + .055, y0, y0 + .05, z0 + 1.2 + i * .06, z0 + 1.46 + i * .06, FABRIC, (.5, .1, .12), r=.024, seg=3, rot=rot('Y', 8 - i * 20))
    small(p)
    for _ in range(40):
        x, z = p.r.uniform(x0 - .3, x1 + .3), p.r.uniform(z1 + .02, z1 + .55)
        p.leaf((x, y0 + .012, z), (0, 1, 0), .028, (.8, .08, .14), PAINT, 1.2)
    small(p, False)


# ------------------------------------------------------------- grand piano
@piece('Grand piano')
def piano(p, B):
    x0, x1, _, h, z0, z1 = B[0]
    black, ivory, gold = (.02, .02, .025), (.95, .93, .86), (.86, .66, .28)
    G = PAINT + SHINY
    front = z1 - .28
    W = x1 - x0
    out = S.fillet([(x0, front), (x1, front), (x1, front - .5, .2), (x1 - .16, front - .8, .3), (x1 - .62, front - 1.0, .3), (x1 - .72, z0, .24), (x0 + .28, z0, .26), (x0, z0 + .34, .22)], 7)

    def inner(k):
        c = Vector((sum(q[0] for q in out) / len(out), sum(q[1] for q in out) / len(out)))
        return [(c.x + (u - c.x) * k, c.y + (v - c.y) * k) for u, v in out]

    # the case: a bottom, a rim standing round the works
    S.shell(p, out, .62, .72, G, black, r=.02, axis='y')
    for i in range(len(out)):
        a, b = out[i], out[(i + 1) % len(out)]
        if abs(a[1] - front) < .01 and abs(b[1] - front) < .01:
            continue
        ia, ib = inner(.955)[i], inner(.955)[(i + 1) % len(out)]
        p.add([(a[0], .72, a[1]), (b[0], .72, b[1]), (b[0], .95, b[1]), (a[0], .95, a[1]), (ia[0], .72, ia[1]), (ib[0], .72, ib[1]), (ib[0], .95, ib[1]), (ia[0], .95, ia[1])],
              [(0, 1, 2, 3), (5, 4, 7, 6), (3, 2, 6, 7)], G, black)
    p.tube([(u, .952, v) for u, v in inner(.977)], .016, G, black, 8)
    p.tube([(u, .735, v) for u, v in out + out[:1]], .009, METAL, gold, 6)
    S.shell(p, inner(.95), .72, .745, TIMBER, (.86, .58, .28), r=.004, seg=1, axis='y')
    # the iron frame, strings, pins and dampers
    for a, b in (((x0 + .1, front - .2), (x1 - .1, front - .2)), ((x0 + .1, front - .2), (x0 + .2, z0 + .2)), ((x0 + .55, front - .2), (x1 - .72, z0 + .14)), ((x0 + .2, z0 + .22), (x1 - .7, z0 + .14)), ((x0 + 1.05, front - .2), (x1 - .3, front - .72))):
        S.bar(p, (a[0], .8, a[1]), (b[0], .8, b[1]), .028, METAL, gold, 6)
    for i in range(34):
        u = x0 + .14 + i * (W - .3) / 34
        far = max(z0 + .18, front - .5 - (x1 - u) * 1.3) if u > x1 - .75 else z0 + .18 + max(0, x0 + .3 - u) * .8
        S.bar(p, (u, .825, front - .16), (u - (.05 if i < 12 else 0), .805, far), .0022 if i > 11 else .0035, METAL, (.75, .76, .8) if i > 11 else (.72, .48, .3), 3)
        S.dome(p, (u, .83, front - .16), (0, 1, 0), .006, .02, METAL, (.6, .62, .66), 6)
        if i % 2 == 0:
            S.rbox(p, u - .012, u + .012, .84, .86, front - .34, front - .26, FABRIC, (.5, .04, .05), r=.004, seg=1)
    # keybed, keys, cheek blocks and fallboard
    S.rbox(p, x0, x1, .62, .7, front - .02, z1 - .02, G, black, r=.016)
    for x in (x0, x1 - .09):
        S.rbox(p, x, x + .09, .68, .81, front - .04, z1 - .0, G, black, r=.035, seg=3)
    S.rbox(p, x0 + .09, x1 - .09, .76, .86, front - .03, front + .02, G, black, r=.012)
    n = 36
    w = (W - .2) / n
    for i in range(n):
        u = x0 + .1 + i * w
        S.rbox(p, u + .0018, u + w - .0018, .7, .73, front + .02, z1 - .025, PAINT + SHINY, ivory, r=.005, seg=1)
        if i % 7 not in (2, 6) and i < n - 1:
            S.rbox(p, u + w - .011, u + w + .011, .73, .755, front + .02, front + .155, G, black, r=.006, seg=1)
    S.seam(p, [(x0 + .09, .733, front + .02), (x1 - .09, .733, front + .02)], .006, col=(.55, .04, .05))
    details.word(p, 'STRIKE 1000', ((x0 + x1) / 2, .81, front + .022), (1, 0, 0), (0, 1, 0), .008, gold)
    # turned legs on castors, pedal lyre
    for x, z in ((x0 + .15, front - .08), (x1 - .15, front - .08), (x0 + .4, z0 + .28)):
        p.lathe([(.03, .06), (.038, .09), (.028, .12), (.05, .2), (.055, .44), (.085, .5), (.06, .53), (.09, .57), (.095, .62)], 18, G, black, at=(x, 0, z))
        S.ring(p, (x, .095, z), (0, 1, 0), .033, .012, METAL, gold, 14, 5)
        S.puck(p, (x - .025, .032, z), (1, 0, 0), .032, .05, METAL, gold, 14)
    xm = (x0 + x1) / 2
    for dx in (-.11, .11):
        p.tube([(xm + dx * 1.3, .62, front - .2), (xm + dx * .8, .4, front - .2), (xm + dx, .09, front - .2)], .022, G, black, 8)
    S.rbox(p, xm - .17, xm + .17, .03, .11, front - .25, front - .15, G, black, r=.03)
    for dx in (-.09, 0, .09):
        p.tube([(xm + dx, .07, front - .16), (xm + dx * 1.15, .045, front - .03), (xm + dx * 1.2, .05, front + .02)], lambda t: .009 + .007 * t, METAL, gold, 7)
    # the lid, hinged on the straight side and propped
    hinge = Vector((x0 + .02, .965, 0))
    turn = rot('Z', 30)

    def lidded(co):
        q = co - hinge
        return hinge + turn @ Vector((q.x * .96, q.y, q.z))

    lid = [(u, min(v, front - .3)) for u, v in out]
    S.shell(p, lid, .965, .99, G, black, r=.009, axis='y', warp=lidded)
    stick = lidded(Vector((x0 + .02 + (W - .5) * .95, .965, front - .5)))
    p.tube([(x1 - .3, .93, front - .5), stick], .011, METAL, gold, 7)
    for z in (z0 + .45, front - .42):
        S.puck(p, (x0 + .012, .962, z), (-1, 0, 0), .018, .02, METAL, gold, 10)
    # music desk with the piece they were playing
    tilt = rot('X', -14)
    base = Vector((xm, .965, front - .1))

    def on(u, v, d=0.):
        return base + tilt @ Vector((u, v, d))

    S.rbox(p, -.36, .36, -.012, .012, -.02, .04, G, black, r=.008, warp=lambda co: co + base)
    for a, b in (((-.34, .0), (-.34, .2)), ((.34, .0), (.34, .2)), ((-.34, .2), (.34, .2)), ((0, .0), (0, .2))):
        p.tube([on(*a), on(*b)], .012, G, black, 7)
    for k in range(5):
        p.tube([on(-.34 + k * .17, .02), on(-.26 + k * .17, .18)], .006, G, black, 4)
    for s in (-1, 1):
        u = s * .125
        p.add([on(u - .11, .015, .016), on(u + .11, .015, .016), on(u + .11, .23, .016), on(u - .11, .23, .016)], [(0, 1, 2, 3)], PAINT, (.97, .95, .87))
        for k in range(5):
            y = .06 + k * .034
            p.tube([on(u - .09, y, .019), on(u + .09, y, .019)], .0022, PAINT, (.2, .2, .22), 3)
            for j in range(4):
                S.dome(p, on(u - .07 + j * .045 + p.r.random() * .01, y + p.r.choice((-.009, .0, .009)), .018), tilt @ Vector((0, 0, 1)), .007, .004, PAINT, black, 6)
    # candelabrum, a glass left behind, pages on the floor
    at = (x1 - .34, .965, front - .5)
    p.lathe([(.07, 0), (.02, .03), (.014, .18), (.03, .2)], 14, METAL, gold, at=at)
    for dx in (-.09, 0, .09):
        top = Vector(at) + Vector((dx, .2 if dx else .27, 0))
        if dx:
            p.tube([Vector(at) + Vector((0, .13, 0)), Vector(at) + Vector((dx * .7, .13, 0)), top], .008, METAL, gold, 6)
        else:
            p.tube([Vector(at) + Vector((0, .18, 0)), top], .009, METAL, gold, 6)
        p.lathe([(.012, 0), (.02, .012), (.009, .016), (.009, .12), (0, .12)], 8, PAINT, (.96, .93, .83), at=top)
        p.lathe([(0, .122), (.009, .136), (0, .17)], 6, PAINT + GLOW, (1, .72, .25), at=top)
    small(p)
    for i in range(9):
        x, z, a = p.r.uniform(x0 - .4, x1 + .3), p.r.uniform(z1 + .03, z1 + .6), p.r.uniform(0, math.tau)
        u, v = Vector((math.cos(a), 0, math.sin(a))) * .08, Vector((-math.sin(a), 0, math.cos(a))) * .11
        c = Vector((x, .006 + i * .0012, z))
        p.add([c - u - v, c + u - v, c + u + v, c - u + v], [(0, 1, 2, 3)], PAINT, (.95, .93, .85), up=True)
        for k in range(4):
            q = c + v * (-.6 + k * .4) + Vector((0, .002, 0))
            p.tube([q - u * .75, q + u * .75], .0025, PAINT, (.25, .25, .28), 3)
    small(p, False)


# ------------------------------------------------------------- wine barrels
def cask(p, c, r, L, seed, tap=False):
    """A barrel on its side, its head towards +z."""
    c = Vector(c)
    wood = (.56, .34, .17)
    prof = [(r * k, y * L) for k, y in ((.82, 0), (.9, .1), (.97, .26), (1.0, .5), (.97, .74), (.9, .9), (.82, 1.0))]
    n = 22
    for i in range(n):  # staves
        a0, a1 = i / n * math.tau + .008, (i + 1) / n * math.tau - .008
        tone = shade(wood, .82 + ((i * 7 + seed) % 5) * .08)
        rows = [[c + Vector((math.cos(a) * rr, math.sin(a) * rr, y - L / 2)) for a in (a0, (a0 + a1) / 2, a1)] for rr, y in prof]
        S.loft(p, rows, TIMBER + TURN, tone, caps=False, closed=False)
    for s in (-1, 1):
        z = c.z + s * (L / 2 - .035)
        for k in range(6):  # head boards
            u0 = -r * .78 + k * r * .26
            u1 = u0 + r * .26 - .006
            hh = lambda u: math.sqrt(max(0, (r * .8) ** 2 - u * u))
            pts = [(c.x + u0, c.y - hh(u0)), (c.x + (u0 + u1) / 2, c.y - hh((u0 + u1) / 2)), (c.x + u1, c.y - hh(u1)), (c.x + u1, c.y + hh(u1)), (c.x + (u0 + u1) / 2, c.y + hh((u0 + u1) / 2)), (c.x + u0, c.y + hh(u0))]
            S.shell(p, pts, z - .012, z + .012, TIMBER + TURN, shade((.68, .46, .25), .85 + ((k + seed) % 3) * .1), r=.003, seg=1)
        S.ring(p, (c.x, c.y, c.z + s * (L / 2 - .008)), (0, 0, 1), r * .82, .014, TIMBER, shade(wood, .8), 30, 5)
    for t, k in ((.06, .875), (.2, .955), (.8, .955), (.94, .875)):
        z = c.z + (t - .5) * L
        p.lathe([(r * k + .004, -.022), (r * k + .012, .022)], 30, PAINT, (.2, .19, .2), at=(c.x, c.y, z), rot=rot('X', 90 if t < .5 else -90))
        for i in range(6):
            a = i / 6 * math.tau + .5
            S.dome(p, (c.x + math.cos(a) * (r * k + .01), c.y + math.sin(a) * (r * k + .01), z), (math.cos(a), math.sin(a), 0), .01, .006, METAL, (.45, .43, .42), 6)
    S.puck(p, (c.x, c.y + r * .99, c.z), (0, 1, 0), .035, .022, TIMBER, (.3, .18, .09), 10)
    if tap:
        a = Vector((c.x, c.y - r * .46, c.z + L / 2 - .02))
        p.tube([a, a + Vector((0, 0, .1))], .022, METAL, (.8, .62, .3), 10)
        p.tube([a + Vector((0, 0, .09)), a + Vector((0, -.055, .11))], .015, METAL, (.8, .62, .3), 8)
        S.bar(p, a + Vector((-.045, .045, .06)), a + Vector((.045, .045, .06)), .009, METAL, (.8, .62, .3))
        S.bar(p, a + Vector((0, 0, .06)), a + Vector((0, .045, .06)), .008, METAL, (.8, .62, .3))
    details.word(p, '1000', (c.x, c.y + r * .18, c.z + L / 2 - .018), (1, 0, 0), (0, 1, 0), r * .045, (.14, .08, .04))


@piece('Wine barrels')
def barrels(p, B):
    wood = (.42, .28, .16)
    for n, (x0, x1, y0, y1, z0, z1) in enumerate(B):
        cx, cz = (x0 + x1) / 2, (z0 + z1) / 2
        r, L = .31, z1 - z0 - .12
        for z in (z0 + .24, z1 - .24):  # cradle with a curved seat for each
            top = [(x0 - .0, y0 + .2)]
            for c in (x0 + .33, x1 - .33):
                top += [(c + math.cos(t) * .24, y0 + .2 - math.sin(t) * .11) for t in (math.pi - i / 8 * math.pi for i in range(9))]
            top += [(x1, y0 + .2)]
            S.shell(p, [(x0, y0), (x1, y0)] + top[::-1], z - .05, z + .05, TIMBER, wood, r=.012, seg=1)
        for x in (x0 + .33, x1 - .33):
            cask(p, (x, y0 + .39, cz), r, L, int(x * 10) % 7, tap=(x < cx) == (n == 0))
        cask(p, (cx, y0 + .92, cz - .02), r, L - .05, 3 + n)
        for x in (x0 + .03, x1 - .03):
            S.shell(p, [(x - .05, y0 + .18), (x + .05, y0 + .18), (x, y0 + .34)], cz - .05, cz + .05, TIMBER, shade(wood, 1.2), r=.01)
        side = 1 if n == 0 else -1
        tx = x0 + .33 if n == 0 else x1 - .33
        # jug under the tap, mallet, spill
        p.lathe([(0, 0), (.07, 0), (.095, .07), (.08, .14), (.05, .18), (.062, .21), (.052, .21), (.04, .18), (0, .17)], 18, CONC, (.72, .5, .32), at=(tx, y0, z1 + .06))
        p.tube([(tx + .07, y0 + .18, z1 + .06), (tx + .14, y0 + .13, z1 + .06), (tx + .09, y0 + .07, z1 + .06)], .012, CONC, (.72, .5, .32), 7)
        details.puddle(p, tx + side * .2, z1 + .2, .22, .18, (.16, .008, .03), y0 + .006)
        mx = cx + side * .4
        S.bar(p, (mx - .14, y0 + .03, z1 + .22), (mx + .14, y0 + .035, z1 + .3), .018, TIMBER, (.7, .48, .28), 8)
        p.lathe([(0, -.075), (.052, -.07), (.056, 0), (.052, .07), (0, .075)], 14, TIMBER, (.6, .4, .22), at=(mx + .16, y0 + .056, z1 + .305), rot=rot('Y', -15) @ rot('X', 90))
        S.rbox(p, cx - .07, cx + .07, y0 + .56, y0 + .66, z1 - .058, z1 - .046, FABRIC, (.08, .09, .08), r=.004)
        details.word(p, ('A 18', 'B 71')[n], (cx, y0 + .61, z1 - .044), (1, 0, 0), (0, 1, 0), .009, (.92, .9, .84))
        small(p)
        for i in range(10):
            S.dome(p, (p.r.uniform(x0 - .2, x1 + .2), y0, z1 + p.r.uniform(.05, .5)), (0, 1, 0), .02, .022, TIMBER, (.72, .52, .3), 8)
        details.cobweb(p, (x0 + .02, y0 + .9, z0 + .1), (.01, -.7, 0), (.28, -.22, 0), 5)
        small(p, False)


# ------------------------------------------------------------- time machine
def gear(p, c, R, t, col, teeth=14, axis='z'):
    c = Vector(c)
    pts = []
    for i in range(teeth):
        for k, r in ((0, R * .84), (.18, R), (.45, R), (.63, R * .84)):
            a = (i + k) / teeth * math.tau
            u, v = math.cos(a) * r, math.sin(a) * r
            pts.append((c.x + u, c.y + v) if axis == 'z' else (c.z + u, c.y + v))
    at = c.z if axis == 'z' else c.x
    S.shell(p, pts, at - t / 2, at + t / 2, METAL, col, r=.004, seg=1, axis='z' if axis == 'z' else 'x')
    n = Vector((0, 0, 1)) if axis == 'z' else Vector((1, 0, 0))
    for s in (-1, 1):
        q = c + n * s * t / 2
        S.puck(p, q, n * s, R * .26, .02, METAL, shade(col, .8), 14)
        for i in range(5):
            a = i / 5 * math.tau
            d = Vector((math.cos(a), math.sin(a), 0)) if axis == 'z' else Vector((0, math.sin(a), math.cos(a)))
            S.puck(p, q + d * R * .52, n * s, R * .12, .004, FABRIC, (.1, .08, .05), 10)


@piece('time machine')
def time_machine(p, B):
    x0, x1, y0, y1, z0, z1 = B[0]
    cx, cz, R = (x0 + x1) / 2, (z0 + z1) / 2, (x1 - x0) / 2
    teal, brass, copper, steel, glow = (.16, .62, .58), (.86, .64, .24), (.8, .42, .2), (.34, .36, .4), (.45, 1, .92)
    M = polished()

    def V(x, y, z):
        return Vector((cx + x, y0 + y, cz + z))

    # stepped base of riveted plates
    p.lathe([(R, 0), (R, .08), (R * .96, .1), (R * .9, .1), (R * .9, .18), (R * .86, .2), (R * .7, .2), (R * .68, .24), (0, .24)], 8, PAINT, steel, at=V(0, 0, 0), rot=rot('Y', 22.5))
    for i in range(8):
        a = i / 8 * math.tau
        d = Vector((math.cos(a), 0, math.sin(a)))
        side = Vector((-d.z, 0, d.x))
        face = V(0, 0, 0) + d * (R * .925)
        for s in (-1, 1):
            for y in (.025, .075):
                S.dome(p, face + side * s * .24 + Vector((0, y, 0)) - d * .0, d, .016, .01, METAL, brass, 8)
        for k in range(5):  # warning stripes
            u = -.15 + k * .075
            q = face + side * u + Vector((0, .02, 0)) + d * .004
            p.add([q, q + side * .037, q + side * .065 + Vector((0, .06, 0)), q + side * .028 + Vector((0, .06, 0))], [(3, 2, 1, 0)], PAINT, (.95, .7, .08))
            p.add([q, q + side * .037, q + side * .065 + Vector((0, .06, 0)), q + side * .028 + Vector((0, .06, 0))], [(0, 1, 2, 3)], PAINT, (.95, .7, .08))
    S.ring(p, V(0, .165, 0), (0, 1, 0), R * .91, .02, PAINT + GLOW, glow, 48, 6)
    S.ring(p, V(0, .245, 0), (0, 1, 0), R * .62, .018, METAL, brass, 40, 6)
    for i in range(24):
        a = i / 24 * math.tau
        S.seam(p, [V(math.cos(a) * .42, .242, math.sin(a) * .42), V(math.cos(a) * .59, .242, math.sin(a) * .59)], .006, col=(.12, .13, .15))
    # the core: a glass tube with something bright held in it
    p.lathe([(.4, .24), (.42, .3), (.34, .34), (.3, .4), (.22, .42), (0, .42)], 28, M, brass, at=V(0, 0, 0))
    p.lathe([(.19, .42), (.19, .9)], 24, GLASSY, (.35, .62, .66), at=V(0, 0, 0))
    p.lathe([(0, .46), (.07, .54), (.11, .66), (.07, .78), (0, .86)], 8, PAINT + GLOW, glow, at=V(0, 0, 0))
    for k in range(3):
        S.ring(p, V(0, .66, 0), rot('Y', k * 60) @ rot('X', 62) @ Vector((0, 1, 0)), .15, .007, PAINT + GLOW, (.8, 1, .97), 28, 4)
    p.lathe([(.23, .9), (.25, .93), (.21, .98), (.1, 1.02), (0, 1.02)], 28, M, brass, at=V(0, 0, 0))
    for i in range(6):
        a = i / 6 * math.tau
        S.bar(p, V(math.cos(a) * .2, .42, math.sin(a) * .2), V(math.cos(a) * .2, .9, math.sin(a) * .2), .013, METAL, brass, 8)
        for y in (.44, .9):
            S.dome(p, V(math.cos(a) * .2, y, math.sin(a) * .2), (math.cos(a), 0, math.sin(a)), .022, .016, METAL, brass, 8)
    # three rings of a gyroscope round it, held at different angles
    c = V(0, .92, 0)
    for r, n, col, teeth in ((.62, Vector((0, 0, 1)), brass, 48), (.52, rot('Y', 62) @ rot('X', 16) @ Vector((0, 0, 1)), copper, 32), (.43, rot('Y', -48) @ rot('X', -34) @ Vector((0, 0, 1)), steel, 24)):
        S.ring(p, c, n, r, .03 if r > .6 else .022, M, col, 56, 8)
        m = S.turn_to(n)
        for i in range(teeth):
            a = i / teeth * math.tau
            d = m @ Vector((math.cos(a), 0, math.sin(a)))
            S.puck(p, c + d * (r + .012), d, .013, .03, METAL, shade(col, .85), 6)
        for a in (0, math.pi):
            d = m @ Vector((math.cos(a), 0, math.sin(a)))
            S.dome(p, c + d * r, d, .05, .045, M, brass, 12)
    # a clock face on two sides of the top, hands going opposite ways
    c = V(0, 1.42, 0)
    S.bar(p, V(0, 1.02, 0), V(0, 1.2, 0), .035, METAL, brass, 10)
    S.ring(p, c, (0, 0, 1), .235, .032, M, brass, 40, 10)
    p.lathe([(.22, -.035), (.225, 0), (.22, .035)], 32, PAINT + GLOW, (.8, .96, .92), at=c, rot=rot('X', 90))
    for s in (-1, 1):
        S.ring(p, c + Vector((0, 0, s * .038)), (0, 0, 1), .2, .006, METAL, brass, 36, 4)
        for i in range(12):
            a = i / 12 * math.tau
            p.tube([c + Vector((math.cos(a) * .165, math.sin(a) * .165, s * .044)), c + Vector((math.cos(a) * .2, math.sin(a) * .2, s * .044))], .007 if i % 3 == 0 else .0035, PAINT, (.06, .07, .08), 4)
        p.tube([c + Vector((0, 0, s * .05)), c + Vector((.015 * s, .15, s * .05))], lambda t: .012 - .008 * t, PAINT, (.06, .07, .08), 6)
        p.tube([c + Vector((0, 0, s * .056)), c + Vector((.11 * s, -.035, s * .056))], lambda t: .014 - .01 * t, PAINT, (.06, .07, .08), 6)
        S.dome(p, c + Vector((0, 0, s * .052)), (0, 0, s), .022, .016, METAL, brass, 10)
    gear(p, V(0, 1.72, 0), .1, .04, brass, 12)
    # coil pylons with sparks leaping to the core
    for k in range(4):
        a = k * math.pi / 2 + math.pi / 4
        x, z = math.cos(a) * R * .74, math.sin(a) * R * .74
        p.lathe([(.11, .2), (.1, .28), (.05, .3)], 16, M, brass, at=V(x, 0, z))
        S.bar(p, V(x, .26, z), V(x, 1.14, z), .028, FABRIC, (.1, .08, .07), 10)
        for i in range(20):
            S.ring(p, V(x, .4 + i * .031, z), (0, 1, 0), .046, .0135, M, copper, 18, 5)
        for y in (.36, 1.04):
            p.lathe([(.075, 0), (.08, .02), (.075, .04), (0, .045)], 16, M, brass, at=V(x, y, z))
        S.ring(p, V(x, 1.16, z), (0, 1, 0), .075, .028, M, steel, 24, 10)
        S.dome(p, V(x, 1.16, z), (0, 1, 0), .052, .07, PAINT + GLOW, glow, 12)
        pts = [V(x, 1.22, z)]
        for i in range(1, 6):
            t = i / 6
            pts.append(pts[0].lerp(V(0, 1.04, 0), t) + Vector((p.r.uniform(-.06, .06), p.r.uniform(-.02, .12), p.r.uniform(-.06, .06))))
        if k % 2 == 0:
            p.tube(pts, .0045, PAINT + GLOW, (.75, 1, 1), 3)
        p.tube([V(x, .28, z), V(x * .8, .34, z * .8), V(x * .55, .3, z * .55), V(x * .45, .34, z * .45)], .022, FABRIC, (.06, .06, .07), 8)
    # console with levers, dials and a counter
    f = R * .8
    S.shell(p, [(cz + f - .14, y0 + .2), (cz + f + .12, y0 + .2), (cz + f + .12, y0 + .5), (cz + f - .08, y0 + .64), (cz + f - .14, y0 + .64)], cx - .3, cx + .3, PAINT, teal, r=.022, axis='x')
    up = Vector((0, .2, .14)).normalized()
    along = Vector((0, -.14, .2)).normalized()

    def deck(u, v, d=0.):
        return Vector((cx + u, y0 + .57, cz + f + .02)) + along * v + up * d

    for i in range(3):
        S.ring(p, deck(-.18 + i * .1, -.05, .012), up, .032, .007, M, brass, 18, 5)
        S.puck(p, deck(-.18 + i * .1, -.05, .004), up, .03, .008, PAINT, (.93, .9, .82), 16)
        p.tube([deck(-.18 + i * .1, -.05, .016), deck(-.18 + i * .1 + p.r.uniform(-.02, .02), -.072, .016)], .004, PAINT, (.7, .08, .05), 4)
    for i, col in enumerate(((.95, .1, .08), (.2, .95, .35), (1, .7, .1), (.3, .6, 1), (.95, .1, .08))):
        S.dome(p, deck(-.2 + i * .06, .055, .002), up, .017, .016, PAINT + GLOW, col, 10)
    for k, u in enumerate((.16, .24)):
        a = deck(u, .02)
        b = a + Vector((0, .2, -.05 + k * .12))
        S.bar(p, a, b, .011, METAL, steel, 8)
        S.dome(p, b, (b - a).normalized(), .03, .045, PAINT + SHINY + TURN, (.85, .08, .06), 12)
        S.ring(p, a, up, .022, .007, METAL, brass, 14, 4)
    S.rbox(p, cx - .2, cx + .2, y0 + .27, y0 + .4, cz + f + .115, cz + f + .135, FABRIC, (.03, .04, .04), r=.006)
    details.word(p, '00 00 1000', (cx, y0 + .335, cz + f + .14), (1, 0, 0), (0, 1, 0), .0078, (.4, 1, .6), surf=PAINT + GLOW)
    # side works: gears, pipes, a valve wheel and a gauge
    gear(p, (cx - R * .66, y0 + .42, cz + .34), .15, .05, brass, 16, 'z')
    gear(p, (cx - R * .66 + .22, y0 + .34, cz + .34), .09, .045, copper, 10, 'z')
    for s in (-1, 1):
        path = [V(s * .66, .22, -.18), V(s * .68, .74, -.2), V(s * .56, .98, -.22), V(s * .3, 1.0, -.16), V(s * .16, .96, -.05)]
        p.tube(path, .038, M, copper, 12)
        for q in (path[0], path[1], path[3]):
            S.ring(p, q, (0, 1, 0) if q != path[3] else (1, 0, 0), .045, .012, M, brass, 18, 5)
    S.ring(p, V(.7, .62, -.19), (1, 0, 0), .075, .012, PAINT, (.75, .1, .06), 24, 6)
    for i in range(4):
        a = i * math.pi / 2
        S.bar(p, V(.7, .62, -.19), V(.7, .62 + math.sin(a) * .075, -.19 + math.cos(a) * .075), .007, PAINT, (.75, .1, .06), 4)
    small(p)
    for i in range(5):  # cables across the floor
        a = i * 1.35 + 2.4
        path = [V(math.cos(a) * R * .9, .09, math.sin(a) * R * .9), V(math.cos(a) * R * 1.12, .02, math.sin(a) * R * 1.12), V(math.cos(a + .3) * R * 1.4, .02, math.sin(a + .3) * R * 1.4), V(math.cos(a + .1) * R * 1.75, .02, math.sin(a + .1) * R * 1.75)]
        curve = []
        for k in range(len(path) - 1):
            a0, a1, a2, a3 = path[max(k - 1, 0)], path[k], path[k + 1], path[min(k + 2, len(path) - 1)]
            for j in range(8):
                t = j / 8
                curve.append(.5 * (2 * a1 + (a2 - a0) * t + (2 * a0 - 5 * a1 + 4 * a2 - a3) * t * t + (3 * a1 - a0 - 3 * a2 + a3) * t ** 3))
        p.tube(curve + [path[-1]], .022, FABRIC, ((.06, .06, .07), (.55, .05, .03), (.06, .06, .07), (.1, .2, .45), (.06, .06, .07))[i], 8)
    for i in range(14):
        a, d = p.r.random() * math.tau, p.r.uniform(R * 1.05, R * 1.6)
        if i % 3 == 0:
            S.ring(p, V(math.cos(a) * d, .012, math.sin(a) * d), (0, 1, 0), .045, .012, METAL, brass, 10, 4)
        else:
            S.puck(p, V(math.cos(a) * d, .002, math.sin(a) * d), (0, 1, 0), .02, .012, METAL, steel, 6)
    small(p, False)


# ------------------------------------------------- more on what was there
@piece('Dining table laid for fifty', EXTRA)
def more_dining(p, B):
    x0, x1, _, h, z0, z1 = B[0]
    cx, cz = (x0 + x1) / 2, (z0 + z1) / 2
    gold, silver = (.86, .66, .28), (.75, .76, .8)
    y = h + .006
    for x, z in ((cx - 1.0, cz), (cx + 1.02, cz + .02)):  # bottles and a silver dish
        for k in range(2):
            p.lathe([(0, 0), (.036, 0), (.038, .16), (.015, .22), (.014, .29), (.018, .3), (0, .3)], 12, polished(), (.05, .18, .08) if k else (.2, .04, .05), at=(x + k * .09, y, z + k * .06))
            S.ring(p, (x + k * .09, y + .09, z + k * .06), (0, 1, 0), .039, .024, PAINT, (.92, .88, .76), 14, 3)
    x = x0 + .55
    p.lathe([(.08, 0), (.05, .02), (.14, .06), (.16, .1), (.155, .11)], 24, polished(), silver, at=(x, y, cz))
    p.lathe([(.155, 0), (.13, .05), (.07, .08), (.02, .09), (.025, .115), (0, .12)], 24, polished(), silver, at=(x, y + .11, cz))
    for s in (-1, 1):
        p.tube([(x + s * .15, y + .08, cz), (x + s * .21, y + .09, cz), (x + s * .16, y + .04, cz)], .01, polished(), silver, 6)
    for i in range(9):  # bread
        a = i * 2.4
        q = (x1 - .55 + math.cos(a) * .08 * (i % 3) * .7, y + .04 + (i // 4) * .045, cz + math.sin(a) * .08 * (i % 3) * .7)
        S.dome(p, q, (0, 1, 0), .055, .045, CONC, (.84, .56, .24), 12)
        S.dome(p, q, (0, -1, 0), .055, .03, CONC, (.7, .44, .18), 12)
    p.lathe([(.12, 0), (.17, .04), (.175, .05), (.155, .04)], 24, TIMBER, (.62, .42, .2), at=(x1 - .55, y, cz))
    for i in range(10):
        x, z = x0 + .4 + i * (x1 - x0 - .8) / 9, cz + (.2 if i % 2 else -.2)
        S.rbox(p, x - .035, x + .035, y, y + .045, z - .004, z + .004, PAINT, (.97, .94, .84), r=.002, seg=1, rot=rot('X', -14))
    small(p)
    for i in range(70):
        x, z = p.r.uniform(x0 - .5, x1 + .5), cz + p.r.choice((-1, 1)) * p.r.uniform((z1 - z0) / 2 + .06, 1.3)
        p.leaf((x, .012, z), (0, 1, 0), .024, ((.8, .1, .16), (.95, .9, .86), (.95, .72, .2))[i % 3], PAINT, 1.3)
    S.glass_litter(p, x0, x0 + .9, z1 + .12, z1 + .6, 30)
    for i in range(3):
        details.lying_bottle(p, p.r.uniform(x0, x1), 0, z1 + p.r.uniform(.15, .6), p.r.uniform(0, 360), (.1, .3, .12))
    small(p, False)


@piece('Kitchen island', EXTRA)
def more_island(p, B):
    x0, x1, _, h, z0, z1 = B[0]
    cx, cz = (x0 + x1) / 2, (z0 + z1) / 2
    copper, iron, brass = (.82, .42, .22), (.12, .12, .13), (.86, .66, .28)
    # a rack hung from the ceiling with the copper pans
    y = 2.3
    for z in (cz - .28, cz + .28):
        S.bar(p, (x0 + .2, y, z), (x1 - .2, y, z), .018, PAINT, iron, 8)
    for x in (x0 + .2, cx, x1 - .2):
        S.bar(p, (x, y, cz - .28), (x, y, cz + .28), .016, PAINT, iron, 8)
    for x in (x0 + .25, x1 - .25):
        for z in (cz - .28, cz + .28):
            for i in range(20):
                S.ring(p, (x, y + .03 + i * .046, z), (1, 0, 0) if i % 2 else (0, 0, 1), .026, .005, PAINT, iron, 8, 3)
    for i in range(7):
        x = x0 + .35 + i * (x1 - x0 - .7) / 6
        z = cz + (.28 if i % 2 else -.28)
        r = .085 + (i % 3) * .022
        S.ring(p, (x, y - .025, z), (0, 0, 1), .022, .005, PAINT, iron, 10, 4)
        p.tube([(x, y - .045, z), (x, y - .2, z)], .011, METAL, brass, 7)
        p.lathe([(0, 0), (r, 0), (r * 1.06, .05), (r * .98, .05), (r * .93, .012), (0, .012)], 22, polished(), copper, at=(x, y - .2 - r, z - .025), rot=rot('X', 90))
    for i in range(5):
        x = x0 + .5 + i * .22
        p.tube([(x, y - .02, cz), (x, y - .14, cz)], .0035, FABRIC, (.6, .5, .3), 3)
        for k in range(14):
            p.leaf((x + p.r.uniform(-.04, .04), y - .16 - p.r.random() * .12, cz + p.r.uniform(-.04, .04)), (0, -1, 0), .03, shade((.5, .6, .34), p.r.uniform(.8, 1.2)), LEAF, 3)
    # towel, rolling pin, eggs, flour and vegetables
    towel = []
    for i in range(8):
        u = cz - .26 + i * .07
        towel.append([Vector((x1 + .012 + math.sin(i * 1.6) * .012, .82 - k * .12, u + math.sin(i + k) * .006)) for k in range(4)])
    S.loft(p, towel, FABRIC, (.92, .88, .8), caps=False, closed=False)
    for k in (1, 2):
        p.tube([r[k] + Vector((.004, -.03, 0)) for r in towel], .007, FABRIC, (.2, .4, .65), 3)
    S.bar(p, (x1 + .03, .82, cz - .34), (x1 + .03, .82, cz + .32), .012, METAL, brass, 8)
    p.lathe([(.012, -.2), (.016, -.14), (.035, -.13), (.035, .13), (.016, .14), (.012, .2)], 14, TIMBER, (.8, .6, .38), at=(cx - .1, h + .036, z1 - .2), rot=rot('Y', 18) @ rot('Z', 90))
    for i in range(5):
        S.dome(p, (cx + .35 + (i % 3) * .055, h + .028, z1 - .2 - (i // 3) * .06), (0, 1, 0), .024, .034, PAINT, (.95, .88, .74), 10)
        S.dome(p, (cx + .35 + (i % 3) * .055, h + .028, z1 - .2 - (i // 3) * .06), (0, -1, 0), .024, .026, PAINT, (.95, .88, .74), 10)
    p.lathe([(0, 0), (.09, .004), (.07, .02), (.03, .035), (0, .04)], 16, PAINT, (.97, .96, .92), at=(cx - .42, h, z1 - .26))
    for i in range(12):
        x, z = x0 + .3 + p.r.random() * .5, z1 - .12 - p.r.random() * .3
        if i % 2:
            p.tube([(x, h + .025, z), (x + .13, h + .02, z + p.r.uniform(-.04, .04))], lambda t: .022 * (1 - t) + .003, PAINT, (.95, .48, .08), 8)
            for k in range(3):
                p.tube([(x, h + .025, z), (x - .05, h + .03 + k * .006, z + (k - 1) * .02)], .004, LEAF, (.35, .6, .22), 3)
        else:
            S.dome(p, (x, h + .03, z), (0, 1, 0), .035, .032, PAINT + SHINY, (.85, .1, .06), 10)
            S.dome(p, (x, h + .03, z), (0, -1, 0), .035, .028, PAINT + SHINY, (.85, .1, .06), 10)
    small(p)
    for i in range(30):
        x, z = p.r.uniform(x0 - .3, x1 + .3), z1 + p.r.uniform(.05, .6)
        p.add([(x, .008, z), (x + p.r.uniform(-.07, .07), .012, z + .05), (x + .05, .008, z + p.r.uniform(-.05, .05))], [(0, 1, 2)], PAINT, (.93, .92, .88), up=True)
    small(p, False)


@piece('Billiard table', EXTRA)
def more_billiard(p, B):
    x0, x1, y0, y1, z0, z1 = B[0]
    cx, cz = (x0 + x1) / 2, (z0 + z1) / 2
    brass, green = (.86, .66, .28), (.06, .32, .16)
    cols = ((.95, .75, .08), (.1, .2, .7), (.82, .08, .06), (.42, .1, .5), (.95, .42, .05), (.08, .42, .2), (.45, .08, .1), (.05, .05, .05))
    for i in range(9):  # balls still rolling about
        x, z = p.r.uniform(x0 + .25, x1 - .25), p.r.uniform(z0 + .25, z1 - .25)
        for s in (1, -1):
            S.dome(p, (x, y1 + .028, z), (0, s, 0), .028, .028, PAINT + SHINY + TURN, cols[i % 8], 14)
        S.dome(p, (x, y1 + .048, z), (0, 1, .4), .012, .01, PAINT, (.95, .93, .86), 8)
    # pockets hang as leather nets
    for x in (x0 + .09, cx, x1 - .09):
        for z in (z0 + .07, z1 - .07):
            s = -1 if z < cz else 1
            q = Vector((x, y1 - .07, z + s * .03))
            for i in range(8):
                a = i / 8 * math.tau
                p.tube([q + Vector((math.cos(a) * .055, .03, math.sin(a) * .055)), q + Vector((math.cos(a) * .045, -.08, math.sin(a) * .045)), q + Vector((0, -.14, 0))], .006, FABRIC, (.22, .1, .05), 4)
            for k in (0, 1):
                S.ring(p, q + Vector((0, -.02 - k * .06, 0)), (0, 1, 0), .052 - k * .006, .005, FABRIC, (.22, .1, .05), 14, 3)
    # the lamp over it
    y = y0 + 1.95
    S.bar(p, (cx - .62, y, cz), (cx + .62, y, cz), .02, METAL, brass, 10)
    for x in (cx - .5, cx + .5):
        S.bar(p, (x, y, cz), (x, y0 + 3.3, cz), .008, METAL, brass, 6)
    for x in (cx - .55, cx, cx + .55):
        p.tube([(x, y, cz), (x, y - .07, cz)], .012, METAL, brass, 8)
        p.lathe([(.03, 0), (.06, -.03), (.15, -.13), (.165, -.15), (.152, -.15), (.055, -.045), (0, -.035)], 22, PAINT + SHINY + TURN, green, at=(x, y - .06, cz))
        S.ring(p, (x, y - .21, cz), (0, 1, 0), .16, .008, METAL, brass, 26, 5)
        S.dome(p, (x, y - .17, cz), (0, -1, 0), .05, .05, PAINT + GLOW, (1, .86, .55), 12)


@piece('Bookcases', EXTRA)
def more_books(p, B):
    x0, x1, _, h, z0, z1 = B[0]
    wood, deep, brass = (.46, .28, .16), (.3, .17, .09), (.86, .66, .28)
    for k, (y0_, y1_, out) in enumerate(((h - .02, h + .04, .05), (h + .04, h + .09, .09), (h + .09, h + .12, .11))):
        S.rbox(p, x0 - out, x1, y0_, y1_, z0 - out * .5, z1 + out * .5, TIMBER, shade(wood, 1.05 - k * .08), r=.012)
    for i in range(int((z1 - z0) / .11)):
        S.rbox(p, x0 - .045, x0, h - .065, h - .02, z0 + i * .11 + .02, z0 + i * .11 + .075, TIMBER, wood, r=.008, seg=1)
    S.rbox(p, x0 - .04, x1, 0, .07, z0 - .02, z1 + .02, TIMBER, deep, r=.015)
    # brass rail and library ladder
    S.bar(p, (x0 - .06, 1.9, z0), (x0 - .06, 1.9, z1), .012, METAL, brass, 8)
    za = z0 + (z1 - z0) * .66
    for dz in (0, .4):
        a, b = Vector((x0 - .36, .02, za + dz)), Vector((x0 - .06, 1.93, za + dz))
        S.bar(p, a, b, .026, TIMBER, wood, 8)
        S.ring(p, b, (0, 0, 1), .032, .008, METAL, brass, 12, 4)
        S.puck(p, a + Vector((0, .012, -.02)), (0, 0, 1), .028, .04, METAL, brass, 12)
    for i in range(1, 8):
        q = Vector((x0 - .36, .02, za)).lerp(Vector((x0 - .06, 1.93, za)), i / 8.3)
        S.rbox(p, q.x - .05, q.x + .03, q.y - .014, q.y + .014, za, za + .4, TIMBER, shade(wood, 1.15), r=.007, seg=1)
    small(p)
    for i in range(10):  # pages, and books face down where they fell
        x, z = x0 - p.r.uniform(.15, .9), p.r.uniform(z0, z1)
        turn = rot('Y', p.r.uniform(0, 360))
        col = BOOKS[p.r.randrange(len(BOOKS))]
        if i < 4:
            for s in (-1, 1):
                c = Vector((x, .03, z))
                S.rbox(p, -.065, .065, -.008, .008, -.09, .09, FABRIC, col, r=.004, seg=1, rot=turn @ rot('Z', -s * 17), warp=lambda co, c=c, s=s, turn=turn: co + c + turn @ Vector((s * .062, 0, 0)))
        else:
            u, v = turn @ Vector((.07, 0, 0)), turn @ Vector((0, 0, .1))
            c = Vector((x, .005 + i * .001, z))
            p.add([c - u - v, c + u - v, c + u + v, c - u + v], [(0, 1, 2, 3)], PAINT, (.93, .89, .78), up=True)
    small(p, False)


@piece('Wine racks', EXTRA)
def more_racks(p, B):
    for n, (x0, x1, y0, y1, z0, z1) in enumerate(B):
        cx = (x0 + x1) / 2
        face = x1 if cx < 0 else x0
        out = 1 if cx < 0 else -1
        for i, z in enumerate((z0 + .7, z0 + 2.9, z1 - .9)):
            S.rbox(p, face + out * .005 - .004, face + out * .005 + .004, y1 - .2, y1 - .08, z - .2, z + .2, FABRIC, (.1, .11, .1), r=.003)
            details.word(p, ('RED 1000', 'BRUT 18', 'PORT 71')[(i + n) % 3], (face + out * .011, y1 - .14, z), (0, 0, -out), (0, 1, 0), .0095, (.92, .9, .82))
        small(p)
        for z, sz in ((z0 + .03, 1), (z1 - .03, -1)):
            details.cobweb(p, (face, y1 - .03, z), (0, -.42, 0), (0, -.02, sz * .45), 6)
        # one that rolled off and broke
        bx, bz = face + out * .35, z0 + 1.8 + n * 1.4
        details.puddle(p, bx, bz, .3, .42, (.18, .008, .035), y0 + .006)
        S.glass_litter(p, bx - .25, bx + .25, bz - .3, bz + .3, 26, y0 + .014)
        p.tube([(bx - .05, y0 + .04, bz - .12), (bx + .0, y0 + .04, bz + .0)], .04, PAINT + SHINY + TURN, (.04, .2, .08), 12)
        for i in range(30):
            S.dome(p, (face + out * p.r.uniform(.05, .6), y0, p.r.uniform(z0, z1)), (0, 1, 0), p.r.uniform(.008, .022), .008, CONC, shade((.7, .62, .52), p.r.uniform(.7, 1.1)), 6)
        small(p, False)


@piece('Wardrobe and desk', EXTRA)
def more_wardrobe(p, B):
    wood, deep, brass = (.86, .58, .38), (.6, .38, .22), (.86, .66, .28)
    x0, x1, y0, y1, z0, z1 = B[0]
    mid = (x0 + x1) / 2
    for k, (a, b, out) in enumerate(((y1, y1 + .05, .04), (y1 + .05, y1 + .1, .08), (y1 + .1, y1 + .13, .1))):
        S.rbox(p, x0 - out, x1 + out, a, b, z0, z1 + out * .6, TIMBER, shade(wood, 1.1 - k * .08), r=.012)
    top = [(mid - .5, y1 + .13)] + [(mid + math.cos(t) * .5, y1 + .13 + math.sin(t) * .24) for t in (math.pi - i / 14 * math.pi for i in range(1, 14))] + [(mid + .5, y1 + .13)]
    S.shell(p, top, z1 - .08, z1 - .02, TIMBER, wood, r=.015)
    p.tube([(u, v, z1 - .015) for u, v in top], .022, TIMBER, deep, 8)
    for i in range(15):
        a = math.pi * i / 14
        p.tube([(mid, y1 + .14, z1 - .02), (mid + math.cos(a) * .36, y1 + .14 + math.sin(a) * .17, z1 - .005)], lambda t: .006 + .012 * t, TIMBER, deep if i % 2 else wood, 5)
    for u in (mid - .55, mid + .55):
        p.lathe([(.035, 0), (.05, .04), (.018, .07), (.04, .1), (0, .16)], 14, TIMBER, deep, at=(u, y1 + .13, z1 - .06))
    for u in (x0 + .07, x1 - .07):  # fluted pilasters
        S.rbox(p, u - .045, u + .045, y0 + .2, y1 - .12, z1 - .06, z1 - .015, TIMBER + TURN, wood, r=.012)
        for d in (-.022, 0, .022):
            S.bar(p, (u + d, y0 + .28, z1 - .012), (u + d, y1 - .2, z1 - .012), .0055, TIMBER, deep, 4)
        S.rbox(p, u - .06, u + .06, y1 - .2, y1 - .12, z1 - .07, z1 - .005, TIMBER, deep, r=.014)
    x0, x1, y0, y1, z0, z1 = B[1]
    cx, cz = (x0 + x1) / 2, (z0 + z1) / 2
    S.rbox(p, x0 + .12, x1 - .12, y1 + .001, y1 + .006, z0 + .16, z1 - .1, FABRIC, (.07, .24, .16), r=.002, seg=1)
    # typewriter
    tx, tz = cx + .05, cz + .02
    body = (.06, .09, .1)
    S.shell(p, [(tz - .14, y1 + .01), (tz + .17, y1 + .01), (tz + .17, y1 + .05), (tz - .02, y1 + .12), (tz - .14, y1 + .12)], tx - .2, tx + .2, PAINT + SHINY, body, r=.022, axis='x')
    for row in range(3):
        for i in range(10):
            q = (tx - .15 + i * .033 + row * .008, y1 + .062 + (2 - row) * .019, tz + .14 - (2 - row) * .045)
            S.puck(p, q, (0, 1, .3), .012, .012, METAL, (.82, .84, .88), 10)
            S.puck(p, (q[0], q[1] + .012, q[2] + .004), (0, 1, .3), .009, .002, PAINT, (.05, .05, .05), 10)
    p.lathe([(.035, -.23), (.035, .23)], 14, FABRIC, (.04, .04, .04), at=(tx, y1 + .14, tz - .09), rot=rot('Z', 90))
    for s in (-1, 1):
        S.puck(p, (tx + s * .23, y1 + .14, tz - .09), (s, 0, 0), .028, .04, METAL, (.8, .82, .86), 14)
    p.add([(tx - .13, y1 + .15, tz - .11), (tx + .13, y1 + .15, tz - .11), (tx + .13, y1 + .42, tz - .17), (tx - .13, y1 + .42, tz - .17)], [(0, 1, 2, 3)], PAINT, (.97, .95, .88))
    for k in range(6):
        y = y1 + .37 - k * .03
        p.tube([(tx - .1, y, tz - .158 + k * .0065), (tx + p.r.uniform(-.02, .1), y, tz - .158 + k * .0065)], .0035, PAINT, (.12, .12, .14), 3)
    # inkwell and quill, a photograph, crumpled paper
    ix = x1 - .28
    p.lathe([(0, 0), (.045, 0), (.05, .04), (.022, .06), (.025, .075), (0, .072)], 14, PAINT + SHINY + TURN, (.04, .06, .2), at=(ix, y1 + .006, z1 - .28))
    p.tube([(ix, y1 + .07, z1 - .28), (ix + .08, y1 + .28, z1 - .34)], .0035, PAINT, (.9, .88, .8), 4)
    for i in range(1, 12):
        q = Vector((ix, y1 + .07, z1 - .28)).lerp(Vector((ix + .08, y1 + .28, z1 - .34)), .3 + i / 17)
        for s in (-1, 1):
            p.add([q, q + Vector((s * .03, .035, -.008)), q + Vector((.008, .022, -.003))], [(0, 1, 2)], PAINT, (.94, .92, .86))
    turn = rot('Y', 24)
    fx, fz = x0 + .55, z0 + .2
    S.rbox(p, -.09, .09, 0, .22, -.012, .012, METAL, brass, r=.006, rot=turn @ rot('X', -12), warp=lambda co: co + Vector((fx, y1 + .11, fz)))
    S.rbox(p, -.065, .065, -.082, .082, .012, .016, PAINT, (.55, .42, .28), r=.001, seg=1, rot=turn @ rot('X', -12), warp=lambda co: co + Vector((fx, y1 + .11, fz)))
    for i in range(8):
        x, z = p.r.uniform(x0 - .25, x1 + .25), z1 + p.r.uniform(.05, .5)
        p.rock((x, y0, z), (.075, .065, .07), (.95, .93, .85), 90 + i, 2, PAINT)
