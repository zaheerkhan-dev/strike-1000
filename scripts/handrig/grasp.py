"""Contact-solved grasps.

A grasp is one rigid wrist transform plus finger joint angles. Both are solved
together by bounded least squares against a signed distance field of the held
object: skin may not sink in, pads and palm want to touch, joints prefer a
relaxed pose, and named fingertips can be sent to a point (trigger, ring).

Everything is solved for the right hand. A left-hand grasp mirrors the object
across X, solves, and mirrors the answer back.
"""
import numpy as np
from scipy.ndimage import distance_transform_edt, label
from scipy.optimize import least_squares
from scipy.spatial import cKDTree
import skin as S
from joints import DIGITS, nrm

VOX = .0018
# dof per digit: joint-1 flex, twist, spread, joint-2 flex, joint-3 flex
LIMIT = {
    'Thumb': ((-25, -40, -45, -5, -8), (45, 40, 40, 58, 72)),
    'Index': ((-12, -8, -14, 0, 0), (88, 8, 16, 105, 68)),
    'Middle': ((-12, -8, -10, 0, 0), (90, 8, 10, 108, 70)),
    'Ring': ((-12, -8, -12, 0, 0), (92, 8, 10, 108, 70)),
    'Pinky': ((-12, -8, -18, 0, 0), (94, 8, 12, 100, 70)),
}


