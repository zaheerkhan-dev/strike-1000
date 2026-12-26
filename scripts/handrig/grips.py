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
from skin import pose_matrices, skin
from load import FIT, MIRROR, MODELS, ROOT, hands, tris

PISTOL = dict(
    f=(-0.03, 0.43, -0.9), n=(-1.0, -0.03, 0.02),
    rest=dict(Thumb=(-9, -30, -26, 34, 14), Index=(-8, 0, -2, 6, 4), Middle=(26, 0, 1, 54, 36), Ring=(38, 0, 3, 62, 38), Pinky=(42, 0, -5, 60, 36)),
    contact={('palm', 'heel'): 1., ('palm', 'ulnar'): 1.1, ('palm', 'radial'): 1., ('Middle', 0): .8, ('Middle', 1): 1., ('Middle', 2): 1.2,
             ('Ring', 0): .8, ('Ring', 1): 1., ('Ring', 2): 1.2, ('Pinky', 0): .5, ('Pinky', 1): .9, ('Pinky', 2): 1., ('Thumb', 1): .8, ('Thumb', 2): 1.2, ('Index', 0): .4})
WRAP = {('palm', 'heel'): .6, ('palm', 'ulnar'): .8, ('palm', 'radial'): 1., ('Thumb', 1): .6, ('Thumb', 2): 1.2,
        **{(d, k): w for d in DIGITS[1:] for k, w in ((0, .8), (1, 1.), (2, 1.2))}}
OPEN = dict(Thumb=(0, 0, -6, 14, 16), Index=(34, 0, 3, 42, 24), Middle=(38, 0, 0, 46, 26), Ring=(42, 0, 0, 48, 28), Pinky=(44, 0, -5, 46, 28))


def pistol(trigger, web, thumb):
    """Firing grip from three landmarks: trigger face, backstrap under the tang, thumb rest on the left."""
    web = np.array(web)
    return dict(PISTOL, side=np.array([-1., 0, .15]), palm=web + (.016, -.034, .020),
                target={'Index': (np.array(trigger), 1.), 'web': (web, .8), 'Thumb': (np.array(thumb), .25)})


def rail(z, y, yaw=40, w=.026, contact=None):
    """Support hand under a fore-end, written for the mirrored (right) hand: palm up, fingers across."""
    a = np.radians(yaw)
    return dict(palm=(w * .35, y, z), f=(-np.sin(a), .16, -np.cos(a)), n=(-.34, 1, 0), rise=.12, rest=OPEN, contact=contact or WRAP, lone=(), loose=1.3)


def mag(z, y, w, tilt=0.):
    """Can grip on a magazine, mirrored hand: palm on the flank, fingers round the front."""
    return dict(palm=(w, y, z), f=(0, -np.sin(tilt), -np.cos(tilt)), n=(-1, 0, -.15), rest=OPEN, contact=WRAP, lone=(), loose=1.3)


def cup(z, y):
    """Palm heel under a floorplate, mirrored hand."""
    return dict(palm=(.010, y, z), f=(-.55, .10, -.84), n=(-.10, 1, .10),
                rest=dict(OPEN, Thumb=(4, 0, -4, 16, 14)), lone=(), loose=1.0,
                contact={('palm', 'heel'): .8, ('palm', 'ulnar'): 1., ('palm', 'radial'): 1., ('Thumb', 2): .8, ('Index', 2): .9, ('Middle', 2): .9, ('Ring', 2): .9, ('Pinky', 2): .7})


ISO = dict(target={'Index': (np.array([-.031, -.037, -.026]), .5)}, palm=(.034, -.060, .002), f=(-.10, -.42, -.90), n=(-1, 0, -.30), lone=(), loose=1.4,
           rest=dict(Thumb=(-6, 0, 4, 2, 4), Index=(48, 0, 2, 62, 34), Middle=(50, 0, 0, 64, 36), Ring=(52, 0, 0, 64, 36), Pinky=(52, 0, -3, 60, 36)),
           contact={('palm', 'heel'): 1., ('palm', 'radial'): .7, ('palm', 'ulnar'): .7, ('Thumb', 2): 1., ('Thumb', 1): .7,
                    **{(d, k): w for d in DIGITS[1:] for k, w in ((0, .7), (1, 1.), (2, 1.1))}})

