"""Shared loading of hands (from the exported GLBs) and held objects."""
import sys
from pathlib import Path
import numpy as np

sys.path.insert(0, str(Path(__file__).parent))
import joints as J                                      # noqa: E402
from glb import Glb                                     # noqa: E402
from grasp import Hand                                  # noqa: E402

ROOT = Path(__file__).resolve().parents[2]
MODELS = ROOT / 'public/models'
# normalised rifles -> WeaponSocket metres; must match WEAPON_3D_CONFIGS.socketFit
FIT = {'ak47': (.855, (0, -.151335, -.176129)), 'm4a1': (.85, (0, -.1224, -.153))}
MIRROR = np.array([-1., 1, 1])


def hands():
    b = Glb(MODELS / 'characters/base-operator.glb')
    bind = [np.linalg.inv(m.T) for m in b.acc(b.j['skins'][0]['inverseBindMatrices']).reshape(-1, 4, 4).astype(float)]
    fr = {d: [bind[36 + 3 * i + k] for k in range(3)] for i, d in enumerate(J.DIGITS)}
    out = {}
    for key, g, node in (('bare', b, 'Body_Hands'), ('gloved', Glb(MODELS / 'characters/ct-gloves.glb'), 'Slot_Gloves')):
        p = g.prim(node)
        P, I = g.acc(p['attributes']['POSITION']), g.acc(p['indices']).reshape(-1, 3).astype(int)
        V, F, m = J.right_hand(P, I)
        rows = np.where(m >= 0)[0]
        W = np.zeros((len(V), 16))
        ji, w = g.acc(p['attributes']['JOINTS_0'])[rows].astype(int), g.acc(p['attributes']['WEIGHTS_0'])[rows]
        col = np.where(ji >= 36, ji - 35, 0)
        tmp = np.zeros((len(rows), 16))
        np.add.at(tmp, (np.arange(len(rows))[:, None], col), w)
        W[m[rows]] = tmp
        if key == 'bare':
            fit = J.fit(V, F)
            joints = fit['joints']
        out[key] = Hand(V, F, W, J.vertex_normals(V, F), fr, joints, .0009 if key == 'bare' else .0013)
    return out, bind


def tris(path, names, fit=(1, (0, 0, 0))):
    g = Glb(path)
    out = []
    for n in g.j['nodes']:
        if 'mesh' in n and n['name'] in names:
            for p in g.j['meshes'][n['mesh']]['primitives']:
                P = (g.acc(p['attributes']['POSITION']) + np.array(n.get('translation', [0, 0, 0]))) * fit[0] + np.array(fit[1])
                out.append(P[g.acc(p['indices']).reshape(-1, 3).astype(int)])
    return np.concatenate(out).astype(float)
