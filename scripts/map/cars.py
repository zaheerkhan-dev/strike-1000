"""The four cars. Nose towards +x, standing on y=0, 4.5 m long and 1.85 wide.

`car` is the falling sports car (the game tints it), `saloon` is burnt out,
`taxi` has had its roof flattened and `vintage` has broken down.
"""
import math

from mathutils import Vector, noise

import details
import shapes as S

HW = .9
AXLE = 1.38


def add(g):
    globals().update({k: v for k, v in g.items() if k[:1] != '_' and k not in globals()})


def narrow(co):
    """A car is narrower at both ends and tucked under at the sills."""
    k = 1 - .13 * max(0, (abs(co.x) - 1.45) / .8) ** 2
    if co.y < .52:
        k *= 1 - .09 * (.52 - co.y) / .3
    return Vector((co.x, co.y, co.z * k))


def side_z(x, s=1, y=.7):
    return s * narrow(Vector((x, y, HW))).z


def lower(p, surf, col, tint=False, paint=None, warp=None):
    outline = S.fillet([(-2.2, .32, .12), (-2.25, .66, .2), (-2.16, .93, .14), (-1.7, .985), (-1.25, .965), (-.6, .945), (0, .935), (.6, .93), (1.05, .93),
                        (1.55, .905), (2.02, .83, .34), (2.24, .64, .2), (2.23, .4, .09), (2.06, .27, .1)]
                       + S.arch(AXLE, .3, .44) + [(.6, .235), (-.6, .235)] + S.arch(-AXLE, .3, .44) + [(-2.04, .28)], 5)
    S.shell(p, outline, -HW, HW, surf, col, r=.15, seg=4, warp=lambda co: warp(narrow(co)) if warp else narrow(co), tint=tint, paint=paint)


def under(p):
    for x in (-AXLE, AXLE):
        S.well(p, x, .3, -.62, .62, .44)
        S.bar(p, (x, .34, -.72), (x, .34, .72), .04, PAINT, S.IRON)
    S.rbox(p, -1.85, 1.85, .2, .3, -.55, .55, PAINT, S.IRON, r=.03)
    S.bar(p, (-2.1, .25, .42), (-.4, .24, .42), .04, PAINT + SHINY + TURN, S.STEEL)
    S.puck(p, (-2.1, .25, .42), (-1, 0, 0), .052, .14, PAINT + SHINY + TURN, S.STEEL)


def wheels(p, R=.34, w=.23, style='alloy', col=S.CHROME, flat=0., z=.75):
    for x in (-AXLE, AXLE):
        for s in (1, -1):
            S.wheel(p, (x, R, s * z), R, w, 'z', style, col, flat=flat, sides=(s,))


def arches(p, surf, col, tint=False):
    for x in (-AXLE, AXLE):
        for s in (1, -1):
            S.flare(p, x, .3, s * (HW - .045), .452, .028, col, surf=surf, tint=tint)


def lights(p, broken=False):
    for s in (1, -1):
        if not broken or s > 0:
            S.lamp(p, (2.19, .66, s * .5), (1, .06, 0), .095)
            S.lamp(p, (2.17, .64, s * .3), (1, .06, 0), .055, bezel=True)
        else:
            S.puck(p, (2.17, .66, s * .5), (1, 0, 0), .1, .02, FABRIC, S.BLACK)
        S.rbox(p, -2.265, -2.2, .7, .84, s * .6 - .16, s * .6 + .16, PAINT, S.TAIL if not broken else (.12, .05, .04), r=.025)
        S.rbox(p, -2.27, -2.205, .735, .8, s * .5 - .05, s * .5 + .05, PAINT, S.AMBER if not broken else (.14, .09, .04), r=.012)


def nose(p, chrome=S.CHROME):
    S.rbox(p, 2.14, 2.235, .42, .56, -.26, .26, FABRIC, S.BLACK, r=.035)
    for i in range(4):
        S.bar(p, (2.238, .445 + i * .032, -.24), (2.238, .445 + i * .032, .24), .006, METAL, chrome, 4)
    S.plate(p, (-2.262, .56, 0), (-1, 0, 0), .46, .12, 'SL-1000')


