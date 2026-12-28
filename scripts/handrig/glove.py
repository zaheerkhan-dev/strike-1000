"""Refit a glove onto the bare hand and hand it the same finger joints.

The fabric shell is mapped onto an offset of the hand (each finger through its
own cylindrical frame, then the palm relaxed between them; topology and UVs
untouched), so every glove shares the hand's silhouette, joints and weights at
a known thickness. Hard parts (knuckle guard,
finger inserts, strap) stay rigid: each follows the shell as one piece and
binds to a single bone, so molded armor can never stretch or float.
"""
import numpy as np
from scipy.sparse import diags
from scipy.sparse.csgraph import connected_components, dijkstra
from scipy.spatial import cKDTree
from joints import DIGITS, FREE, find_tips, graph, nrm, slice_centre, vertex_normals

THICKNESS = .0019
# geodesic tip-to-web length of each digit on the source glove shell (m)
GLOVE_FREE = {'Thumb': .064, 'Index': .076, 'Middle': .080, 'Ring': .074, 'Pinky': .054}


def align(a, b):
    """Smallest rotation taking unit a onto unit b."""
    v, c = np.cross(a, b), a @ b
    K = np.array([[0, -v[2], v[1]], [v[2], 0, -v[0]], [-v[1], v[0], 0]])
    return np.eye(3) + K + K @ K / (1 + c)


def closest(P, V, F, tree, k=12):
    """Closest surface points on (V, F): candidate faces around the k nearest vertices."""
    vf = [[] for _ in V]
    for i, f in enumerate(F):
        for a in f:
            vf[a].append(i)
    _, nn = tree.query(P, k=k)
    face, bary, point = np.zeros(len(P), int), np.zeros((len(P), 3)), np.zeros_like(P)
    for i, p in enumerate(P):
        fs = np.unique(np.concatenate([vf[a] for a in nn[i]]))
        T = V[F[fs]]
        b = tri_bary(p, T)
        q = np.einsum('ij,ijk->ik', b, T)
        j = np.argmin(((q - p) ** 2).sum(1))
        face[i], bary[i], point[i] = fs[j], b[j], q[j]
    return face, bary, point


def tri_bary(p, T):
    a, b, c = T[:, 0], T[:, 1], T[:, 2]
    ab, ac, ap = b - a, c - a, p - a
    d1, d2 = (ab * ap).sum(1), (ac * ap).sum(1)
    d00, d01, d11 = (ab * ab).sum(1), (ab * ac).sum(1), (ac * ac).sum(1)
    den = np.maximum(d00 * d11 - d01 * d01, 1e-18)
    v, w = (d11 * d1 - d01 * d2) / den, (d00 * d2 - d01 * d1) / den
    best = np.stack([1 - v - w, v, w], 1)
    out = (best < 0).any(1)
    if out.any():
        cand = []
        for x, y, i, j in ((a, b, 0, 1), (b, c, 1, 2), (c, a, 2, 0)):
            e = y - x
            t = np.clip(((p - x) * e).sum(1) / np.maximum((e * e).sum(1), 1e-18), 0, 1)
            z = np.zeros((len(T), 3))
            z[:, i], z[:, j] = 1 - t, t
            cand.append(z)
        cand = np.array(cand)
        q = np.einsum('sij,ijk->sik', cand, T)
        s = np.argmin(((q - p) ** 2).sum(2), 0)
        best[out] = cand[s, np.arange(len(T))][out]
    return best


def ray_hit(o, d, T):
    """Farthest hit distance of one ray against triangles (n, 3, 3), or nan."""
    e1, e2 = T[:, 1] - T[:, 0], T[:, 2] - T[:, 0]
    h = np.cross(d, e2)
    a = (e1 * h).sum(1)
    ok = np.abs(a) > 1e-14
    f = np.where(ok, 1 / np.where(ok, a, 1), 0)
    s = o - T[:, 0]
    u = f * (s * h).sum(1)
    q = np.cross(s, e1)
    v = f * (q @ d)
    t = f * (e2 * q).sum(1)
    k = ok & (u >= -1e-6) & (v >= -1e-6) & (u + v <= 1 + 1e-6) & (t > 1e-6)
    return t[k].min() if k.any() else np.nan


def centreline(V, F, d, free):
    s = np.arange(.010, free, .002)
    c = np.array([slice_centre(V, F, d, x) for x in s])
    for _ in range(4):
        c[1:-1] = (c[:-2] + 2 * c[1:-1] + c[2:]) / 4
    return s, c


