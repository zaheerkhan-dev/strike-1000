"""Grip library: which surfaces each hand holds. python scripts/handrig/grips.py [object ...] [--right|--support|--mag] [--write]"""
import json
import os
import sys
import time
from concurrent.futures import ProcessPoolExecutor
os.environ.setdefault("OPENBLAS_NUM_THREADS", "1")      # one solve per process, one thread per solve
import numpy as np                                      # noqa: E402
from grasp import STARTS, Field, solve
from export import quat
from joints import DIGITS, mirror, nrm
from skin import pose_matrices, rot, skin
from load import FIT, MIRROR, MODELS, ROOT, hands, tris
from glb import Glb

PISTOL = dict(
    f=(-0.03, 0.43, -0.9), n=(-1.0, -0.03, 0.02), loose=1.0, knit=1.3,
    rest=dict(Thumb=(-6, -26, -22, 32, 14), Index=(14, 0, -2, 32, 20), Middle=(34, 0, 0, 62, 38), Ring=(42, 0, 2, 68, 40), Pinky=(46, 0, -4, 68, 38)),
    contact={('palm', 'heel'): 1.0, ('palm', 'ulnar'): 1.1, ('palm', 'radial'): 1.0, ('Middle', 0): .9, ('Middle', 1): 1.1, ('Middle', 2): 1.3,
             ('Ring', 0): .9, ('Ring', 1): 1.1, ('Ring', 2): 1.3, ('Pinky', 0): .9, ('Pinky', 1): 1.1, ('Pinky', 2): 1.3, ('Thumb', 1): .9, ('Thumb', 2): 1.2})
WRAP = {('palm', 'heel'): .8, ('palm', 'ulnar'): 1.0, ('palm', 'radial'): 1.1, ('Thumb', 1): .8, ('Thumb', 2): 1.3,
        **{(d, k): w for d in DIGITS[1:] for k, w in ((0, .9), (1, 1.1), (2, 1.3))}}
OPEN = dict(Thumb=(0, 0, -6, 14, 16), Index=(34, 0, 3, 42, 24), Middle=(38, 0, 0, 46, 26), Ring=(42, 0, 0, 48, 28), Pinky=(44, 0, -5, 46, 28))
RAIL_REST = dict(Thumb=(-6, -18, -14, 14, 10), Index=(32, 0, 2, 48, 26), Middle=(36, 0, 0, 52, 28), Ring=(40, 0, 0, 52, 28), Pinky=(44, 0, -4, 50, 26))
MAG_REST = dict(Thumb=(6, -20, -14, 22, 16), Index=(48, 0, 2, 68, 36), Middle=(52, 0, 0, 72, 38), Ring=(54, 0, -1, 72, 38), Pinky=(56, 0, -4, 68, 36))


def pistol(trigger, web, thumb):
    """Firing grip from three landmarks: trigger face, backstrap under the tang, thumb rest on the left."""
    web = np.array(web)
    return dict(PISTOL, side=np.array([-1., 0, .15]), palm=web + (.016, -.034, .016),
                target={'Index': (np.array(trigger), 1.), 'web': (web, 1.0), 'Thumb': (np.array(thumb), .45)})


def rail(z, y, yaw=30, w=.026, n=(-.46, .89, 0), contact=None):
    """Support hand cradling the left-bottom bevel of a fore-end (mirrored): high thumb along flank, fingers up right side."""
    a = np.radians(yaw)
    return dict(palm=(w * .55, y + .004, z), f=(-np.sin(a), .32, -np.cos(a)), n=n, rise=.24,
                rest=RAIL_REST, contact=contact or WRAP, lone=(), loose=.85, knit=1.2)


def mag(z, y, w):
    """Tight beer-can grip on a magazine (mirrored): forearm rises from below-left, 4 fingers wrap across front face."""
    # Palm seats on front-left flank facing inward-rearward into the magazine core (f . n == 0)
    return dict(palm=(w + .004, y, z - .006), f=(-.52, .32, -.79), n=(-.82, .10, .56), rise=.24,
                rest=MAG_REST, contact=WRAP, lone=(), loose=.85, knit=1.6)


