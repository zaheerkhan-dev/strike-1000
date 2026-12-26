"""Hard-surface kit for authored STRIKE 1000 firearms (Blender 5.x, headless).

All helpers take game space in metres: +X right, +Y up, -Z muzzle, with the
WeaponSocket (right-hand grip) at the origin, so a finished weapon drops into
the socket with scale 1 and offset 0.
"""
import math
import bpy
import numpy as np
from mathutils import Vector

# name: albedo sRGB 0-255, roughness, metalness, skin zone (0 metal, 1 furniture, 2 trim, None = untouched)
MATERIALS = {
    'blued': ((62, 60, 60), .40, .86, 0),
    'parked': ((54, 54, 55), .56, .72, 0),
    'satin': ((104, 104, 107), .33, .92, 0),
    'steel': ((158, 159, 162), .28, .96, 2),
    'polymer': ((44, 45, 47), .66, .0, 1),
    'olive': ((88, 95, 62), .64, .0, 1),
    'rubber': ((32, 32, 33), .86, .0, None),
    'bore': ((10, 10, 10), .90, .2, None),
    'glass': ((12, 26, 34), .08, .0, None),
    'white': ((210, 208, 196), .5, .0, None),
}


def bl(p):
    return Vector((p[0], -p[2], p[1]))