def refit(X, T, V, F, hand):
    A = graph(X, T)
    _, comp = connected_components(A, False)
    shell = comp == np.bincount(comp).argmax()
    sid = np.where(shell)[0]
    back = -np.ones(len(X), int)
    back[sid] = np.arange(len(sid))
    S, ST = X[sid].copy(), back[T[shell[T].all(1)]]
    sA = graph(S, ST)
    sG = dijkstra(sA, False)
    tips = find_tips(S, np.where(np.isinf(sG), 9, sG), sG[S[:, 1] > .995].min(0))

    base = V.copy()                                    # soften nails and tendons before offsetting
    adj = hand['A'].copy()
    adj.data[:] = 1
    adj = diags(1 / np.asarray(adj.sum(1)).ravel()) @ adj
    for i in range(40):
        base = base + (.5 if i % 2 == 0 else -.52) * (adj @ base - base)
    off = base + vertex_normals(base, F) * THICKNESS
    offN = vertex_normals(off, F)

    # 1. digits: cylindrical (fraction along, direction around) correspondence
    cuff = [np.where(comp == c)[0] for c in np.unique(comp)]
    cuff = [k for k in cuff if len(k) < len(sid) and X[k, 1].mean() > .985]
    dc = cKDTree(X[np.concatenate(cuff)]).query(S)[0]
    under = (dc < .0035) | (S[:, 1] > .995)            # tucked inside the cuff: stays put
    gcuff = sG[under].min(0)
    Y, fixed = S.copy(), under.copy()
    for d in DIGITS:
        gs, gh = sG[tips[d]], hand['G'][hand['tips'][d]]
        Ls = GLOVE_FREE[d]
        Lh = FREE[d]
        ss, sc = centreline(S, ST, gs, Ls)
        hs, hc = centreline(V, F, gh, Lh)
        at = lambda s, c, x: np.array([np.interp(x, s, c[:, k]) for k in range(3)])
        tri = off[F[(gh[F] < Lh + .02).all(1)]]
        for i in np.where(gs < Ls - .003)[0]:
            t = max(gs[i], ss[0])
            u = hs[0] + (t - ss[0]) / (Ls - ss[0]) * (Lh - hs[0])
            o, q = at(ss, sc, t), at(hs, hc, u)
            ta = nrm(at(ss, sc, t + .006) - at(ss, sc, t - .006))
            tb = nrm(at(hs, hc, u + .006) - at(hs, hc, u - .006))
            ray = align(ta, tb) @ nrm(S[i] - o)
            if gs[i] > ss[0] + .002:                   # past the tip cap stay in the slice plane
                ray = nrm(ray - tb * (ray @ tb) * .9)
            h = ray_hit(q, ray, tri)
            if np.isfinite(h):
                Y[i], fixed[i] = q + ray * h, True

    # 2. palm and back: relax between the solved digits and the cuff, on the surface
    W = sA.copy()
    W.data = 1 / np.maximum(W.data, .002)
    P = diags(1 / np.asarray(W.sum(1)).ravel()) @ W
    disp = np.zeros_like(Y)
    disp[fixed] = Y[fixed] - S[fixed]
    for _ in range(400):
        disp = np.where(fixed[:, None], disp, P @ disp)
    Y = S + disp
    U = sA.copy()
    U.data[:] = 1
    U = diags(1 / np.asarray(U.sum(1)).ravel()) @ U
    palm = np.where(~fixed)[0]
    pool = np.where(np.min([hand['G'][hand['tips'][d]] - FREE[d] for d in DIGITS], 0) > -.010)[0]
    tr = cKDTree(off[pool])
    web = np.min([sG[tips[d]] - GLOVE_FREE[d] for d in DIGITS], 0)[palm]
    reach = (.004 + .006 * np.clip(web / .030, 0, 1))[:, None]   # fabric bridges tendons, hugs the webs
    for it in range(120):
        Y[palm] += .6 * ((U @ Y)[palm] - Y[palm])
        N = vertex_normals(Y, ST)[palm]
        dist, nn = tr.query(Y[palm], k=48)
        dot = np.einsum('ik,ijk->ij', N, offN[pool][nn])
        w = np.exp(-(dist / reach) ** 2) * np.clip(dot, 0, 1) ** 2 + 1e-9
        w /= w.sum(1, keepdims=True)
        n = np.einsum('ij,ijk->ik', w, offN[pool][nn])
        p = np.einsum('ij,ijk->ik', w, off[pool][nn])
        n /= np.linalg.norm(n, axis=1, keepdims=True) + 1e-9
        fade = np.clip(gcuff[palm] / .022, 0, 1)[:, None] ** 2
        Y[palm] += n * ((p - Y[palm]) * n).sum(1, keepdims=True) * fade
    for i in range(12):                                # fair the seams between the solves
        step = (U @ Y - Y) * (.5 if i % 2 == 0 else -.52)
        Y[~under] += step[~under]
    cap = sG[tips['Thumb']] < .012                     # round off the thumb's flat nail edge
    for _ in range(5):
        Y[cap] += .5 * (U @ Y - Y)[cap]
    out = X.copy()
    out[sid] = Y
    # 3. hard parts. The knuckle guard follows the back of the hand as one rigid piece;
    #    each finger insert is laid along a single phalanx so it never crosses a joint.
    tr, N = cKDTree(S), vertex_normals(Y, ST)
    parts, inserts = [], []
    for c in np.unique(comp):
        k = np.where(comp == c)[0]
        if shell[k[0]]:
            continue
        if X[k, 1].mean() > .985:                      # cuff / strap
            parts.append((k, 0))
            continue
        _, nn = tr.query(X[k], k=6)
        nn = np.unique(nn)
        if len(k) > 100:
            a, b = S[nn], Y[nn]
            U, _, Vt = np.linalg.svd((a - a.mean(0)).T @ (b - b.mean(0)))
            R = Vt.T @ np.diag([1, 1, np.sign(np.linalg.det(Vt.T @ U.T))]) @ U.T
            out[k] = (X[k] - a.mean(0)) @ R.T + b.mean(0)
            n = nrm(N[nn].mean(0))
            # Keep full stitched pocket footprint (no lateral shrink seam), restore Astra's true anatomical
            # MCP knuckle placement (+9.4mm forward along wrist->MCP), and keep a sleek low-profile dome.
            mcps = np.mean([hand['joints'][d][0] for d in DIGITS[1:]], axis=0)
            wrist_pt = np.array([.5206, 1.0058, -.114])
            hand_dir = nrm(mcps - wrist_pt)
            out[k] = out[k] + hand_dir * .0094
            ctr = out[k].mean(0)
            rel = out[k] - ctr
            h_n = rel @ n
            tan = rel - np.outer(h_n, n)
            out[k] = ctr + tan + np.outer(h_n * 0.58, n)
            _, q = cKDTree(Y).query(out[k])
            out[k] -= n * (np.percentile(((out[k] - Y[q]) * n).sum(1), 15) + .0006)
            parts.append((k, 0))
            continue
        inserts.append((k, nn))
    reach = {id(k): [sG[tips[d]][nn].mean() for d in DIGITS] for k, nn in inserts}
    for k, nn in inserts:
        gd = reach[id(k)]
        i = int(np.argmin(gd))
        d = DIGITS[i]
        mates = [g[i] for g in reach.values() if int(np.argmin(g)) == i]
        seg = 0 if gd[i] == max(mates) else 1          # farther from the tip = proximal phalanx
        J, fr = hand['joints'][d], hand['frames'][d]
        m = fr[seg]
        L = np.linalg.norm(J[seg + 1] - J[seg])
        lo, hi = (.50 * L, .88 * L) if seg == 0 else (.17 * L, .86 * L)
        # source-local coordinates: along, across, height above the old shell
        cen = X[k] - X[k].mean(0)
        ax = np.linalg.svd(cen)[2][0]
        ax = ax if ax @ m[:3, 1] > 0 else -ax
        t = cen @ ax
        t = (t - t.min()) / np.ptp(t)
        _, q = tr.query(X[k])
        sn = nrm(vertex_normals(S, ST)[nn].mean(0))
        h = ((X[k] - S[q]) * sn).sum(1)
        h = (h - h.min()) / np.ptp(h) * .0021 - .0005
        side = cen @ nrm(np.cross(ax, sn))
        side = side - (side.max() + side.min()) / 2
        if nrm(np.cross(ax, sn)) @ m[:3, 0] < 0:
            side = -side
        o = m[:3, 3] + np.outer(lo + t * (hi - lo), m[:3, 1])
        ang = side * .92 / .0105
        ray = -np.outer(np.cos(ang), m[:3, 2]) + np.outer(np.sin(ang), m[:3, 0])
        r = np.array([ray_hit(p, q, Y[ST]) for p, q in zip(o, ray)])
        B = np.stack([np.ones_like(t), t, t * t, ang, ang * ang], 1)   # seat on a fair patch of the finger
        ok = np.isfinite(r) & (r < .014)
        r = B @ np.linalg.lstsq(B[ok], r[ok], rcond=None)[0]
        out[k] = o + ray * (r + h)[:, None]
        parts.append((k, 1 + 3 * i + seg))
    return out, sid, parts, ST


def glove_weights(out, sid, parts, V, F, Wh):
    """Fabric copies the hand's weights at its closest point; each hard part binds to one bone."""
    W = np.zeros((len(out), Wh.shape[1]))
    f, b, _ = closest(out[sid], V, F, cKDTree(V))
    W[sid] = np.einsum('ij,ijk->ik', b, Wh[F[f]])
    for k, bone in parts:
        W[k, bone] = 1
    return W / W.sum(1, keepdims=True)
