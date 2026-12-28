"""Split PullPinRing into cotter pin (`PullPinRing`) + hinged child loop (`PullRingLoop`) at the eyelet.

Idempotent: re-running skips any GLB that already contains a `PullRingLoop` node.
At `PullRingLoop` identity rotation every vertex stays at its exact original rest position.
"""
import sys
from pathlib import Path
import numpy as np
from scipy.sparse.csgraph import connected_components

sys.path.insert(0, str(Path(__file__).parent))
from glb import Glb                                     # noqa: E402
from joints import graph                                # noqa: E402

ROOT = Path(__file__).resolve().parents[2]
GRENADES = ROOT / 'public/models/grenades'


def split_prim(g, pr, mask):
    """Build a new glTF primitive keeping only triangles where `mask` is True."""
    I = g.acc(pr['indices']).reshape(-1, 3).astype(int)[mask]
    used, inv = np.unique(I.ravel(), return_inverse=True)
    new_I = inv.reshape(-1, 1).astype(np.uint16 if len(used) < 65536 else np.uint32)
    attrs = {}
    for k, acc_i in pr['attributes'].items():
        attrs[k] = g.put(None, g.acc(acc_i)[used].astype(np.float32))
    out = {'attributes': attrs, 'indices': g.put(None, new_I)}
    if 'material' in pr:
        out['material'] = pr['material']
    return out, used


def hinge_grenade(path):
    g = Glb(path)
    if any(n.get('name') == 'PullRingLoop' for n in g.j['nodes']):
        print(f'{path.name}: already hinged (PullRingLoop present)')
        return
    pin_node_i = g.node('PullPinRing')
    pin_mesh_i = g.j['nodes'][pin_node_i]['mesh']
    pr = g.j['meshes'][pin_mesh_i]['primitives'][0]
    P = g.acc(pr['attributes']['POSITION']).astype(np.float64)
    I = g.acc(pr['indices']).reshape(-1, 3).astype(int)

    A = graph(P, I)
    nc, comp = connected_components(A, False)
    ring_comps = [c for c in range(nc)
                  if P[comp == c, 0].min() < -0.0178 or np.abs(P[comp == c, 2]).max() > 0.0028]
    rv = np.isin(comp, ring_comps)
    tri_r = rv[I].all(1)
    tri_p = (~rv)[I].all(1)
    assert not ((~tri_r) & (~tri_p)).any(), f'{path.name}: straddling triangles between pin and ring'

    pin_pts = P[~rv]
    eyelet = np.array([-0.0160, 0.5 * (pin_pts[:, 1].min() + pin_pts[:, 1].max()), 0.0], dtype=np.float64)

    pin_prim, _ = split_prim(g, pr, tri_p)
    ring_prim, _ = split_prim(g, pr, tri_r)
    # Shift PullRingLoop vertices into eyelet-pivot local space; node translation puts them back identically at rest.
    ring_pos_acc = ring_prim['attributes']['POSITION']
    g.put(ring_pos_acc, (g.acc(ring_pos_acc) - eyelet).astype(np.float32))

    g.j['meshes'][pin_mesh_i]['primitives'][0] = pin_prim
    ring_mesh_i = len(g.j['meshes'])
    g.j['meshes'].append({'name': 'PullRingLoop', 'primitives': [ring_prim]})

    ring_node_i = len(g.j['nodes'])
    g.j['nodes'].append({
        'name': 'PullRingLoop',
        'mesh': ring_mesh_i,
        'translation': [round(float(v), 6) for v in eyelet],
    })
    g.j['nodes'][pin_node_i].setdefault('children', []).append(ring_node_i)

    g.save(path)
    print(f'{path.name}: split PullPinRing ({tri_p.sum()} tris) + PullRingLoop ({tri_r.sum()} tris) @ eyelet={np.round(eyelet*1000, 2)}mm')


def main():
    for name in ('m67', 'm84', 'm18'):
        hinge_grenade(GRENADES / f'{name}.glb')


if __name__ == '__main__':
    main()
