"""Anatomical finger-joint fit for the STRIKE 1000 operator hands.

Slices every digit of `Body_Hands` along geodesic distance from its fingertip,
then places DIP / PIP / MCP (IP / MCP / CMC on the thumb) at adult phalanx
proportions along that medial curve. All output is right-hand, bind-pose metres;
the left hand is an exact mirror (the source mesh is symmetric to 0.0 mm).

Bone frame convention, identical on every joint of both hands:
    +X  flexion axis   (positive angle curls toward the palm)
    +Y  along the bone, toward the fingertip
    +Z  X x Y
Mirroring maps a pose (flex, twist, spread) to (flex, -twist, -spread).
"""
import numpy as np
from scipy.sparse import coo_matrix
from scipy.sparse.csgraph import dijkstra

DIGITS = ('Thumb', 'Index', 'Middle', 'Ring', 'Pinky')
# proximal, middle, distal phalanx + pulp (mm); thumb = metacarpal, proximal, distal + pulp
PHALANX = {
    'Thumb': (46.2, 31.6, 21.7, 4.0),
    'Index': (39.8, 22.4, 15.8, 3.8),
    'Middle': (44.6, 26.3, 17.4, 3.8),
    'Ring': (41.4, 25.6, 17.3, 3.9),
    'Pinky': (32.7, 18.1, 15.9, 3.6),
}
# geodesic length from fingertip to the finger web measured on the mesh (m)
FREE = {'Thumb': .060, 'Index': .070, 'Middle': .075, 'Ring': .068, 'Pinky': .048}

TRAPEZIUM = np.array([.5245, .9860, -.1330])   # radial-palmar wrist, bind pose


def nrm(v):
    return v / np.linalg.norm(v)


def right_hand(P, I):
    """Weld the glTF vertices and return the right-hand surface + remap."""
    u, inv = np.unique(P.round(6), axis=0, return_inverse=True)
    inv = inv.ravel()
    keep = u[:, 0] > 0
    m = -np.ones(len(u), int)
    m[keep] = np.arange(keep.sum())
    F = inv[I]
    return u[keep].astype(np.float64), m[F[keep[F].all(1)]], m[inv]


def graph(V, F):
    E = np.concatenate([F[:, [0, 1]], F[:, [1, 2]], F[:, [2, 0]]])
    d = np.linalg.norm(V[E[:, 0]] - V[E[:, 1]], axis=1)
    A = coo_matrix((d, (E[:, 0], E[:, 1])), shape=(len(V),) * 2).tocsr()
    return A.maximum(A.T)


def find_tips(V, G, D):
    out = [i for i in np.argsort(-D) if D[i] > .08 and D[i] >= D[G[i] < .02].max()]
    spread = lambda i: np.ptp(V[G[i] < .022], axis=0).prod()   # a real tip has the most compact patch
    out = sorted(out, key=spread)[:5]
    assert len(out) == 5, out
    thumb = min(out, key=lambda i: V[i, 0])           # thumb sits on the palm (-X) side
    rest = sorted((i for i in out if i != thumb), key=lambda i: V[i, 2])  # index is most forward
    return dict(zip(DIGITS, [thumb] + rest))


def slice_centre(V, F, d, s):
    pts = []
    for a, b in ((0, 1), (1, 2), (2, 0)):
        x, y = d[F[:, a]], d[F[:, b]]
        k = (x - s) * (y - s) < 0
        t = ((s - x[k]) / (y[k] - x[k]))[:, None]
        pts.append(V[F[k, a]] * (1 - t) + V[F[k, b]] * t)
    return np.concatenate(pts).mean(0)