W = dict(lo=(-.09, -.21, -.14), hi=(.09, .14, .13))
LIB = {
    'ak47': dict(id=1, file='weapons/ak47-lod0.glb', right=pistol((.001, .004, -.0665), (0.013, -0.008, 0.007), (-0.018, -0.014, -0.001)),
                 support=rail(-.300, .020), mag=mag(-.182, -.062, .016, .35)),
    'm4a1': dict(id=2, file='weapons/m4a1-lod0.glb', right=pistol((.001, .002, -.0665), (0.013, -0.008, 0.006), (-.017, -.012, -.014)),
                 support=rail(-.285, .035, w=.030), mag=mag(-.140, -.066, .016, .12)),
    'mp5': dict(id=3, file='weapons/mp5-lod0.glb', right=pistol((.001, -.006, -.0405), (0.013, -0.008, 0.025), (-.019, -.010, .004)),
                support=rail(-.238, .021), mag=mag(-.124, -.080, .013, .1)),
    'deagle': dict(id=4, file='weapons/deagle-lod0.glb', right=pistol((.001, -.004, -.0395), (0.013, -0.004, 0.029), (-.021, .002, .004)),
                   support=ISO, over_right=('support', 'mag'), mag=cup(.032, -.100)),
    'awp': dict(id=5, file='weapons/awp-lod0.glb', right=pistol((.001, -.002, -.0340), (0.013, -0.006, 0.034), (-.018, -.012, .010)),
                support=rail(-.262, .040, w=.030), mag=cup(-.121, -.030)),
    # grenades: body upright in the palm, lever under the thumb web, ring facing the free hand
    'm67': dict(id='he', file='grenades/m67.glb', hold=1),
    'm84': dict(id='flash', file='grenades/m84.glb', hold=1),
    'm18': dict(id='smoke', file='grenades/m18.glb', hold=1),
}


def cradle(radius, tips, around, thumb, h=0.):
    """Upright grenade seated in the palm. Grenade space: +X lever, -X ring, +Z toward the player.

    The palm presses the lever on +X from slightly behind, the hand stays level, and the four
    fingers go round the far side stacked at heights `tips` and land near the ring side, each
    `around` degrees past -X toward the player (negative: still on the far side). The thumb pad crosses the near side at `thumb`.
    """
    def tip(y, deg):
        r, a = radius(y) + .006, np.radians(deg)
        return np.array([-r * np.cos(a), y, r * np.sin(a)])
    return dict(palm=(radius(0) + .009, h, -.008), f=(-.36, .06, -.93), n=(-.93, 0, .36), rise=0., lone=(), loose=.2, knit=2.,
                target={'Thumb': (np.array(thumb), .8), **{d: (tip(y, a), .45) for d, y, a in zip(DIGITS[1:], tips, around)}},
                rest=dict(Thumb=(10, 0, -12, 14, 14), Index=(38, 0, 5, 44, 26), Middle=(40, 0, 1, 48, 28), Ring=(44, 0, -2, 50, 30), Pinky=(48, 0, -6, 50, 30)),
                contact={**WRAP, ('palm', 'heel'): .8, ('Thumb', 2): 1.4})


LIB['m67']['right'] = cradle(lambda y: max(.0328 ** 2 - y * y, .016 ** 2) ** .5, (.027, .009, -.009, -.027), (-15, -10, -25, -55), (.006, .012, .031), -.002)
LIB['m84']['right'] = cradle(lambda y: .0205, (.022, .004, -.014, -.031), (10, 15, 0, -30), (.000, .012, .025), -.006)
LIB['m18']['right'] = cradle(lambda y: .0320, (.027, .008, -.011, -.029), (-35, -25, -40, -65), (-.006, .020, .037), -.002)
NODES = {'hold': ('BodyFuze', 'SafetySpoon', 'PullPinRing')}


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
    return solve(hs[kind], Field(T if g == 'right' else T * MIRROR, *field_box(e[g])), e[g], starts)


# pull ring, grenade space: centre of the wire loop, and the way a finger goes in (loop normal, toward the fuze)
RINGS = {'m67': ((-.0201, .0441, 0), (.90, -.44, 0)), 'm84': ((-.0241, .0568, 0), (.84, -.54, 0)), 'm18': ((-.0253, .0667, 0), (.83, -.56, 0))}
FIST = dict(Middle=[[62, 0, 0], 84, 46], Ring=[[66, 0, 0], 86, 46], Pinky=[[68, 0, -4], 82, 44])
# index reaches over and down into the loop; the other fingers hang half closed
HOOK = dict(f=(.80, .58, .02), n=(.50, -.76, .30), depth=.006,
            pose=dict(Thumb=[[6, 0, 2], 16, 18], Index=[[16, 0, 2], 36, 18], Middle=[[40, 0, 0], 54, 28], Ring=[[48, 0, -1], 58, 30], Pinky=[[52, 0, -5], 56, 30]))