def bumper(p, x, s, col, surf, tint=False, sag=0.):
    pts = [(x - s * .1, .4, -.83), (x + s * .01, .4, -.6), (x + s * .045, .4 - sag * .5, 0), (x + s * .01, .4 - sag, .6), (x - s * .1, .4 - sag, .83)]
    p.tube(pts, .065, surf, col, 9, tint=tint)


GLASS_AT = lambda hw, base, lean: (lambda y: hw * (1 - max(0, y - base) * lean))


def cabin(p, surf, col, profile, hw=.8, base=.9, lean=.3, r=.11, tint=False, warp=None):
    """The greenhouse: returns how wide it is at a height, for hanging windows on."""
    zat = GLASS_AT(hw, base, lean)

    def shape(co):
        co = Vector((co.x, co.y, co.z * zat(co.y) / hw))
        return warp(co) if warp else co

    S.shell(p, S.fillet(profile, 5), -hw, hw, surf, col, r=r, seg=3, warp=shape, tint=tint)
    return zat


def slope_glass(p, zat, a, b, inset=.09, fn=S.pane, **k):
    """A window on the sloping front or back of a cabin, between outline points."""
    a, b = Vector((*a, 0)), Vector((*b, 0))
    d = (b - a).normalized()
    out = Vector((d.y, -d.x, 0))
    if out.y < 0:
        out = -out
    loop = [(a.x, a.y, -(zat(a.y) - inset)), (a.x, a.y, zat(a.y) - inset), (b.x, b.y, zat(b.y) - inset), (b.x, b.y, -(zat(b.y) - inset))]
    fn(p, loop, out, **k)
    return out


def side_glass(p, zat, pts, s, fn=S.pane, **k):
    fn(p, [(x, y, s * zat(y)) for x, y in pts], (0, .25, s), **k)


def doors(p, col=S.BLACK):
    for s in (1, -1):
        z = s * (HW + .001)
        for x0, x1 in ((-.86, -.01), (.01, .9)):
            S.seam(p, [(x0, .34, z), (x0, .86, z), (x0 + .05, .915, z), (x1 - .03, .91, z), (x1, .86, z), (x1, .34, z), (x0, .34, z)], col=col)
        S.handle(p, (-.7, .78, z), (0, 0, s))
        S.handle(p, (.16, .78, z), (0, 0, s))


def sports():
    p = Prop(19)
    lower(p, PAINT, WHITE, tint=True)
    zat = cabin(p, PAINT, WHITE, [(-1.55, .9), (-1.05, 1.16), (-.55, 1.33, .25), (.2, 1.36, .3), (.5, 1.31, .12), (1.14, .9)], hw=.78, tint=True)
    for s in (1, -1):
        side_glass(p, zat, [(.02, .985), (.9, .985), (.47, 1.255), (.02, 1.27)], s)
        side_glass(p, zat, [(-1.2, .985), (-.08, .985), (-.08, 1.27), (-.55, 1.255)], s)
        S.mirror(p, (.93, .94, s * .86), s, (.75, .1, .05), .1, (.12, .1, .07))
        S.seam(p, [(-2.1, .7, side_z(-2.1, s)), (-1.4, .76, side_z(-1.4, s) + s * .003), (0, .75, s * (HW + .003)), (1.5, .73, side_z(1.5, s) + s * .003), (2.14, .66, side_z(2.14, s))], .008, col=S.CHROME)
    slope_glass(p, zat, (1.09, .945), (.53, 1.3))
    slope_glass(p, zat, (-1.42, .975), (-.62, 1.315), .12)
    for s in (-.3, .25):
        p.tube([(1.08, .962, s), (.82, 1.14, s + .3)], .008, FABRIC, S.BLACK, 4)
    doors(p)
    arches(p, PAINT, WHITE, tint=True)
    under(p)
    wheels(p, style='sport')
    lights(p)
    nose(p)
    bumper(p, 2.19, 1, S.CHROME, METAL)
    bumper(p, -2.21, -1, S.CHROME, METAL)
    S.rbox(p, -2.2, -1.9, 1.02, 1.06, -.72, .72, PAINT, WHITE, r=.018, tint=True)
    for s in (-.5, .5):
        S.rbox(p, -2.08, -2.02, .95, 1.03, s - .03, s + .03, FABRIC, S.BLACK, r=.01)
    S.bar(p, (-1.55, .96, -.6), (-1.75, 1.55, -.62), .006, METAL, S.CHROME, 4)
    S.glass_litter(p, 2.2, 2.7, -.8, .8, 30)
    return p


