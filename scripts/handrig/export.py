"""Build the 51-bone operator assets.  python scripts/handrig/export.py

Input is the 19-bone generation at SOURCE_COMMIT, so the step is repeatable.

Joint order is a contract (validated by scripts/validate-assets.mjs):
    0..18  core body            every slot
    19,20  L/R ForeArmTwist     slots that cover the forearm
    21..35 left fingers         gloves and bare hands
    36..50 right fingers
A slot may export any prefix of that list and binds straight to the shared
skeleton at runtime.
"""
import subprocess
import sys
from pathlib import Path
import numpy as np
from scipy.spatial import cKDTree

sys.path.insert(0, str(Path(__file__).parent))
import glove as GL                                      # noqa: E402
import joints as J                                      # noqa: E402
import skin as S                                        # noqa: E402
from glb import Glb                                     # noqa: E402

ROOT = Path(__file__).resolve().parents[2]
CHARS = 'public/models/characters/'
SOURCE_COMMIT = 'e0b57ab'
L_FORE, R_FORE, L_HAND, R_HAND = 11, 17, 12, 18
TWIST = {'Left': 19, 'Right': 20}
FIRST = {'Left': 21, 'Right': 36}


def source(name):
    return Glb(subprocess.check_output(['git', 'show', f'{SOURCE_COMMIT}:{CHARS}{name}.glb'], cwd=ROOT))


def dense(g, p):
    j, w = g.acc(p['attributes']['JOINTS_0']).astype(int), g.acc(p['attributes']['WEIGHTS_0'])
    W = np.zeros((len(j), 51))
    np.add.at(W, (np.arange(len(j))[:, None], j), w)
    return W / W.sum(1, keepdims=True)


def store(g, p, W):
    k = np.argsort(-W, 1)[:, :4]
    w = np.take_along_axis(W, k, 1)
    w[w < .004] = 0
    w /= w.sum(1, keepdims=True)
    k[w == 0] = 0
    g.put(p['attributes']['JOINTS_0'], k.astype(np.uint8))
    g.put(p['attributes']['WEIGHTS_0'], w.astype(np.float32))


def twist(W, P, bind):
    """Hand part of the forearm's load to the twist bone, ramping elbow -> wrist."""
    for side, f, h in (('Left', L_FORE, L_HAND), ('Right', R_FORE, R_HAND)):
        a, b = bind[f][:3, 3], bind[h][:3, 3]
        t = np.clip(((P - a) @ (b - a)) / ((b - a) @ (b - a)), 0, 1)
        k = np.clip((t - .12) / .80, 0, 1)
        W[:, TWIST[side]] += W[:, f] * k
        W[:, f] *= 1 - k


def extend_skin(g, bind, fr, count):
    """Append bones 19..count-1 as nodes + inverse binds."""
    s, N = g.j['skins'][0], g.j['nodes']
    ibm = list(g.acc(s['inverseBindMatrices']).reshape(-1, 4, 4).transpose(0, 2, 1).astype(np.float64))
    core = list(s['joints'])

    def add(name, parent, pw, world):
        loc = np.linalg.inv(pw) @ world
        N.append({'name': name, 'translation': loc[:3, 3].tolist(), 'rotation': quat(loc[:3, :3])})
        N[parent].setdefault('children', []).append(len(N) - 1)
        s['joints'].append(len(N) - 1)
        ibm.append(np.linalg.inv(world))
        return len(N) - 1

    for side, f, h in (('Left', L_FORE, L_HAND), ('Right', R_FORE, R_HAND)):
        w = bind[f].copy()
        w[:3, 3] = (bind[f][:3, 3] + bind[h][:3, 3]) / 2
        add(side + 'ForeArmTwist', core[f], bind[f], w)
    if count == 51:
        for side, h in (('Left', L_HAND), ('Right', R_HAND)):
            for d in J.DIGITS:
                parent, pw = core[h], bind[h]
                for k in range(3):
                    w = fr[d][k] if side == 'Right' else J.mirror(fr[d][k])
                    parent = add(f'{side}Hand{d}{k + 1}', parent, pw, w)
                    pw = w
    s['inverseBindMatrices'] = g.put(s['inverseBindMatrices'],
                                     np.array(ibm).transpose(0, 2, 1).reshape(-1, 16).astype(np.float32))