def cup(z, y):
    """Palm heel under a floorplate, mirrored hand."""
    return dict(palm=(.010, y, z), f=(-.55, .20, -.81), n=(-.10, 1, .10), rise=.14,
                rest=dict(OPEN, Thumb=(4, 0, -4, 16, 14)), lone=(), loose=.85,
                contact={('palm', 'heel'): .8, ('palm', 'ulnar'): 1., ('palm', 'radial'): 1., ('Thumb', 2): .8, ('Index', 2): .9, ('Middle', 2): .9, ('Ring', 2): .9, ('Pinky', 2): .7})


ISO = dict(target={'Index': (np.array([-.026, -.038, -.024]), .55)},
           palm=(.028, -.062, .008), f=(-.22, .28, -.93), n=(-.95, .18, .25), rise=.20, lone=(), loose=.80, knit=1.4,
           rest=dict(Thumb=(-8, -14, -10, 8, 6), Index=(46, 0, 2, 66, 36), Middle=(50, 0, 0, 70, 38), Ring=(54, 0, 0, 70, 38), Pinky=(56, 0, -4, 66, 36)),
           contact={('palm', 'heel'): 1.1, ('palm', 'radial'): .8, ('palm', 'ulnar'): .8, ('Thumb', 2): 1.1, ('Thumb', 1): .8,
                    **{(d, k): w for d in DIGITS[1:] for k, w in ((0, .8), (1, 1.1), (2, 1.2))}})

W = dict(lo=(-.09, -.21, -.14), hi=(.09, .14, .13))
LIB = {
    'ak47': dict(id=1, file='weapons/ak47-lod0.glb', right=pistol((.001, -.003, -.064), (0.013, -0.007, -0.004), (-0.018, -0.012, -0.010)),
                 support=rail(-.290, .025, w=.021), mag=mag(-.188, -.072, .015)),
    'm4a1': dict(id=2, file='weapons/m4a1-lod0.glb', right=pistol((.001, -.009, -.056), (0.013, -0.007, 0.005), (-.017, -.010, -.014)),
                 support=rail(-.275, .024, yaw=34, w=.024, n=(-.34, .94, 0)), mag=mag(-.141, -.072, .015)),
    'mp5': dict(id=3, file='weapons/mp5-lod0.glb', right=pistol((.001, -.008, -.039), (0.013, -0.007, 0.016), (-.019, -.008, -.002)),
                support=rail(-.232, .021, w=.022), mag=mag(-.133, -.092, .012)),
    'deagle': dict(id=4, file='weapons/deagle-lod0.glb', right=pistol((.001, -.007, -.038), (0.013, -0.003, 0.019), (-.021, .002, -.004)),
                   support=ISO, over_right=('support', 'mag'), mag=cup(.032, -.100)),
    'awp': dict(id=5, file='weapons/awp-lod0.glb', right=pistol((.001, -.005, -.033), (0.013, -0.005, 0.024), (-.018, -.010, .002)),
                support=rail(-.258, .040, w=.030), mag=cup(-.121, -.030)),
    # grenades: body upright in the palm, lever under the thumb web, ring facing the free hand
    'm67': dict(id='he', file='grenades/m67.glb', hold=1),
    'm84': dict(id='flash', file='grenades/m84.glb', hold=1),
    'm18': dict(id='smoke', file='grenades/m18.glb', hold=1),
}