def saloon():
    p = Prop(61)
    burnt, ash = (.42, .23, .13), (.16, .13, .11)

    def char(c, n):
        # broad soft patches: neighbouring squares must stay close in colour or it reads as a chequer
        k = max(0, min(1, .5 + noise.noise(c * .9) * 1.3))
        k = k * k * (3 - 2 * k)
        hot = max(0, noise.noise(c * .7 + Vector((5.3, 0, 0)))) * .9
        return (CONC, tuple((a + (b - a) * k) * (1 - hot) + h * hot for a, b, h in zip(ash, burnt, (.56, .31, .15))))

    lower(p, CONC, burnt, paint=char, warp=S.dent(3, .016))
    zat = cabin(p, CONC, ash, [(-1.42, .9), (-.95, 1.38, .18), (.3, 1.44, .28), (.55, 1.36, .1), (1.12, .9)], hw=.8, lean=.28, warp=S.dent(5, .02))
    for s in (1, -1):
        side_glass(p, zat, [(-.02, .985), (.86, .985), (.46, 1.31), (-.02, 1.33)], s, S.shards)
        side_glass(p, zat, [(-1.08, .985), (-.1, .985), (-.1, 1.33), (-.82, 1.32)], s, S.shards)
    slope_glass(p, zat, (1.05, .95), (.56, 1.34), fn=S.shards, n=12)
    slope_glass(p, zat, (-1.31, 1.01), (-1.01, 1.32), .12, fn=S.shards)
    doors(p, (.05, .03, .02))
    # one door has swung open
    S.shell(p, S.fillet([(0, .34, .05), (.86, .34, .1), (.86, .9, .05), (0, .92)], 3), 0, .07, CONC, burnt, r=.025,
            warp=lambda co: Vector((-.05 + co.x * .97 - co.z * .25, co.y, HW + co.x * .25 + co.z * .97)))
    S.seam(p, [(.05, .34, HW + .004), (.05, .92, HW + .004), (.9, .9, HW + .004), (.9, .34, HW + .004)], .012)
    arches(p, CONC, ash)
    under(p)
    wheels(p, style='steel', col=(.3, .17, .09), flat=.24)
    lights(p, broken=True)
    nose(p, (.3, .2, .12))
    bumper(p, 2.17, 1, (.34, .18, .08), CONC, sag=.17)
    bumper(p, -2.2, -1, (.3, .16, .08), CONC)
    # the bonnet has sprung
    S.rbox(p, 1.12, 2.12, .93, .975, -.72, .72, CONC, ash, r=.02, rot=rot('Z', 6), warp=S.dent(7, .025))
    for i in range(3):
        p.tube([(1.3 + i * .25, .9, -.3 + i * .25), (1.45 + i * .2, 1.05, -.1 + i * .2), (1.5 + i * .25, .94, .2 + i * .1)], .012, FABRIC, S.BLACK, 4)
    S.glass_litter(p, -1.4, 1.4, .92, 1.35, 46)
    S.glass_litter(p, -1.4, 1.4, -1.35, -.92, 30)
    for _ in range(14):
        p.rock((p.r.uniform(-2.4, 2.4), -.02, p.r.choice((-1, 1)) * p.r.uniform(.95, 1.4)), (.14, .05, .12), (.12, .09, .08), p.r.random() * 30, 1, CONC)
    details.puddle(p, .9, .2, 1., .9, (.015, .013, .012), .006)
    return p