def quat(R):
    K = np.array([[R[0, 0] - R[1, 1] - R[2, 2], 0, 0, 0],
                  [R[0, 1] + R[1, 0], R[1, 1] - R[0, 0] - R[2, 2], 0, 0],
                  [R[0, 2] + R[2, 0], R[1, 2] + R[2, 1], R[2, 2] - R[0, 0] - R[1, 1], 0],
                  [R[2, 1] - R[1, 2], R[0, 2] - R[2, 0], R[1, 0] - R[0, 1], np.trace(R)]]) / 3
    q = np.linalg.eigh(K)[1][:, -1]                     # x y z w
    return (q if q[3] >= 0 else -q).tolist()


def closest(P, V, F):
    """Closest surface point per query: (point, triangle, barycentric)."""
    A, B, C = V[F[:, 0]], V[F[:, 1]], V[F[:, 2]]
    near = cKDTree((A + B + C) / 3).query(P, 24)[1]
    s = np.stack(np.meshgrid(np.arange(13), np.arange(13), indexing='ij'), -1).reshape(-1, 2) / 12
    s = s[s.sum(1) <= 1 + 1e-9]
    b = np.column_stack([1 - s.sum(1), s])
    pts = np.einsum('kb,ptbx->ptkx', b, np.stack([A, B, C], 1)[near]).reshape(len(P), -1, 3)
    m = np.linalg.norm(pts - P[:, None], axis=2).argmin(1)
    r = np.arange(len(P))
    return pts[r, m], near[r, m // len(b)], b[m % len(b)]


def cuff_skirt(g, hand, arm, axis, rings=(.0, .005, .010, .016), sink=.0005):
    """Run the bare hand's open wrist edge up under the forearm skin, so no bend can open the seam."""
    ph, pa = g.prim(hand), g.prim(arm)
    A = {k: g.acc(i) for k, i in ph['attributes'].items()}
    P, I = A['POSITION'].astype(float), g.acc(ph['indices']).reshape(-1, 3).astype(int)
    V, F = g.acc(pa['attributes']['POSITION']).astype(float), g.acc(pa['indices']).reshape(-1, 3).astype(int)
    VN, VW = g.acc(pa['attributes']['NORMAL']).astype(float), dense(g, pa)
    HW = dense(g, ph)
    e = rim(g, ph)
    v, local = np.unique(e, return_inverse=True)
    local, n = local.reshape(-1, 2), len(v)
    base, W, tri = len(P), [HW], []
    for k, h in enumerate(rings):
        up = np.array([axis[P[i, 0] > 0] for i in v])
        q, t, b = closest(P[v] + up * h, V, F)
        nn = J.nrm(np.einsum('nk,nkx->nx', b, VN[F[t]]))
        A['POSITION'] = np.concatenate([A['POSITION'], (P[v] if k == 0 else q - nn * sink).astype(np.float32)])
        A['NORMAL'] = np.concatenate([A['NORMAL'], (A['NORMAL'][v] if k == 0 else nn).astype(np.float32)])
        W.append(HW[v] if k == 0 else np.einsum('nk,nkx->nx', b, VW[F[t]]))
        if k:
            a, c = base + (k - 1) * n, base + k * n
            tri += [np.column_stack([a + local[:, 1], a + local[:, 0], c + local[:, 0]]),
                    np.column_stack([a + local[:, 1], c + local[:, 0], c + local[:, 1]])]
    for k in A:
        if k in ('POSITION', 'NORMAL', 'JOINTS_0', 'WEIGHTS_0'):
            continue
        A[k] = np.concatenate([A[k]] + [A[k][v]] * len(rings))
    for k in A:
        g.put(ph['attributes'][k], A[k])
    I = np.concatenate([I, *tri])
    g.put(ph['indices'], I.astype(np.uint16 if len(A['POSITION']) < 65536 else np.uint32).reshape(-1, 1))
    store(g, ph, np.concatenate(W))


def rim(g, prim):
    """Open edges of a primitive as (vertex, vertex) index pairs."""
    P, I = g.acc(prim['attributes']['POSITION']), g.acc(prim['indices']).reshape(-1, 3).astype(int)
    w = np.unique(P.round(5), axis=0, return_inverse=True)[1].ravel()
    e = np.concatenate([I[:, [0, 1]], I[:, [1, 2]], I[:, [2, 0]]])
    _, inv, cnt = np.unique(np.sort(w[e], 1), axis=0, return_inverse=True, return_counts=True)
    return e[cnt[inv.ravel()] == 1]


def weld_cuff(g, arm, hand, reach=.010):
    """Pull the forearm's ragged wrist edge onto the hand's rim: same position, normal and weights."""
    pa, ph = g.prim(arm), g.prim(hand)
    A, H = pa['attributes'], ph['attributes']
    P, N, W = g.acc(A['POSITION']).astype(float), g.acc(A['NORMAL']).astype(float), dense(g, pa)
    HP, HN, HW = g.acc(H['POSITION']).astype(float), g.acc(H['NORMAL']).astype(float), dense(g, ph)
    e = rim(g, ph)
    a, d = HP[e[:, 0]], HP[e[:, 1]] - HP[e[:, 0]]
    edge = P[np.unique(rim(g, pa))]
    ids = np.where(cKDTree(edge).query(P)[0] < 1e-5)[0]                # rim vertices and their UV-split copies
    for i in ids:
        t = np.clip(((P[i] - a) * d).sum(1) / np.maximum((d * d).sum(1), 1e-12), 0, 1)
        q = a + d * t[:, None]
        m = np.linalg.norm(q - P[i], axis=1)
        k = m.argmin()
        if m[k] < reach:
            u, v, s = e[k, 0], e[k, 1], t[k]
            P[i], N[i], W[i] = q[k], J.nrm(HN[u] * (1 - s) + HN[v] * s), HW[u] * (1 - s) + HW[v] * s
    g.put(A['POSITION'], P.astype(np.float32))
    g.put(A['NORMAL'], N.astype(np.float32))
    store(g, pa, W)


def drop_morphs(g, name):
    m = g.j['meshes'][g.j['nodes'][g.node(name)]['mesh']]
    m.pop('weights', None)
    m.pop('extras', None)
    m['primitives'][0].pop('targets', None)


def shade(P, N0, T0, UV, I):
    """Normals (hard edges kept where the source had them) and MikkT-style tangents."""
    key = np.concatenate([P.round(5), (N0 * 8).round()], 1)
    _, g = np.unique(key, axis=0, return_inverse=True)
    g = g.ravel()
    e1, e2 = P[I[:, 1]] - P[I[:, 0]], P[I[:, 2]] - P[I[:, 0]]
    fn = np.cross(e1, e2)
    acc = np.zeros((g.max() + 1, 3))
    for k in range(3):
        np.add.at(acc, g[I[:, k]], fn)
    N = acc[g]
    ln = np.linalg.norm(N, axis=1, keepdims=True)
    N = np.where(ln > 1e-14, N / np.maximum(ln, 1e-14), N0)
    d1, d2 = UV[I[:, 1]] - UV[I[:, 0]], UV[I[:, 2]] - UV[I[:, 0]]
    det = d1[:, 0] * d2[:, 1] - d2[:, 0] * d1[:, 1]
    ft = (e1 * d2[:, 1:] - e2 * d1[:, 1:]) * np.sign(det)[:, None]
    T = np.zeros_like(P)
    for k in range(3):
        np.add.at(T, I[:, k], ft)
    T -= N * (T * N).sum(1, keepdims=True)
    lt = np.linalg.norm(T, axis=1, keepdims=True)
    T = np.where(lt > 1e-12, T / np.maximum(lt, 1e-12), T0[:, :3])
    return N.astype(np.float32), np.concatenate([T, T0[:, 3:]], 1).astype(np.float32)


def main():
    base = source('base-operator')
    bind = [np.linalg.inv(m.T) for m in
            base.acc(base.j['skins'][0]['inverseBindMatrices']).reshape(-1, 4, 4).astype(np.float64)]
    q = base.prim('Body_Hands')
    HP, HI = base.acc(q['attributes']['POSITION']), base.acc(q['indices']).reshape(-1, 3)
    V, F, _ = J.right_hand(HP, HI)
    r = J.fit(V, F)
    r['frames'] = J.frames(r['joints'], V, r['N'], r['tips'], r['G'])
    Wh = S.hand_weights(V, r)
    tree = cKDTree(V)

    def fingers(W, side, rows, wf):
        """Replace the Hand column on `rows` by the 16-column hand solution."""
        h = L_HAND if side == 'Left' else R_HAND
        load = W[rows, h].copy()
        W[rows, h] = load * wf[:, 0]
        W[np.ix_(rows, range(FIRST[side], FIRST[side] + 15))] = load[:, None] * wf[:, 1:]

    gloves_only = '--gloves-only' in sys.argv
    if not gloves_only:
        # --- body ---
        for name in ('Body_Feet', 'Body_Forearms', 'Body_Hands', 'Body_Head', 'Body_Legs', 'Body_Torso'):
            p = base.prim(name)
            P, W = base.acc(p['attributes']['POSITION']), dense(base, p)
            if name == 'Body_Hands':
                for side in ('Left', 'Right'):
                    rows = np.where((P[:, 0] > 0) == (side == 'Right'))[0]
                    d, i = tree.query(P[rows] * ([1, 1, 1] if side == 'Right' else [-1, 1, 1]))
                    assert d.max() < 1e-4, d.max()
                    fingers(W, side, rows, Wh[i])
            twist(W, P, bind)
            store(base, p, W)
        drop_morphs(base, 'Body_Hands')
        up = {right: J.nrm(bind[f][:3, 3] - bind[h][:3, 3]) for right, f, h in ((True, R_FORE, R_HAND), (False, L_FORE, L_HAND))}
        weld_cuff(base, 'Body_Forearms', 'Body_Hands')
        cuff_skirt(base, 'Body_Hands', 'Body_Forearms', up)
        extend_skin(base, bind, r['frames'], 51)
        base.save(ROOT / CHARS / 'base-operator.glb')

    # --- gloves: any glove whose shell is one welded surface goes through the same refit ---
    g = source('ct-gloves')
    p = g.prim('Slot_Gloves')
    at = p['attributes']
    P, I = g.acc(at['POSITION']).astype(np.float64), g.acc(p['indices']).reshape(-1, 3).astype(int)
    W, out = dense(g, p), P.copy()
    for side in ('Left', 'Right'):
        flip = np.array([1, 1, 1] if side == 'Right' else [-1, 1, 1])
        Q, II = P * flip, I if side == 'Right' else I[:, ::-1]
        X, T, m = J.right_hand(Q, II)
        O, sid, parts, _ = GL.refit(X, T, V, F, r)
        wg = GL.glove_weights(O, sid, parts, V, F, Wh)
        rows = np.where(m >= 0)[0]
        out[rows] = O[m[rows]] * flip
        fingers(W, side, rows, wg[m[rows]])
    twist(W, out, bind)
    store(g, p, W)
    N, T = shade(out, g.acc(at['NORMAL']), g.acc(at['TANGENT']), g.acc(at['TEXCOORD_0']).astype(np.float64), I)
    g.put(at['POSITION'], out.astype(np.float32))
    g.put(at['NORMAL'], N)
    g.put(at['TANGENT'], T)
    drop_morphs(g, 'Slot_Gloves')
    extend_skin(g, bind, r['frames'], 51)
    # Upgrade 1st-person glove textures from blurry 512/256px to crisp 1024px WebP from Astra master when available,
    # and raise glossy knuckle dome roughness (0.36 -> 0.64 matte tactical carbon) to eliminate plastic sheen.
    astra_gloves = Path(r'C:\Users\user\Desktop\Strike1000_CT_Kit\slot6_gloves\ct_gloves.glb')
    if astra_gloves.exists():
        import io
        from PIL import Image
        ag = Glb(astra_gloves)
        for idx, im in enumerate(ag.j.get('images', [])):
            img = Image.open(io.BytesIO(ag.bv(im['bufferView']))).resize((1024, 1024), Image.LANCZOS)
            if idx == 2:
                arr = np.array(img, dtype=np.float32)
                h_im, w_im = arr.shape[:2]
                y0, y1, x0, x1 = int(0.83 * h_im), int(0.99 * h_im), int(0.68 * w_im), int(0.97 * w_im)
                arr[y0:y1, x0:x1, 1] = np.clip(164.0 + (arr[y0:y1, x0:x1, 1] - 93.0) * 0.45, 162.0, 218.0)
                img = Image.fromarray(arr.astype(np.uint8))
            out_buf = io.BytesIO()
            img.save(out_buf, format='WEBP', quality=92 if idx == 0 else 90, method=4)
            g.put_image(idx, out_buf.getvalue(), 'image/webp')
    g.save(ROOT / CHARS / 'ct-gloves.glb')
    if gloves_only:
        return

    # --- sleeves ---
    g = source('ct-shirt')
    p = g.prim('Slot_Top')
    W = dense(g, p)
    twist(W, g.acc(p['attributes']['POSITION']), bind)
    store(g, p, W)
    extend_skin(g, bind, None, 21)
    g.save(ROOT / CHARS / 'ct-shirt.glb')

    # --- clips: hands, reload props and first person are solved at runtime, so only body clips ship ---
    g = source('operator-animations')
    g.j['animations'] = [a for a in g.j['animations'] if not a['name'].startswith(('FP_', 'Grenade_'))]
    for sc in g.j['scenes']:
        sc.get('extras', {}).pop('akSupport', None)
    g.save(ROOT / CHARS / 'operator-animations.glb')


if __name__ == '__main__':
    main()