def cradle(radius, tips, around, thumb, h=-.012, f=(-.62, .48, -.62), n=(-.80, .44, .41), rise=.28, palm_z=.004, loose=.42, thumb_rest=(16, -22, -20, 26, 20)):
    """Upright grenade cradled deep inside a side-cupped palm. Grenade space: +X lever, -X ring, +Z toward player.

    The forearm enters along a clean ~45-50 deg diagonal from lower-right-near (+X, -Y, +Z), aligned
    straight with the palm and wrist cuff (zero horizontal-cuff wrist kink). The palm heel seats tightly
    against the lower body (no empty palm slab), the four fingers wrap below the collar onto the visible
    front-left contour, and the thumb bends snugly over the upper-right shoulder while clamping the lever.
    """
    def tip(y, deg):
        r, a = radius(y) + .005, np.radians(deg)
        return np.array([-r * np.cos(a), y, r * np.sin(a)])
    return dict(palm=(radius(0) + .009, h, palm_z), f=f, n=n, rise=rise, wrist_z=.016, lone=(), loose=loose, knit=2.,
                target={'Thumb': (np.array(thumb), 1.0), **{d: (tip(y, a), .50) for d, y, a in zip(DIGITS[1:], tips, around)}},
                rest=dict(Thumb=thumb_rest, Index=(46, 0, 4, 54, 32), Middle=(48, 0, 1, 58, 34), Ring=(50, 0, -2, 58, 34), Pinky=(54, 0, -6, 56, 34)),
                contact={**WRAP, ('palm', 'heel'): 1.8, ('palm', 'ulnar'): 1.5, ('palm', 'radial'): 1.4, ('Thumb', 0): .8, ('Thumb', 1): 1.2, ('Thumb', 2): 1.7})


LIB['m67']['right'] = cradle(lambda y: max(.0328 ** 2 - y * y, .016 ** 2) ** .5, (.016, .001, -.014, -.027), (-4, 2, -4, -14), (-.004, .021, .029),
                             h=-.012, f=(-.48, .44, -.76), n=(-.82, .38, .43), rise=.28, palm_z=.008, loose=.28, thumb_rest=(16, -22, -20, 26, 20))
LIB['m84']['right'] = cradle(lambda y: .0205, (.014, -.002, -.018, -.034), (12, 18, 10, -6), (-.005, .016, .022),
                             h=-.016, f=(-.58, .48, -.66), n=(-.80, .42, .42), rise=.26, palm_z=.006, loose=.38, thumb_rest=(14, -20, -20, 24, 18))
LIB['m18']['right'] = cradle(lambda y: .0335, (.006, -.010, -.026, -.042), (-22, -16, -22, -32), (.012, .010, .036),
                             h=-.020, f=(-.46, .42, -.78), n=(-.82, .34, .46), rise=.24, palm_z=.020, loose=.26, thumb_rest=(14, -20, -20, 24, 18))
NODES = {'hold': ('BodyFuze', 'SafetySpoon', 'PullPinRing', 'PullRingLoop')}


def object_tris(name):
    e = LIB[name]
    return tris(MODELS / e['file'], NODES['hold'] if 'hold' in e else ('Body', 'Magazine'), FIT.get(name, (1, (0, 0, 0))))


def field_box(spec):
    c = np.array(spec['palm'])
    return c - (.125, .125, .135), c + (.100, .125, .115)


CACHE = {}
CACHE_FILE = ROOT / 'scripts/handrig/.cache/grips.pkl'


def run(job):
    name, kind, g, over, starts = job
    hs = CACHE.setdefault('hands', None) or CACHE.update(hands=hands()[0]) or CACHE['hands']
    e, T = LIB[name], object_tris(name)
    if over is not None:
        T = np.concatenate([T, over[hs[kind].F]])
    return solve(hs[kind], Field(T if g == 'right' else T * MIRROR, *field_box(e[g]), solid_walls='hold' in e), e[g], starts)


# Rest-to-horizontal PullRingLoop Z-hinge angle around the cotter-pin eyelet (must match grenade-timeline.ts).
RING_HINGE_Z = {'m67': -1.14, 'm84': -1.00, 'm18': -0.96}
FIST = dict(Middle=[[52, 0, 0], 68, 36], Ring=[[58, 0, 0], 72, 38], Pinky=[[62, 0, -4], 70, 36])
# Panel 2: diagonal reach from bottom-left with index finger physically THROUGH the hinged horizontal PullRingLoop.
HOOK = dict(f=(.84, .48, .04), n=(.42, -.76, -.49), depth=.012,
            pose=dict(FIST, Thumb=[[4, 0, -4], 16, 12], Index=[[2, 0, 2], 18, 20]))