def taxi():
    p = Prop(62)
    yellow = (.93, .66, .08)
    lower(p, PAINT, yellow, warp=S.dent(9, .014))
    zat = cabin(p, PAINT, yellow, [(-1.42, .9), (-1.0, 1.02, .08), (-.45, .995, .08), (.05, 1.045, .1), (.5, .98, .08), (1.12, .9)], hw=.8, lean=.6, r=.035, warp=S.dent(11, .035, 3.4))
    for s in (1, -1):
        S.shards(p, [(-1.05, .93, s * .86), (-.15, .93, s * .86), (-.2, .975, s * .84), (-.9, .985, s * .83)], (0, 0, s), 4)
        S.shards(p, [(.05, .93, s * .86), (.88, .93, s * .86), (.55, .96, s * .84), (.05, .99, s * .83)], (0, 0, s), 4)
        # checker band
        for i in range(22):
            x = -1.0 + i * .095
            if i % 2 == 0:
                for y0 in (.66, .72):
                    xx = x + (.095 if y0 > .7 else 0)
                    z = s * (HW + .004)
                    p.add([(xx, y0, z), (xx + .095, y0, z), (xx + .095, y0 + .06, z), (xx, y0 + .06, z)], [(0, 1, 2, 3)], PAINT, S.BLACK)
        S.mirror(p, (.95, .94, s * .86), s, yellow, .09 if s > 0 else .06, (.11, .11, .07))
    doors(p)
    arches(p, PAINT, yellow)
    under(p)
    wheels(p, style='steel')
    lights(p)
    nose(p)
    bumper(p, 2.19, 1, S.CHROME, METAL)
    bumper(p, -2.21, -1, S.CHROME, METAL, sag=.07)
    # the roof sign, knocked onto the bonnet
    lean = rot('Y', 24) @ rot('Z', -14)
    S.rbox(p, 1.25, 1.75, .93, 1.1, -.2, .12, PAINT + GLOW, (.95, .85, .5), r=.04, rot=lean)
    c = Vector((1.5, 1.015, -.04))
    details.word(p, 'TAXI', c + lean @ Vector((0, 0, .165)), lean @ Vector((1, 0, 0)), lean @ Vector((0, 1, 0)), .024, S.BLACK)
    S.glass_litter(p, -1.5, 1.2, .92, 1.4, 40)
    S.glass_litter(p, -1.5, 1.2, -1.4, -.92, 40)
    return p