class Field:
    """Trilinear signed distance (m) sampled in a box; outside is positive."""

    def __init__(self, tris, lo, hi, solid_walls=False):
        self.lo = np.array(lo, float)
        n = np.ceil((np.array(hi) - lo) / VOX).astype(int) + 1
        T = tris[(tris.min(1) < np.array(hi) + .02).all(1) & (tris.max(1) > self.lo - .02).all(1)]
        pts = self.sample(T, .0011)
        ax = [self.lo[k] + VOX * np.arange(n[k]) for k in range(3)]
        g = np.stack(np.meshgrid(*ax, indexing='ij'), -1)
        hit = np.ones(n, bool)
        c = ((pts - self.lo) / VOX).round().astype(int)
        c = c[((c >= 0) & (c < n)).all(1)]
        hit[tuple(c.T)] = False
        d = distance_transform_edt(hit) * VOX            # voxel distance far away, exact near the skin
        m = d < 4.5 * VOX
        d[m] = cKDTree(pts).query(g[m])[0]
        lab, _ = label(d > VOX * .87)                    # outside = open cells joined to the border
        edge = np.concatenate([lab[[0, -1]].ravel(), lab[:, [0, -1]].ravel(), lab[:, :, [0, -1]].ravel()])
        out = np.isin(lab, np.setdiff1d(np.unique(edge), [0]))
        deep, wall = ~out & (lab > 0), lab == 0          # wall cells take the side they sit on
        near = distance_transform_edt(~deep) < distance_transform_edt(~out) if deep.any() else np.zeros(n, bool)
        if solid_walls:
            # Treat thin sheet geometry (e.g. grenade SafetySpoon) as solid so palms never pass through it.
            self.d = np.where(deep, -d, np.where(wall, -(VOX * .87 - d), d))
        else:
            self.d = np.where(deep | (wall & near), -d, d)
        self.n = n

    @staticmethod
    def sample(T, step):
        out = [T.reshape(-1, 3)]
        L = np.max([np.linalg.norm(T[:, a] - T[:, b], axis=1) for a, b in ((0, 1), (1, 2), (2, 0))], 0)
        k = np.maximum(1, np.ceil(L / step)).astype(int)
        for m in np.unique(k):
            i, j = np.meshgrid(np.arange(m + 1), np.arange(m + 1), indexing='ij')
            q = i + j <= m
            b = np.stack([i[q], j[q], m - i[q] - j[q]], 1) / m
            for c in np.array_split(T[k == m], max(1, len(b) * (k == m).sum() // 2_000_000)):
                out.append(np.einsum('bk,tkj->tbj', b, c).reshape(-1, 3))
        P = np.concatenate(out)
        return P[np.unique((P / (step * .8)).round().astype(np.int64), axis=0, return_index=True)[1]]

    def swept(self, n, reach=.055):
        """Copy whose solid is extruded along n: a palm facing n can only be pushed back out the way it came."""
        occ = self.d < 0
        out = occ.copy()
        for k in range(1, int(reach / VOX) + 1):
            s = np.round(np.array(n) * k).astype(int)
            src = tuple(slice(max(0, -v), None if v <= 0 else -v) for v in s)
            dst = tuple(slice(max(0, v), None if v >= 0 else v) for v in s)
            out[dst] |= occ[src]
        c = Field.__new__(Field)
        c.lo, c.n = self.lo, self.n
        c.d = np.where(out, -(distance_transform_edt(out) - .5) * VOX, np.minimum(np.abs(self.d), (distance_transform_edt(~out) - .5) * VOX))
        c.d = np.where(out & occ, np.minimum(self.d, c.d), c.d)
        return c

    def __call__(self, P):
        q = np.clip((P - self.lo) / VOX, 0, self.n - 1.001)
        i = q.astype(int)
        f = q - i
        r = 0
        for a in (0, 1):
            for b in (0, 1):
                for c in (0, 1):
                    w = np.abs(1 - a - f[:, 0]) * np.abs(1 - b - f[:, 1]) * np.abs(1 - c - f[:, 2])
                    r = r + w * self.d[i[:, 0] + a, i[:, 1] + b, i[:, 2] + c]
        return r


class Hand:
    """Right hand (bare or gloved surface) ready for solving."""

    def __init__(self, V, F, W, N, frames, joints, squash):
        self.V, self.F, self.W, self.fr, self.J, self.squash = V, F, W, frames, joints, squash
        wrist, mid = np.array([.5206, 1.0058, -.114]), joints['Middle'][0]
        f = nrm(mid - wrist)
        a = joints['Index'][0] - joints['Pinky'][0]
        a = nrm(a - f * (a @ f))
        n = np.cross(f, a)
        n = n if n[0] < 0 else -n                        # palm faces -X in bind
        self.axes, self.wrist = np.stack([f, a, n], 1), wrist
        # palm centre on the skin
        c = (joints['Index'][0] + joints['Pinky'][0] + joints['Middle'][0] + joints['Ring'][0]) / 4 * .62 + wrist * .38
        r = V - c
        lat = np.linalg.norm(r - np.outer(r @ n, n), axis=1)
        self.palm = c + n * (r @ n)[lat < .012].max()
        # contact patches: palmar skin of every phalanx, plus palm pads
        self.patch = {}
        dom = W.argmax(1)
        for i, d in enumerate(DIGITS):
            for k in range(3):
                z = frames[d][k][:3, 2]
                m = (dom == 1 + 3 * i + k) & (N @ z > (.80 if d != 'Thumb' else .72))
                if m.sum() >= 3:
                    self.patch[d, k] = np.where(m)[0]
        across = (V - c) @ a
        along = (V - c) @ f
        pal = (W[:, 0] > .75) & (N @ n > .55)
        for nm, m in (('heel', (along < -.012)), ('ulnar', (across < -.008) & (along > -.012)), ('radial', (across > .002) & (along > -.005))):
            self.patch['palm', nm] = np.where(pal & m)[0]
        # web between thumb and index: the saddle that seats on a backstrap
        mid = joints['Thumb'][1] * .5 + joints['Index'][0] * .5
        q, out = V - mid, nrm(f * .75 + n * .65)
        lat = np.linalg.norm(q - np.outer(q @ out, out), axis=1)
        m = (lat < .009) & (np.linalg.norm(q, axis=1) < .032) & (N @ out > .3)
        self.patch['web'] = np.where(m)[0]
        rng = np.random.default_rng(3)
        live = np.where(V[:, 1] < wrist[1] + .004)[0]
        self.sub = np.sort(rng.choice(live, min(700, len(live)), replace=False))

    def tip(self, d):
        """Pad centre of the distal phalanx, bind space."""
        return self.V[self.patch[d, 2]].mean(0)

    def split(self, x):
        pose = {}
        for i, d in enumerate(DIGITS):
            v = x[6 + 5 * i:11 + 5 * i]
            pose[d] = [[v[0], v[1], v[2]], v[3], v[4]]
        return pose

    def place(self, x, R0):
        a = x[3:6]
        t = np.linalg.norm(a)
        R = (S.rot(a / t, t) if t > 1e-9 else np.eye(3)) @ R0
        T = np.eye(4)
        T[:3, :3], T[:3, 3] = R, x[:3] - R @ self.palm   # x[:3] = palm point in object space
        return T

    def verts(self, x, R0, idx=None):
        T = self.place(x, R0)
        M = T @ S.pose_matrices(self.fr, self.split(x))
        idx = slice(None) if idx is None else idx
        return S.skin(self.V[idx], self.W[idx], M)


STARTS = [(0, 0, 0, 0), (.30, 0, 0, .006), (-.30, 0, 0, .006), (0, .28, 0, .004), (0, -.28, 0, .004),
          (0, 0, .30, .004), (0, 0, -.30, .004), (.2, .2, .15, .014), (-.2, -.2, -.15, .014), (0, 0, 0, .020)]


def solve(hand, field, spec, starts=None):
    """spec: palm (3), f (finger dir), n (palm normal), rest {digit: 5 dof}, contact {key: weight},
    target {digit: (point, weight)}, loose (wrist freedom), rise (least upward slope of the hand axis),
    knit (how strongly neighbouring fingers must match). `starts` limits the search to some of STARTS."""
    n = nrm(np.array(spec['n'], float))
    f = np.array(spec['f'], float)
    f = nrm(f - n * (f @ n))
    a = np.cross(n, f)                                   # matches hand.axes handedness
    if np.linalg.det(np.stack([f, a, n], 1)) * np.linalg.det(hand.axes) < 0:
        a = -a
    R0 = np.stack([f, a, n], 1) @ np.linalg.inv(hand.axes)
    rest = np.concatenate([spec['rest'][d] for d in DIGITS]).astype(float)
    lo = np.concatenate([[-1] * 3, [-.7] * 3] + [LIMIT[d][0] for d in DIGITS])
    hi = np.concatenate([[1] * 3, [.7] * 3] + [LIMIT[d][1] for d in DIGITS])
    x = np.concatenate([spec['palm'], [0, 0, 0], np.clip(rest, lo[6:] + .1, hi[6:] - .1)])
    if 'web' in spec.get('target', {}):                  # seat the saddle first; the palm follows from it
        x[:3] = spec['target']['web'][0] - R0 @ (hand.V[hand.patch['web']].mean(0) - hand.palm)
    palm0 = x[:3].copy()
    contact = [(hand.patch[k], w) for k, w in spec['contact'].items() if k in hand.patch]
    keys = np.concatenate([hand.sub] + [p for p, _ in contact])
    cuts = np.cumsum([len(hand.sub)] + [len(p) for p, _ in contact])
    tips = {d: hand.patch[(d, 2) if d in DIGITS else d] for d in spec.get('target', {})}
    sig = np.tile([26, 14, 10, 26, 22], 5).astype(float)
    sig[:5] = (22, 20, 20, 22, 24)
    loose = spec.get('loose', 1.)

    def fun(x, hard, touch):
        V = hand.verts(x, R0, keys)
        s = field(V)
        skin = np.where(palmar, oneway(V[:cuts[0]]), np.where(thumb, cross(V[:cuts[0]]), s[:cuts[0]]))
        r = [hard * 420 * np.minimum(skin + hand.squash, 0)]
        for i, (_, w) in enumerate(contact):
            q = s[cuts[i]:cuts[i + 1]]
            k = np.exp(-(q - q.min()) / .0018)
            m = (q * k).sum() / k.sum() + hand.squash * .5   # softest-touching point of the patch
            r.append([touch * w * 95 * m / (1 + abs(m) / .02)])
        for d, (p, w) in spec.get('target', {}).items():
            e = 130 * w * (hand.verts(x, R0, tips[d]).mean(0) - p)
            r.append(e if d == 'Index' else e / (1 + touch * np.linalg.norm(e) / 1.2))   # seats guide, contact decides
        r.append((x[6:] - rest) / sig * .16)
        r.append((x[:3] - palm0) / (.030 * loose) * .16)
        r.append(x[3:6] / (.38 * loose) * .16)
        if 'rise' in spec:                               # keeps the wrist below the object, in line with a forearm from below
            t = np.linalg.norm(x[3:6])
            axis = (S.rot(x[3:6] / t, t) if t > 1e-9 else np.eye(3)) @ f
            r.append([7 * min(axis[1] - spec['rise'], 0)])
        if 'wrist_z' in spec:                            # keeps the wrist behind mid-body without pulling palm heel off the surface
            wz = (hand.place(x, R0) @ np.append(hand.wrist, 1.))[2]
            r.append([120 * min(wz - spec['wrist_z'], 0)])
        # neighbouring fingers bend together
        fl = x[6:].reshape(5, 5)[1:, [0, 3, 4]]
        lone = spec.get('lone', ('Index',))
        pair = [i for i in range(3) if DIGITS[i + 1] not in lone and DIGITS[i + 2] not in lone]
        r.append(((fl[pair][:] - fl[[i + 1 for i in pair]]) / 40 * .16 * spec.get('knit', 1.)).ravel())
        # DIP follows PIP
        r.append((x[6:].reshape(5, 5)[1:, 4] - .58 * x[6:].reshape(5, 5)[1:, 3]) / 26 * .16)
        return np.concatenate([np.ravel(q) for q in r])

    palmar = hand.W[hand.sub, 0] > .6
    thumb = hand.W[hand.sub, 2] + hand.W[hand.sub, 3] > .6
    oneway = field.swept(n)
    # with a thumb seat given, the thumb may only leave on that side of the object
    cross = field.swept(nrm(-spec['side'])) if 'side' in spec else field

    scale = np.concatenate([[.01] * 3, [.15] * 3, [12.] * 25])
    def descend(x, plan):
        for hard, touch, it in plan:
            q = least_squares(fun, np.clip(x, lo + 1e-6, hi - 1e-6), bounds=(lo, hi), x_scale=scale, args=(hard, touch),
                              max_nfev=it, diff_step=1e-4, method='trf')
            x = q.x
        return float(q.cost), x

    # landmarks first with collision nearly off, then close and harden; scout every start, finish the best two
    first = ((.02, .1, 8),) if 'target' in spec else ()
    scout = []
    for *tilt, back in starts or STARTS:
        y = x.copy()
        y[3:6], y[:3] = tilt, palm0 - n * back
        scout.append(descend(y, (*first, (.12, .5, 6), (.6, 1., 7), (1.8, 1., 7))))
    scout.sort(key=lambda q: q[0])
    cost, x = min((descend(y, ((1.8, 1., 32),)) for _, y in scout[:2]), key=lambda q: q[0])
    V = hand.verts(x, R0)
    s = field(V)
    rep = dict(sink=float(-min(0, s.min()) * 1000), touch={str(k): round(float(s[p].min() * 1000), 1) for k, p in
                                                           ((k, hand.patch[k]) for k in spec['contact'] if k in hand.patch)})
    for d, (p, _) in spec.get('target', {}).items():
        rep['miss ' + d] = round(float(np.linalg.norm(V[tips[d]].mean(0) - p) * 1000), 1)
    return dict(T=hand.place(x, R0), pose=hand.split(x), V=V, x=x, rep=rep, cost=cost)