# Panel 3: radial thumb-front key pinch (knuckles rotated away) clamping the left wire rim of the camera-facing ring.
PINCH = dict(f=(.74, .62, -.26), n=(.66, -.44, .61),
             pose=dict(Thumb=[[0, -25, -12], 14, 10], Index=[[36, 0, 2], 82, 42],
                       Middle=[[60, 0, 0], 88, 44], Ring=[[66, 0, 0], 90, 44], Pinky=[[70, 0, -4], 86, 42]))


def facing(h, f, n):
    """Rotation that points the right hand's fingers along `f` with the palm facing `n`."""
    n = nrm(np.array(n, float))
    f = nrm(np.array(f, float) - n * (np.array(f) @ n))
    a = np.cross(n, f)
    a = a if np.linalg.det(np.stack([f, a, n], 1)) * np.linalg.det(h.axes) > 0 else -a
    return np.stack([f, a, n], 1) @ np.linalg.inv(h.axes)


def ring_loop_verts(name, rx):
    """PullRingLoop vertices in grenade space after hinging horizontal (Rz) and swiveling around X (Rx)."""
    g = Glb(MODELS / LIB[name]['file'])
    ni = g.node('PullRingLoop')
    eyelet = np.array(g.j['nodes'][ni]['translation'], float)
    P_loc = g.acc(g.prim('PullRingLoop')['attributes']['POSITION']).astype(float)
    R = rot((1, 0, 0), rx) @ rot((0, 0, 1), RING_HINGE_Z[name])
    return P_loc @ R.T + eyelet


def hooked(h, name, spec):
    """Left hand (solved mirrored) with the index distal shaft passing physically THROUGH the hinged horizontal loop."""
    P = ring_loop_verts(name, 0.52)
    c = P.mean(0)
    _, _, Vt = np.linalg.svd(P - c)
    axis = Vt[2] if Vt[2][1] > 0 else -Vt[2]
    c_m, axis_m = c * MIRROR, nrm(axis * MIRROR)
    R = facing(h, np.array(spec['f']) * MIRROR, np.array(spec['n']) * MIRROR)
    M = pose_matrices(h.fr, spec['pose'])
    V = skin(h.V, h.W, M) @ R.T
    seg = V[h.W[:, 6] > .8]
    along = nrm(seg.mean(0) - R @ (M[6] @ h.fr['Index'][2])[:3, 3])
    tip = seg.mean(0) + along * ((seg - seg.mean(0)) @ along).max()
    # Seat the index distal shaft (12mm behind tip) directly through the ring hole center so wire wraps over & under it.
    shaft_pt = tip - along * spec['depth']
    T = np.eye(4)
    T[:3, :3], T[:3, 3] = R, c_m + np.array([0.0, -0.001, 0.0]) - shaft_pt
    return dict(T=T, pose=spec['pose'], V=V + T[:3, 3],
                bend=float(np.degrees(np.arccos(np.clip(along @ axis_m, -1, 1)))), rad=float(np.linalg.norm(seg - seg.mean(0), axis=1).mean()))


def pinched(h, name, spec):
    """Left hand (solved mirrored) in radial thumb-front key pinch clamping the left wire rim of the camera-facing ring."""
    P = ring_loop_verts(name, 1.52)
    rim_left = P[np.argmin(P[:, 0])]
    # Clamp slightly inside the outer rim so both thumb pad (+Z front) and curled index (-Z back) hug the wire cleanly.
    clamp_pt = (rim_left + np.array([0.0025, 0.0, 0.0])) * MIRROR
    R = facing(h, np.array(spec['f']) * MIRROR, np.array(spec['n']) * MIRROR)
    M = pose_matrices(h.fr, spec['pose'])
    V = skin(h.V, h.W, M) @ R.T
    th_pad = V[h.patch['Thumb', 2]].mean(0)
    ix_v = V[(h.W[:, 5] > 0.6) | (h.W[:, 6] > 0.6)]
    ix_pt = ix_v[np.argmin(np.linalg.norm(ix_v - th_pad, axis=1))]
    pinch_mid = 0.5 * (th_pad + ix_pt)
    T = np.eye(4)
    T[:3, :3], T[:3, 3] = R, clamp_pt - pinch_mid
    return dict(T=T, pose=spec['pose'], V=V + T[:3, 3],
                bend=0.0, rad=float(np.linalg.norm(th_pad - ix_pt) * 0.5))