def fit(V, F):
    A = graph(V, F)
    G = dijkstra(A, False)
    D = G[V[:, 1] > 1.0].min(0)
    tips = find_tips(V, G, D)
    curve = {n: (np.arange(.006, FREE[n], .002),) for n in DIGITS}
    joints = {}
    N = vertex_normals(V, F)
    for n in DIGITS:
        s = curve[n][0]
        c = np.array([slice_centre(V, F, G[tips[n]], x) for x in s])
        for _ in range(3):                             # light smoothing, ends pinned
            c[1:-1] = (c[:-2] + 2 * c[1:-1] + c[2:]) / 4
        curve[n] = (s, c)
        at = lambda x: np.array([np.interp(x, s, c[:, k]) for k in range(3)])
        a, b, e, p = PHALANX[n]
        free = (b + e + p) if n == 'Thumb' else .5 * a + b + e + p
        k = FREE[n] / free
        j3, j2 = at((e + p) * k), at(min((b + e + p) * k, s[-1]))
        if n == 'Thumb':
            j1 = j2 + nrm(TRAPEZIUM - j2) * a * k
        else:
            j1 = j2 + nrm(at(s[-1]) - j2) * a * k
        joints[n] = [j1, j2, j3, V[tips[n]] * .8 + c[0] * .2]
    # MCP depth: sit each knuckle centre 9.5 mm under the dorsal skin
    for n in DIGITS[1:]:
        j = joints[n][0]
        across = nrm(joints['Pinky'][0] - joints['Index'][0])
        along = nrm(joints[n][1] - j)
        dorsal = nrm(np.cross(across, along))
        if dorsal[0] < 0:
            dorsal = -dorsal
        r = V - j
        lat = np.linalg.norm(r - np.outer(r @ dorsal, dorsal), axis=1)
        top = (r @ dorsal)[(lat < .006)].max()
        joints[n][0] = j + dorsal * (top - .0095)
    return dict(tips=tips, joints=joints, curve=curve, G=G, N=N, A=A)


def vertex_normals(V, F):
    fn = np.cross(V[F[:, 1]] - V[F[:, 0]], V[F[:, 2]] - V[F[:, 0]])
    N = np.zeros_like(V)
    for k in range(3):
        np.add.at(N, F[:, k], fn)
    return N / np.linalg.norm(N, axis=1, keepdims=True)


def frames(joints, V, N, tips, G):
    """4x4 bind matrices for joints 1..3 of each digit."""
    out = {}
    across = nrm(joints['Index'][0] - joints['Pinky'][0])
    for n in DIGITS:
        J = joints[n]
        if n == 'Thumb':
            # nail plate = flattest patch on the distal phalanx; flexion axis is
            # perpendicular to both the nail normal and the bone
            near = G[tips[n]] < .017
            y = nrm(J[3] - J[2])
            cand = np.where(near)[0]
            side = [i for i in cand if abs(N[i] @ y) < .5]
            score = [(N[side] @ N[i] > .985).sum() for i in side]
            nail = nrm(N[side][(N[side] @ N[side[int(np.argmax(score))]]) > .97].mean(0))
            axis = nrm(np.cross(nail, y))               # +rot moves the tip away from the nail
        else:
            C = np.array(J)
            _, _, vt = np.linalg.svd(C - C.mean(0))
            axis = vt[2]
            if axis @ across < 0:
                axis = -axis
            axis = nrm(.55 * axis + .45 * across)       # damp slicing noise toward the knuckle line
            y = nrm(J[1] - J[0])
        fr = []
        for k in range(3):
            y = nrm(J[k + 1] - J[k])
            x = nrm(axis - y * (axis @ y))
            m = np.eye(4)
            m[:3, 0], m[:3, 1], m[:3, 2], m[:3, 3] = x, y, np.cross(x, y), J[k]
            fr.append(m)
        out[n] = fr
    # positive rotation must curl: verify against the palm side
    for n in DIGITS[1:]:
        m = out[n][0]
        tip = joints[n][3] - joints[n][0]
        moved = np.cross(m[:3, 0], tip)
        if moved[0] > 0:                                # palm faces -X on the right hand
            for f in out[n]:
                f[:3, 0] *= -1
                f[:3, 2] *= -1
    return out


def mirror(m):
    M = np.diag([-1., 1, 1, 1])
    r = M @ m
    r[:3, 0] *= -1
    return r