def vintage():
    p = Prop(63)
    body, fend = (.12, .34, .29), (.05, .14, .12)
    hull = S.fillet([(-1.92, .44, .08), (-2.06, .82, .3), (-1.72, 1.07, .25), (-1.2, 1.11), (.62, 1.08), (.75, 1.0, .05), (1.95, .93, .1), (2.05, .86), (2.07, .46, .08), (1.9, .42)], 6)
    S.shell(p, hull, -.6, .6, PAINT, body, r=.2, seg=4, warp=lambda co: Vector((co.x, co.y, co.z * (1 - .2 * max(0, (co.x - .7) / 1.4)))))
    zat = cabin(p, PAINT, body, [(-1.32, 1.02), (-1.27, 1.45, .3), (.32, 1.45, .2), (.62, 1.04)], hw=.66, base=1.04, lean=.16, r=.09)
    S.rbox(p, -1.22, .3, 1.405, 1.455, -.5, .5, FABRIC, (.1, .09, .08), r=.02)
    for s in (1, -1):
        side_glass(p, zat, [(-.34, 1.1), (.4, 1.1), (.22, 1.34), (-.34, 1.34)], s)
        side_glass(p, zat, [(-1.14, 1.1), (-.46, 1.1), (-.46, 1.34), (-1.1, 1.34)], s)
        S.seam(p, [(-.4, .5, s * .605), (-.4, 1.02, s * .605), (.5, 1.02, s * .605), (.5, .5, s * .605)])
        S.handle(p, (-.25, .92, s * .605), (0, 0, s))
        # sweeping mudguards and the board between them
        for cx in (-AXLE, AXLE):
            a0, a1 = (-12, 180) if cx < 0 else (0, 196)
            arc = [(cx + math.cos(math.radians(a)) * R, .4 + math.sin(math.radians(a)) * R) for R, seq in ((.56, range(a0, a1 + 1, 14)), (.475, range(a1, a0 - 1, -14))) for a in seq]
            S.shell(p, arc, s * .58, s * .94, PAINT, fend, r=.075, seg=3)
        S.rbox(p, -.9, .9, .34, .4, s * .62 - .18 if s < 0 else s * .62, s * .62 + .18 if s > 0 else s * .62, PAINT, fend, r=.025)
        for i in range(6):
            S.bar(p, (-.8 + i * .3, .405, s * .66), (-.8 + i * .3, .405, s * .9), .009, FABRIC, S.BLACK, 4)
        # headlamps on stalks
        S.bar(p, (1.85, .82, s * .5), (1.98, .98, s * .6), .025, METAL, S.CHROME)
        S.puck(p, (1.9, 1.02, s * .62), (1, 0, 0), .13, .16, METAL, S.CHROME, 16, .8)
        S.lamp(p, (2.06, 1.02, s * .62), (1, 0, 0), .11)
        for i in range(7):
            x = 1.0 + i * .12
            S.seam(p, [(x, .6, s * (.575 - .08 * (x - 1))), (x + .03, .82, s * (.575 - .08 * (x - 1)))], .006)
        S.wheel(p, (-AXLE, .4, s * .78), .4, .15, 'z', 'spoke', S.CHROME, sides=(s,))
        S.wheel(p, (AXLE, .4, s * .78), .4, .15, 'z', 'spoke', S.CHROME, flat=.2 if s > 0 else 0, sides=(s,))
    slope_glass(p, zat, (.6, 1.09), (.36, 1.36), .08)
    slope_glass(p, zat, (-1.31, 1.12), (-1.29, 1.32), .14)
    # upright grille, radiator cap and bumper bars
    S.shell(p, S.fillet([(-.34, .48, .06), (.34, .48, .06), (.34, .9, .2), (0, 1.0, .25), (-.34, .9, .2)], 5), 2.04, 2.13, METAL, S.CHROME, r=.02, axis='x')
    for i in range(11):
        z = -.27 + i * .054
        S.bar(p, (2.133, .52, z), (2.133, .9 - abs(z) * .18, z), .009, FABRIC, S.BLACK, 4)
    p.lathe([(.03, 0), (.045, .02), (.02, .05), (0, .09)], 10, METAL, S.CHROME, at=(2.04, .99, 0))
    for x, s in ((2.19, 1), (-2.14, -1)):
        S.bar(p, (x, .42, -.8), (x, .42, .8), .034, METAL, S.CHROME, 9)
        for z in (-.45, .45):
            S.bar(p, (x, .42, z), (x - s * .2, .44, z), .022, PAINT, S.IRON)
    S.wheel(p, (-2.17, .8, 0), .34, .13, 'x', 'spoke', S.CHROME, sides=(-1,))
    S.rbox(p, -1.95, 1.9, .28, .42, -.45, .45, PAINT, S.IRON, r=.03)
    # bonnet side lifted to look at the engine
    S.rbox(p, .85, 1.85, 1.08, 1.11, -.62, -.04, PAINT, body, r=.012, rot=rot('X', -38), warp=lambda co: co + Vector((0, .1, -.14)))
    S.rbox(p, 1.0, 1.65, .8, .96, -.4, -.08, PAINT + SHINY + TURN, S.STEEL, r=.05)
    for i in range(4):
        S.puck(p, (1.08 + i * .15, .96, -.24), (0, 1, 0), .04, .07, METAL, (.5, .3, .15), 8)
    details.puddle(p, 1.4, .2, .6, .5, (.015, .013, .012), .006)
    details.can(p, 1.9, -1.1, .6, (.6, .12, .08))
    S.rbox(p, 1.2, 1.55, 0, .1, -1.3, -1.05, PAINT, (.55, .1, .07), r=.02)
    for _ in range(3):
        x = p.r.uniform(1.7, 2.3)
        p.tube([(x, .012, -1.15), (x + .24, .014, -1.05)], .012, METAL, S.STEEL, 5)
    return p


KIT = dict(car=sports, saloon=saloon, taxi=taxi, vintage=vintage)