RELAXED = dict(Thumb=[[4, 0, -4], 16, 16], Index=[[18, 0, 3], 28, 16], Middle=[[24, 0, 0], 34, 20], Ring=[[28, 0, -1], 38, 22], Pinky=[[32, 0, -5], 38, 22])
# flat open palm shielding goggles from a flashbang (fingers extended together, thumb tucked alongside)
SHIELD = dict(Thumb=[[4, -10, -4], 8, 6], Index=[[4, 0, 1], 8, 4], Middle=[[6, 0, 0], 10, 5], Ring=[[8, 0, -1], 12, 6], Pinky=[[10, 0, -2], 12, 6])
# balancing guide hand: athletic forward-up-right guard hand with armored knuckles facing camera and thumb raised above wrist
OPEN_PALM = dict(Thumb=[[0, 0, 0], 12, 10], Index=[[4, 0, 4], 14, 8], Middle=[[12, 0, 0], 20, 10], Ring=[[18, 0, -2], 26, 12], Pinky=[[22, 0, -6], 28, 14])
# just let go: natural open-palm throwing follow-through reaching up-left toward the launched grenade (thumb raised above wrist)
REACHING = dict(Thumb=[[0, 0, 2], 10, 8], Index=[[4, 0, 4], 12, 6], Middle=[[12, 0, 0], 18, 10], Ring=[[18, 0, -2], 22, 12], Pinky=[[22, 0, -6], 24, 12])
# empty hands in camera space (metres at arm scale 1): palm centre, finger direction, palm normal, fingers
FREE = {'GUIDE_HAND': (True, (-.122, -.108, -.320), (.66, .60, -.45), (.44, -.64, -.63), OPEN_PALM),          # left, athletic balance guide
        'RELEASE_HAND': (False, (.092, -.105, -.320), (-.64, .62, -.45), (-.44, -.64, -.63), REACHING)}       # right, natural open release


def free_hand(h, bind, spec):
    left, palm, f, n, pose = spec
    m = MIRROR if left else np.ones(3)
    T = np.eye(4)
    T[:3, :3] = facing(h, np.array(f) * m, np.array(n) * m)
    T[:3, 3] = np.array(palm) * m - T[:3, :3] @ h.palm
    return pack(dict(T=T, pose=pose), bind, left)


def pack(r, bind, left):
    """Wrist transform of the Hand bone in object space + 15 local finger quaternions."""
    S = np.diag([-1., 1, 1, 1])
    T, base = r['T'], bind[18]
    M = T @ pose_matrices(FR(bind), r['pose'])
    hand = T @ base
    world = [M[1 + i] @ bind[36 + i] for i in range(15)]
    if left:
        hand = S @ T @ S @ bind[12]
        world = [mirror(w) for w in world]
    out, q = [], quat
    for i in range(15):
        parent = hand if i % 3 == 0 else world[i - 1]
        out += q((np.linalg.inv(parent) @ world[i])[:3, :3])
    return dict(p=[round(float(v), 5) for v in hand[:3, 3]], q=[round(v, 5) for v in q(hand[:3, :3])], f=[round(v, 4) for v in out])


def FR(bind):
    return {d: [bind[36 + 3 * i + k] for k in range(3)] for i, d in enumerate(DIGITS)}