# loop seated in the bent index, thumb clamped on it, the rest a fist
PINCH = dict(f=(.78, .60, .02), n=(.54, -.74, .32), depth=.011, pose=dict(FIST, Thumb=[[22, 0, -14], 34, 34], Index=[[38, 0, 2], 58, 28]))


def facing(h, f, n):
    """Rotation that points the right hand's fingers along `f` with the palm facing `n`."""
    n = nrm(np.array(n, float))
    f = nrm(np.array(f, float) - n * (np.array(f) @ n))
    a = np.cross(n, f)
    a = a if np.linalg.det(np.stack([f, a, n], 1)) * np.linalg.det(h.axes) > 0 else -a
    return np.stack([f, a, n], 1) @ np.linalg.inv(h.axes)


def ringed(h, name, spec):
    """Free hand (solved mirrored) with the index fingertip through the pull ring, pad against the wire."""
    c, axis = (np.array(v) * MIRROR for v in RINGS[name])
    R = facing(h, np.array(spec['f']) * MIRROR, np.array(spec['n']) * MIRROR)
    M = pose_matrices(h.fr, spec['pose'])
    V = skin(h.V, h.W, M) @ R.T
    seg = V[h.W[:, 6] > .8]                              # distal index phalanx
    along = nrm(seg.mean(0) - R @ (M[6] @ h.fr['Index'][2])[:3, 3])
    tip = seg.mean(0) + along * ((seg - seg.mean(0)) @ along).max()
    pad = V[h.patch['Index', 2]].mean(0) - seg.mean(0)
    pad = nrm(pad - along * (pad @ along))
    rad = -((seg - seg.mean(0)) @ pad).min()
    axis = nrm(axis)
    # finger centre line crosses the loop plane `depth` behind the tip, pad side resting on the wire
    rest = nrm(pad - axis * (pad @ axis))
    T = np.eye(4)
    T[:3, :3], T[:3, 3] = R, c + rest * max(0, .0145 - rad) - (tip - along * spec['depth'])
    return dict(T=T, pose=spec['pose'], V=V + T[:3, 3], bend=float(np.degrees(np.arccos(np.clip(along @ axis, -1, 1)))), rad=float(rad))


RELAXED = dict(Thumb=[[4, 0, -4], 16, 16], Index=[[18, 0, 3], 28, 16], Middle=[[24, 0, 0], 34, 20], Ring=[[28, 0, -1], 38, 22], Pinky=[[32, 0, -5], 38, 22])
# balancing: fingers fanned and softly bent, thumb dropped open below them
OPEN_PALM = dict(Thumb=[[-8, 0, -30], 12, 14], Index=[[4, 0, 6], 20, 12], Middle=[[16, 0, 1], 28, 16], Ring=[[24, 0, -4], 34, 18], Pinky=[[28, 0, -11], 34, 18])
# just let go: the same hand reaching after the grenade
REACHING = dict(Thumb=[[-8, 0, -24], 6, 8], Index=[[-4, 0, 7], 10, 6], Middle=[[8, 0, 1], 18, 10], Ring=[[16, 0, -4], 24, 12], Pinky=[[20, 0, -11], 26, 14])
# empty hands in camera space (metres at arm scale 1): palm centre, finger direction, palm normal, fingers
FREE = {'GUIDE_HAND': (True, (-.150, -.128, -.330), (.62, .52, -.58), (.60, -.76, .02), OPEN_PALM),         # left, balancing the throw
        'RELEASE_HAND': (False, (.092, -.050, -.380), (-.50, .55, -.67), (-.62, -.74, .02), REACHING)}     # right, just let go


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
        if n in RINGS:
            for g, spec in (('pin', HOOK), ('pull', PINCH)):
                r = ringed(hs[k], n, spec)
                print(f"{n:7}{k:7}{g:8} fingertip {r['bend']:.0f} deg off the loop axis, radius {r['rad'] * 1000:.1f}mm")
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
