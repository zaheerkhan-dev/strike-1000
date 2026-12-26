"""Finger skin weights solved on the hand surface, plus numpy skinning.

Each digit gets a membership field from a harmonic solve on the surface graph
(1 on the free finger, 0 past the knuckle), so webs and the thenar mass share
load smoothly. Inside a digit the field is split across the joints with a
narrow ramp on the joint bisector plane, which keeps knuckles crisp.
"""
import numpy as np
from scipy.sparse import diags
from scipy.sparse.linalg import spsolve
from joints import DIGITS, FREE, nrm

# (geodesic from tip) fully digit below lo, fully palm above hi (m)
SPAN = {'Thumb': (.050, .112), 'Index': (.069, .110), 'Middle': (.074, .114),
        'Ring': (.067, .104), 'Pinky': (.046, .080)}


def smooth(x):
    x = np.clip(x, 0, 1)
    return x * x * (3 - 2 * x)


def harmonic(A, fixed, value):
    W = A.copy()
    W.data = 1 / np.maximum(W.data, 1e-4)
    L = diags(np.asarray(W.sum(1)).ravel()) - W
    free = ~fixed
    x = value.astype(float).copy()
    x[free] = spsolve(L[free][:, free].tocsc(), -L[free][:, fixed] @ value[fixed])
    return x


def hand_weights(V, r):
    """(n, 16) weights: column 0 = hand, 1.. = digit joints in DIGITS order."""
    n = len(V)
    member = np.zeros((n, 5))
    for i, d in enumerate(DIGITS):
        g = r['G'][r['tips'][d]]
        lo, hi = SPAN[d]
        one, zero = g < lo, g > hi
        for o in DIGITS:                       # never leak onto a neighbouring free finger
            if o != d:
                zero |= r['G'][r['tips'][o]] < FREE[o] - .003
        zero &= ~one
        m = harmonic(r['A'], one | zero, one.astype(float))
        member[:, i] = smooth(m)
    total = member.sum(1)
    k = total > 1
    member[k] /= total[k, None]
    W = np.zeros((n, 16))
    W[:, 0] = 1 - member.sum(1)
    for i, d in enumerate(DIGITS):
        J = r['joints'][d]
        rad = {'Thumb': .0095, 'Index': .0088, 'Middle': .0090, 'Ring': .0078, 'Pinky': .0066}[d]
        s = []
        for k in (1, 2):
            t = nrm(nrm(J[k] - J[k - 1]) + nrm(J[k + 1] - J[k]))   # bisector-plane normal
            s.append(smooth(((V - J[k]) @ t) / (rad * 1.5) + .5))
        b, c = s[0], np.minimum(s[0], s[1])
        m = member[:, i]
        W[:, 1 + 3 * i] = m * (1 - b)
        W[:, 2 + 3 * i] = m * (b - c)
        W[:, 3 + 3 * i] = m * c
    return W / W.sum(1, keepdims=True)


def rot(axis, a):
    c, s = np.cos(a), np.sin(a)
    x, y, z = axis
    return np.array([[c + x * x * (1 - c), x * y * (1 - c) - z * s, x * z * (1 - c) + y * s],
                     [y * x * (1 - c) + z * s, c + y * y * (1 - c), y * z * (1 - c) - x * s],
                     [z * x * (1 - c) - y * s, z * y * (1 - c) + x * s, c + z * z * (1 - c)]])


def local_rot(flex, twist=0., spread=0.):
    """Intrinsic spread(Z) -> flex(X) -> twist(Y), degrees."""
    f, t, s = np.radians([flex, twist, spread])
    return rot((0, 0, 1), s) @ rot((1, 0, 0), f) @ rot((0, 1, 0), t)


def pose_matrices(fr, pose):
    """Skinning matrices (16) in bind-hand space. pose[digit] = [[flex,twist,spread], flex, flex]."""
    out = [np.eye(4)]
    for d in DIGITS:
        parent_bind, parent = np.eye(4), np.eye(4)
        for k in range(3):
            v = pose[d][k]
            v = v if isinstance(v, (list, tuple, np.ndarray)) else (v,)
            m = np.eye(4)
            m[:3, :3] = local_rot(*v)
            world = parent @ np.linalg.inv(parent_bind) @ fr[d][k] @ m
            out.append(world @ np.linalg.inv(fr[d][k]))
            parent_bind, parent = fr[d][k], world
    return np.array(out)


def skin(V, W, M):
    h = np.concatenate([V, np.ones((len(V), 1))], 1)
    return np.einsum('vb,bij,vj->vi', W, M, h)[:, :3]