def write(done, bind):
    hs = hands()[0]
    lib = {}
    for (n, k), o in done.items():
        e = lib.setdefault(str(LIB[n]['id']), {})
        for g, r in o.items():
            e.setdefault(g, {})[k] = pack(r, bind, g != 'right')
        if n in RING_HINGE_Z:
            for g, fn, spec in (('pin', hooked, HOOK), ('pull', pinched, PINCH)):
                r = fn(hs[k], n, spec)
                print(f"{n:7}{k:7}{g:8} off-axis {r['bend']:.0f} deg, gap/rad {r['rad'] * 1000:.1f}mm")
                e.setdefault(g, {})[k] = pack(r, bind, True)
    both = lambda pose: {side: pack(dict(T=np.eye(4), pose=pose), bind, side == 'left')['f'] for side in ('left', 'right')}
    path = ROOT / 'src/game/weapons/grip-data.ts'
    path.write_text("""/**
 * GENERATED by scripts/handrig/grips.py - do not edit by hand.
 *
 * Contact-solved grasps. Each entry is the Hand bone in the held object's space
 * (WeaponSocket metres for firearms, GLB space for grenades): p = position,
 * q = quaternion xyzw, f = 15 local finger quaternions (thumb..pinky, 3 joints each).
 */
import type { FreeHands, GripLibrary, HandGrip } from './grip-types';

export const GRIP_LIBRARY: GripLibrary = """ + json.dumps(lib, separators=(',', ':')).replace('},"', '},\n"') + """;

export const RELAXED_HANDS: FreeHands = """ + json.dumps(both(RELAXED), separators=(',', ':')) + """;

export const SHIELD_HANDS: FreeHands = """ + json.dumps(both(SHIELD), separators=(',', ':')) + """;

""" + "\n".join(f"/** Open hand, camera space at arm scale 1. */\nexport const {k}: HandGrip = {json.dumps(free_hand(hs['bare'], bind, v), separators=(',', ':'))};" for k, v in FREE.items()) + """
""", encoding='utf-8')
    print('wrote', path, path.stat().st_size)


def main():
    if '--write' in sys.argv:                            # free-hand poses only: reuse every solved grasp
        import pickle
        return write(pickle.load(open(CACHE_FILE, 'rb')), hands()[1])
    names = [a for a in sys.argv[1:] if a in LIB] or list(LIB)
    only = [a[2:] for a in sys.argv[1:] if a[2:] in ('right', 'support', 'mag')]
    t0, done = time.time(), {}
    with ProcessPoolExecutor(max_workers=max(2, (os.cpu_count() or 4) * 3 // 4)) as ex:
        def go(gs):
            jobs = [(n, k, g) for n in names for k in ('bare', 'gloved') for g in gs(LIB[n])]
            over = [done[n, k]['right']['V'] if g in LIB[n].get('over_right', ()) else None for n, k, g in jobs]
            split = [STARTS[i::4] for i in range(4)]         # share the starts out, keep the best finish
            runs = [[ex.submit(run, (*j, o, s)) for s in split] for j, o in zip(jobs, over)]
            for (n, k, g), rs in zip(jobs, runs):
                r = min((q.result() for q in rs), key=lambda q: q['cost'])
                done.setdefault((n, k), {})[g] = r
                bad = {str(q).replace("'", ''): v for q, v in r['rep'].get('touch').items() if v > 4}
                print(f'{n:7}{k:7}{g:8} cost {r["cost"]:.2f} sink {r["rep"]["sink"]:.1f}mm  open {bad}', {q: v for q, v in r['rep'].items() if q[0] == 'm'}, flush=True)
        free = lambda e: [g for g in ('right', 'support', 'mag') if g in e and g not in e.get('over_right', ()) and (not only or g in only or g == 'right')]
        go(free)
        go(lambda e: [g for g in e.get('over_right', ()) if not only or g in only])
    bind = hands()[1]
    print(f'{time.time() - t0:.0f}s')
    # solved grasps are cached so one object (or one hand) can be re-solved on its own
    import pickle
    CACHE_FILE.parent.mkdir(parents=True, exist_ok=True)
    old = pickle.load(open(CACHE_FILE, 'rb')) if CACHE_FILE.exists() else {}
    for k, v in done.items():
        old.setdefault(k, {}).update(v if not only else {g: v[g] for g in v if g in only})
    pickle.dump(old, open(CACHE_FILE, 'wb'))
    done = old
    if all((n, k) in done for n in LIB for k in ('bare', 'gloved')):
        write(done, bind)


if __name__ == '__main__':
    main()