class Kit:
    def __init__(self):
        bpy.ops.wm.read_factory_settings(use_empty=True)
        self.parts = []
        self.mats = {}
        for n in MATERIALS:
            self.mats[n] = bpy.data.materials.new(n)

    def mesh(self, V, F, mat, bevel=0., part='Body', seg=2, keep=True):
        me = bpy.data.meshes.new('p')
        me.from_pydata([bl(v) for v in V], [], F)
        me.materials.append(self.mats[mat])
        o = bpy.data.objects.new('p', me)
        bpy.context.scene.collection.objects.link(o)
        bpy.context.view_layer.objects.active = o
        o.select_set(True)
        bpy.ops.object.mode_set(mode='EDIT')
        bpy.ops.mesh.select_all(action='SELECT')
        bpy.ops.mesh.normals_make_consistent(inside=False)
        bpy.ops.object.mode_set(mode='OBJECT')
        o.select_set(False)
        o['part'], o['bevel'], o['seg'] = part, bevel, seg
        if keep:
            self.parts.append(o)
        return o

    # -- primitives ------------------------------------------------------
    def prof(self, pts, w, mat, bevel=.0012, x=0., **k):
        """Side silhouette [(z, y), ...] extruded to width w."""
        n = len(pts)
        V = [(x + s * w / 2, y, z) for s in (-1, 1) for z, y in pts]
        F = [list(range(n)), list(range(2 * n - 1, n - 1, -1))]
        F += [[i, (i + 1) % n, n + (i + 1) % n, n + i] for i in range(n)]
        return self.mesh(V, F, mat, bevel, **k)

    def xsec(self, pts, z0, z1, mat, bevel=.0012, **k):
        """Cross-section [(x, y), ...] extruded along the bore."""
        n = len(pts)
        V = [(x, y, z) for z in (z0, z1) for x, y in pts]
        F = [list(range(n)), list(range(2 * n - 1, n - 1, -1))]
        F += [[i, (i + 1) % n, n + (i + 1) % n, n + i] for i in range(n)]
        return self.mesh(V, F, mat, bevel, **k)

    def box(self, c, s, mat, bevel=.0010, **k):
        z, y, h, l = c[2], c[1], s[1] / 2, s[2] / 2
        return self.prof([(z - l, y - h), (z + l, y - h), (z + l, y + h), (z - l, y + h)], s[0], mat, bevel, x=c[0], **k)

    def lathe(self, prof, c, mat, axis='z', seg=28, bevel=0., **k):
        """Revolve [(t, r), ...] about an axis through c."""
        V, F, m = [], [], len(prof)
        for t, r in prof:
            for i in range(seg):
                a = 2 * math.pi * (i + .5) / seg
                u, v = r * math.cos(a), r * math.sin(a)
                V.append({'z': (c[0] + u, c[1] + v, c[2] + t), 'x': (c[0] + t, c[1] + u, c[2] + v),
                          'y': (c[0] + u, c[1] + t, c[2] + v)}[axis])
        for j in range(m - 1):
            for i in range(seg):
                a, b = j * seg + i, j * seg + (i + 1) % seg
                F.append([a, b, b + seg, a + seg])
        F += [list(range(seg)), list(range(m * seg - 1, (m - 1) * seg - 1, -1))]
        return self.mesh(V, F, mat, bevel, **k)

    def cyl(self, z0, z1, r, y, mat, x=0., seg=28, ch=.0008, **k):
        a, b = min(z0, z1), max(z0, z1)
        ch = min(ch, r * .3, (b - a) * .3)
        return self.lathe([(a, r - ch), (a + ch, r), (b - ch, r), (b, r - ch)], (x, y, 0), mat, seg=seg, **k)

    def loft(self, secs, mat, seg=32, **k):
        """Superellipse sections [(z, y, rx, ru, n, tilt_deg)]; tilt 0 = horizontal section."""
        V, F = [], []
        for z, y, rx, ru, n, tilt in secs:
            t = math.radians(tilt)
            for i in range(seg):
                a = 2 * math.pi * i / seg
                c, s = math.cos(a), math.sin(a)
                px = rx * math.copysign(abs(c) ** (2 / n), c)
                pu = ru * math.copysign(abs(s) ** (2 / n), s)
                V.append((px, y - pu * math.sin(t), z + pu * math.cos(t)))
        m = len(secs)
        for j in range(m - 1):
            for i in range(seg):
                a, b = j * seg + i, j * seg + (i + 1) % seg
                F.append([a, b, b + seg, a + seg])
        F += [list(range(seg)), list(range(m * seg - 1, (m - 1) * seg - 1, -1))]
        return self.mesh(V, F, mat, k.pop('bevel', .0012), **k)

    def tube(self, path, r, mat, seg=10, **k):
        """Round bar through 3D points."""
        P = np.array(path, float)
        T = np.gradient(P, axis=0)
        T /= np.linalg.norm(T, axis=1, keepdims=True)
        up = np.array([1., 0, 0]) if abs(T[0][0]) < .8 else np.array([0, 1., 0])
        V, F = [], []
        for p, t in zip(P, T):
            u = np.cross(t, up)
            u /= np.linalg.norm(u)
            v = np.cross(t, u)
            V += [tuple(p + r * (math.cos(2 * math.pi * i / seg) * u + math.sin(2 * math.pi * i / seg) * v))
                  for i in range(seg)]
        for j in range(len(P) - 1):
            for i in range(seg):
                a, b = j * seg + i, j * seg + (i + 1) % seg
                F.append([a, b, b + seg, a + seg])
        F += [list(range(seg)), list(range(len(P) * seg - 1, (len(P) - 1) * seg - 1, -1))]
        return self.mesh(V, F, mat, **k)

    def ring(self, c, R, r, mat, seg=28, sub=10, depth=1., **k):
        """Torus facing down the bore."""
        V, F = [], []
        for i in range(seg):
            a = 2 * math.pi * i / seg
            for j in range(sub):
                b = 2 * math.pi * j / sub
                q = R + r * math.cos(b)
                V.append((c[0] + q * math.cos(a), c[1] + q * math.sin(a), c[2] + r * depth * math.sin(b)))
        for i in range(seg):
            for j in range(sub):
                F.append([i * sub + j, (i + 1) % seg * sub + j, (i + 1) % seg * sub + (j + 1) % sub, i * sub + (j + 1) % sub])
        return self.mesh(V, F, mat, **k)

    def guard(self, outer, inner, w, mat, **k):
        o = self.prof(outer, w, mat, **k)
        self.cut(o, self.prof(inner, w * 3, 'bore', 0, keep=False))
        return o

    def pin(self, z, y, r, half, mat='steel'):
        """Cross pin showing on both sides."""
        return self.lathe([(-half, r * .8), (-half + .0004, r), (half - .0004, r), (half, r * .8)], (0, y, z), mat, axis='x', seg=14)

    def cut(self, o, cutter):
        m = o.modifiers.new('b', 'BOOLEAN')
        m.operation, m.object, m.solver = 'DIFFERENCE', cutter, 'EXACT'
        bpy.context.view_layer.objects.active = o
        bpy.ops.object.modifier_apply(modifier=m.name)
        bpy.data.objects.remove(cutter)
        return o

    # -- finishing -------------------------------------------------------
    def assemble(self, pivot):
        """Bevel, shade, join, and stamp each face with its part. Returns (hero, low)."""
        for o in self.parts:
            if o['bevel'] > 0:
                m = o.modifiers.new('v', 'BEVEL')
                m.width, m.segments, m.limit_method, m.angle_limit = o['bevel'], o['seg'], 'ANGLE', math.radians(32)
                m.harden_normals = False
                bpy.context.view_layer.objects.active = o
                bpy.ops.object.modifier_apply(modifier=m.name)
            a = o.data.attributes.new('part', 'INT', 'FACE')
            a.data.foreach_set('value', [1 if o['part'] == 'Magazine' else 0] * len(o.data.polygons))
        bpy.ops.object.select_all(action='DESELECT')
        for o in self.parts:
            o.select_set(True)
        bpy.context.view_layer.objects.active = self.parts[0]
        bpy.ops.object.join()
        o = bpy.context.view_layer.objects.active
        bpy.ops.object.mode_set(mode='EDIT')
        bpy.ops.mesh.select_all(action='SELECT')
        bpy.ops.mesh.dissolve_degenerate(threshold=2e-5)
        bpy.ops.mesh.quads_convert_to_tris()
        bpy.ops.uv.smart_project(angle_limit=math.radians(58), island_margin=.0025, area_weight=0.)
        bpy.ops.object.mode_set(mode='OBJECT')
        bpy.ops.object.shade_smooth_by_angle(angle=math.radians(38))
        m = o.modifiers.new('w', 'WEIGHTED_NORMAL')
        m.keep_sharp, m.weight = True, 60
        bpy.ops.object.modifier_apply(modifier=m.name)
        self.pivot = pivot
        return o
