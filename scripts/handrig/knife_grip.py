"""The knife's grasp, solved against its handle. python scripts/handrig/knife_grip.py

Knife space: blade along -Z with the edge down, handle along +Z from the guard at 0. The handle
here must match `handleRings` in src/game/renderer/knife-model.ts.
"""
import json
import os
import sys
from concurrent.futures import ProcessPoolExecutor
os.environ.setdefault("OPENBLAS_NUM_THREADS", "1")
import numpy as np                                      # noqa: E402
from grasp import STARTS, Field, solve                  # noqa: E402
from grips import WRAP, free_hand, pack                 # noqa: E402
from joints import DIGITS                               # noqa: E402
from load import ROOT, hands                            # noqa: E402

# z, half width, half height, centre y
RINGS = [(0, .0105, .0150, 0), (.012, .0112, .0142, .0004), (.030, .0122, .0158, -.0002), (.050, .0126, .0166, -.0006),
         (.070, .0124, .0160, -.0002), (.088, .0118, .0150, .0002), (.104, .0122, .0162, -.0008), (.116, .0120, .0165, -.0010)]


def handle(n=28):
    rows = []
    for z, w, h, y in RINGS:
        a = np.linspace(0, 2 * np.pi, n, endpoint=False)
        c, s = np.cos(a), np.sin(a)
        rows.append(np.stack([w * np.sign(c) * np.abs(c) ** .8, y + h * np.sign(s) * np.abs(s) ** .8, np.full(n, z)], 1))
    T = []
    for a, b in zip(rows, rows[1:]):
        for i in range(n):
            j = (i + 1) % n
            T += [[a[i], a[j], b[i]], [a[j], b[j], b[i]]]
    for r, flip in ((rows[0], 1), (rows[-1], 0)):
        c = r.mean(0)
        T += [[c, r[(i + 1) % n], r[i]] if flip else [c, r[i], r[(i + 1) % n]] for i in range(n)]
    lo, hi = np.array([-.009, -.030, -.009]), np.array([.009, .024, -.001])           # the guard
    P = np.array([[x, y, z] for x in (lo[0], hi[0]) for y in (lo[1], hi[1]) for z in (lo[2], hi[2])])
    for q in ((0, 1, 3, 2), (4, 6, 7, 5), (0, 4, 5, 1), (2, 3, 7, 6), (0, 2, 6, 4), (1, 5, 7, 3)):
        T += [[P[q[0]], P[q[1]], P[q[2]]], [P[q[0]], P[q[2]], P[q[3]]]]
    return np.array(T, float)


SPEC = dict(palm=(.0150, .026, .054), f=(-.06, -.95, -.30), n=(-.98, .10, .04), lone=(), loose=.9, knit=1.5,
            rest=dict(Thumb=(-4, -24, -20, 30, 16), Index=(48, 0, 2, 60, 34), Middle=(50, 0, 0, 62, 36), Ring=(52, 0, 0, 62, 36), Pinky=(54, 0, -4, 60, 34)),
            contact={**WRAP, ('palm', 'heel'): 1.0, ('palm', 'ulnar'): 1.1}, 
            target={'Thumb': (np.array([-.0110, .013, .016]), .5),
                    **{d: (np.array([-.0130, .002, z]), .7) for d, z in zip(DIGITS[1:], (.024, .045, .066, .086))}})
# the free hand, up in front of the chest: half a fist, camera space
GUARD = dict(Thumb=[[6, -10, -8], 24, 22], Index=[[40, 0, 2], 58, 32], Middle=[[46, 0, 0], 64, 36], Ring=[[50, 0, -1], 66, 36], Pinky=[[54, 0, -5], 64, 34])
FREE = (True, (-.165, -.225, -.33), (.46, .62, -.63), (.72, -.10, .42), GUARD)


def run(job):
    kind, starts = job
    c = np.array(SPEC['palm'])
    return kind, solve(hands()[0][kind], Field(handle(), c - (.10, .10, .10), c + (.10, .10, .11), solid_walls=True), SPEC, starts)


def main():
    best = {}
    with ProcessPoolExecutor(max_workers=max(2, (os.cpu_count() or 4) // 2)) as ex:
        for kind, r in ex.map(run, [(k, STARTS[i::4]) for k in ('bare', 'gloved') for i in range(4)]):
            if kind not in best or r['cost'] < best[kind]['cost']:
                best[kind] = r
    hs, bind = hands()
    for k, r in best.items():
        print(k, round(r['cost'], 2), r['rep'])
    j = lambda o: json.dumps(o, separators=(',', ':'))
    guard = free_hand(hs['bare'], bind, FREE)
    (ROOT / 'src/game/weapons/knife-grip.ts').write_text(f"""/** Written by scripts/handrig/knife_grip.py; edit that, not this. */
import type {{ GripPair, HandGrip }} from './grip-types';

/** Closed on the handle: the Hand bone in knife space. */
export const KNIFE_GRIP: GripPair = {{
"bare":{j(pack(best['bare'], bind, False))},
"gloved":{j(pack(best['gloved'], bind, False))}}};

/** The free left hand, kept up as a guard: camera space at arm scale 1. */
export const KNIFE_GUARD: HandGrip = {j(guard)};
""", encoding='utf-8', newline='\r\n')


if __name__ == '__main__':
    main()
