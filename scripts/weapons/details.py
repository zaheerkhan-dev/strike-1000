"""Small parts the shipped guns were missing: levers, handles, loops, pins.

    blender -b --factory-startup -P scripts/weapons/details.py -- [preview dir]

Writes `src/game/weapons/weapon-details.ts`, which the game welds onto each gun's
own mesh, so the parts wear its texture and skins. Nothing here touches the
places the hands hold. Coordinates are the gun file's: +X right, +Y up, -Z muzzle.
An `x` of 'R' or 'L' (plus an offset outwards) is found on the gun's surface.
"""
import json
import math
import sys
from pathlib import Path

import bpy
import numpy as np
from mathutils import Matrix, Vector
from mathutils.bvhtree import BVHTree

ROOT = Path(__file__).resolve().parents[2]
PREVIEW = sys.argv[sys.argv.index('--') + 1] if '--' in sys.argv and len(sys.argv) > sys.argv.index('--') + 1 else None


def box(at, size, tone='dark', tilt=0, part='body'):
    return dict(k='box', at=list(at), size=list(size), tone=tone, tilt=tilt, part=part)


def rod(a, b, r, tone='dark', part='body'):
    return dict(k='rod', a=list(a), b=list(b), r=r, tone=tone, part=part)


def ring(at, R, r, axis='x', tone='steel', part='body'):
    return dict(k='ring', at=list(at), R=R, r=r, axis=axis, tone=tone, part=part)


def both(fn):
    return [fn('R'), fn('L')]


def mag_ribs(line, r, tone, spread=()):
    out = []
    for side in 'RL':
        for dz in spread:
            for (z0, y0), (z1, y1) in zip(line, line[1:]):
                out.append(rod((f'{side}+0.0004', y0, z0 + dz), (f'{side}+0.0004', y1, z1 + dz), r, tone, 'mag'))
    return out


AK = [
    # the long selector lever, the loudest thing an AK was missing
    box(('R+0.0022', .2255, .112), (.0030, .0075, .118), 'steel', tilt=8),
    box(('R+0.0040', .2335, .052), (.0050, .0130, .0100), 'steel'),
    ring(('R+0.0010', .217, .168), .0062, .0022, 'x', 'dark'),
    # charging handle
    rod(('R-0.002', .246, -.004), ('R+0.021', .246, -.004), .0048, 'steel'),
    rod(('R+0.016', .246, -.004), ('R+0.028', .246, -.004), .0074, 'steel'),
    # rear sight leaf with its notch
    box((0, .2935, -.066), (.0110, .0032, .0560), 'dark'),
    box((-.0046, .2975, -.042), (.0036, .0062, .0060), 'dark'),
    box((.0046, .2975, -.042), (.0036, .0062, .0060), 'dark'),
    # ribs across the top cover
    *[box((0, .2782, z), (.0240, .0028, .0050), 'dark') for z in (.163, .176, .189)],
    # sling swivel, muzzle collar, butt plate screws
    ring(('L+0.0060', .222, -.335), .0100, .0022, 'x'),
    ring((0, .2371, -.4850), .0108, .0028, 'z', 'dark'),
    rod((0, .218, .4925), (0, .218, .4990), .0060, 'steel'),
    rod((0, .152, .4925), (0, .152, .4990), .0060, 'steel'),
    *mag_ribs([(.040, .185), (.030, .148), (.010, .108), (-.016, .072), (-.048, .040)], .0022, 'dark', (-.014, .012)),
]

M4 = [
    # forward assist, brass deflector and the dust cover over the ejection port
    rod(('R-0.006', .226, .100), ('R+0.011', .234, .132), .0058, 'dark'),
    rod(('R+0.009', .2332, .129), ('R+0.015', .2360, .141), .0078, 'steel'),
    box(('R+0.0050', .2250, .076), (.0110, .0200, .0130), 'dark', tilt=-18),
    box(('R+0.0020', .2140, .020), (.0032, .0230, .0660), 'dark'),
    rod(('R+0.0030', .2015, -.014), ('R+0.0030', .2015, .054), .0024, 'steel'),
    box(('R+0.0038', .2230, .020), (.0020, .0040, .0160), 'steel'),
    # charging handle wings
    box((0, .2390, .2015), (.0480, .0090, .0110), 'dark'),
    box((-.0215, .2390, .1965), (.0080, .0110, .0180), 'dark'),
    # bolt catch and selector on the near side
    box(('L+0.0022', .2080, .062), (.0036, .0240, .0090), 'steel'),
    box(('L+0.0024', .2170, .060), (.0046, .0075, .0130), 'steel'),
    rod(('L-0.002', .1780, .128), ('L+0.0020', .1780, .128), .0064, 'steel'),
    box(('L+0.0024', .1780, .118), (.0030, .0050, .0240), 'steel', tilt=-14),
    # stock latch, buffer-tube notches
    box((0, .1872, .336), (.0130, .0070, .0400), 'dark'),
    *[box((0, .2024, .232 + i * .017), (.0090, .0040, .0050), 'dark') for i in range(4)],
    # rounds-left windows down the magazine
    *[rod(('L-0.001', y, z), ('L+0.0012', y, z), .0032, 'steel', 'mag') for z, y in ((.030, .118), (.027, .098), (.024, .078), (.020, .058))],
]

MP5 = [
    ring(('L+0.0055', .046, .086), .0082, .0020, 'x'),
    ring((0, .0270, -.3190), .0075, .0019, 'x'),
    box(('R+0.0030', .0665, -.022), (.0060, .0100, .0150), 'dark', tilt=-20),
    *[rod(('L-0.001', y, z), ('L+0.0014', y, z), .0032, 'steel') for z, y in ((-.120, .045), (-.020, .043), (.060, .062))],
    # knurling round the drum sight
    *[box((0, .0965 + math.sin(a) * .0122, .014 + math.cos(a) * .0122), (.0180, .0016, .0016), 'steel') for a in (i * math.pi / 8 for i in range(16))],
    # ridges on the butt pad
    *[box((0, y, z), (.0300, .0030, .0028), 'poly') for y, z in ((.052, .2772), (.038, .2782), (.024, .2783), (.010, .2769), (-.004, .2753), (-.018, .2739))],
    # claws the optic rail would hang from
    *[box((0, .0802, z), (.0250, .0045, .0140), 'dark') for z in (-.045, -.105)],
]

DEAGLE = [
    # an accessory rail under the dust cover
    box((0, .0083, -.122), (.0190, .0030, .0600), 'dark'),
    *[box((0, .0058, -.098 - i * .0120), (.0215, .0034, .0062), 'dark') for i in range(5)],
    # magazine release, takedown lever, the front dot and top serrations
    rod(('L-0.001', .0090, -.006), ('L+0.0018', .0090, -.006), .0050, 'steel'),
    box(('L+0.0018', .0262, -.066), (.0030, .0052, .0200), 'steel', tilt=10),
    rod((0, .0716, -.1868), (0, .0716, -.1852), .0016, 'steel'),
    *[box((0, .0643, -.006 - i * .0050), (.0150, .0012, .0022), 'dark') for i in range(8)],
    rod((0, .0340, -.2105), (0, .0340, -.2122), .0058, 'steel'),
]

AWP = [
    ring(('L+0.0065', .056, -.392), .0095, .0022, 'x'),
    ring(('L+0.0065', .004, .236), .0095, .0022, 'x'),
    # five spare rounds in a holder on the butt
    box(('L+0.0030', .030, .224), (.0060, .0200, .0780), 'poly'),
    *[rod(('L+0.0090', .006, .196 + i * .014), ('L+0.0090', .050, .196 + i * .014), .0052, 'steel') for i in range(5)],
    *[rod(('L+0.0090', .050, .196 + i * .014), ('L+0.0090', .064, .196 + i * .014), .0028, 'steel') for i in range(5)],
    # knurled turrets and focus rings on the scope
    *[box((math.cos(a) * .0132, .1922, -.075 + math.sin(a) * .0132), (.0024, .0090, .0024), 'dark') for a in (i * math.pi / 7 for i in range(14))],
    ring((0, .158, .072), .0226, .0016, 'z', 'steel'),
    ring((0, .158, -.252), .0303, .0016, 'z', 'steel'),
    ring((0, .158, .046), .0196, .0024, 'z', 'dark'),
    # cheek-riser knob, thread protector, rear monopod
    rod(('L-0.001', .084, .180), ('L+0.0070', .084, .180), .0072, 'dark'),
    ring((0, .092, -.776), .0118, .0026, 'z', 'dark'),
    rod((0, -.047, .262), (0, -.066, .262), .0060, 'steel'),
    rod((0, -.066, .262), (0, -.072, .262), .0105, 'dark'),
]

PARTS = {1: ('ak47', AK), 2: ('m4a1', M4), 3: ('mp5', MP5), 4: ('deagle', DEAGLE), 5: ('awp', AWP)}


def gl(v):
    """Blender z-up back to the game's y-up."""
    return (v[0], v[2], -v[1])


def bl(v):
    return Vector((v[0], -v[2], v[1]))


def meshes():
    return {o.name.split('.')[0].lower(): o for o in bpy.data.objects if o.type == 'MESH'}


def pixels(name, kind):
    img = bpy.data.images.load(str(ROOT / f'public/textures/weapons/{name}-{kind}.webp'))
    w, h = img.size
    a = np.empty(w * h * 4, np.float32)
    img.pixels.foreach_get(a)
    return a.reshape(h, w, 4)


def tones(name, obj):
    """A spot on the gun's own texture for each finish."""
    alb, orm = pixels(name, 'albedo'), pixels(name, 'orm')
    h, w = alb.shape[:2]
    me = obj.data
    me.calc_loop_triangles()
    uv = me.uv_layers[0].data
    spots = []
    for t in me.loop_triangles:
        if t.area < 2e-5:
            continue
        c = sum((uv[i].uv for i in t.loops), Vector((0, 0))) / 3
        x, y = int(c.x % 1 * (w - 1)), int(c.y % 1 * (h - 1))
        patch = alb[max(0, y - 2):y + 3, max(0, x - 2):x + 3, :3]
        if patch.std() > .06:
            continue
        ox, oy = int(c.x % 1 * (orm.shape[1] - 1)), int(c.y % 1 * (orm.shape[0] - 1))
        spots.append((float(patch.mean()), float(orm[oy, ox, 2]), (float(c.x), float(1 - c.y))))

    def pick(metal, q):
        pool = [s for s in spots if (s[1] > .5) == metal] or spots
        pool.sort(key=lambda s: s[0])
        return [round(v, 4) for v in pool[int(q * (len(pool) - 1))][2]]

    return dict(dark=pick(True, .35), steel=pick(True, .965), poly=pick(False, .4))


def surface(tree, side, y, z):
    s = 1 if side == 'R' else -1
    for dy, dz in ((0, 0), (.003, 0), (-.003, 0), (0, .004), (0, -.004), (.008, 0), (-.008, 0)):
        hit = tree.ray_cast(bl((s * .5, y + dy, z + dz)), Vector((-s, 0, 0)), 1.0)[0]
        if hit is not None:
            return hit.x, s
    print(f'  no surface at {side} y={y} z={z}')
    return 0.0, s


def resolve(p, trees):
    tree = trees.get(p['part']) or trees['body']
    for key in ('at', 'a', 'b'):
        if key in p and isinstance(p[key][0], str):
            side, off = p[key][0][0], float(p[key][0][1:] or 0)
            x, s = surface(tree, side, p[key][1], p[key][2])
            p[key][0] = x + s * off
    for key in ('at', 'a', 'b', 'size'):
        if key in p:
            p[key] = [round(float(v), 5) for v in p[key]]
    return p


def preview_mesh(p, mat):
    bpy.ops.object.select_all(action='DESELECT')
    if p['k'] == 'box':
        bpy.ops.mesh.primitive_cube_add(size=1, location=bl(p['at']))
        o = bpy.context.object
        o.scale = (p['size'][0], p['size'][2], p['size'][1])
        o.rotation_euler.x = math.radians(p['tilt'])
    elif p['k'] == 'rod':
        a, b = bl(p['a']), bl(p['b'])
        bpy.ops.mesh.primitive_cylinder_add(radius=p['r'], depth=(b - a).length, location=(a + b) / 2, vertices=12)
        o = bpy.context.object
        o.rotation_euler = (b - a).to_track_quat('Z', 'Y').to_euler()
    else:
        turn = dict(x=(0, math.pi / 2, 0), y=(0, 0, 0), z=(math.pi / 2, 0, 0))[p['axis']]
        bpy.ops.mesh.primitive_torus_add(major_radius=p['R'], minor_radius=p['r'], location=bl(p['at']), rotation=turn)
        o = bpy.context.object
    o.color = mat


def shot(name, out):
    sc = bpy.context.scene
    sc.render.engine = 'BLENDER_WORKBENCH'
    sc.render.resolution_x, sc.render.resolution_y = 1200, 620
    sc.display.shading.light = 'STUDIO'
    sc.display.shading.color_type = 'OBJECT'
    sc.display.shading.show_cavity = True
    sc.display.shading.cavity_type = 'BOTH'
    sc.view_settings.view_transform = 'Standard'
    bpy.context.view_layer.update()
    pts = [o.matrix_world @ v.co for o in bpy.data.objects if o.type == 'MESH' for v in o.data.vertices]
    lo = Vector([min(p[i] for p in pts) for i in range(3)])
    hi = Vector([max(p[i] for p in pts) for i in range(3)])
    cam = bpy.data.objects.new('c', bpy.data.cameras.new('c'))
    sc.collection.objects.link(cam)
    sc.camera = cam
    cam.data.type = 'ORTHO'
    for tag, v in (('L', (-1, -.35, .5)), ('R', (1, -.35, .5))):
        d = Vector(v).normalized()
        q = (-d).to_track_quat('-Z', 'Y')
        cam.rotation_euler = q.to_euler()
        cam.location = (lo + hi) / 2 + d * 20
        inv = q.to_matrix().inverted()
        loc = [inv @ (p - (lo + hi) / 2) for p in pts]
        cam.data.ortho_scale = max(max(abs(p.x) for p in loc) * 2.06, max(abs(p.y) for p in loc) * 2.06 * 1200 / 620)
        sc.render.filepath = f'{out}/{name}-{tag}.png'
        bpy.ops.render.render(write_still=True)


def main():
    table = {}
    for wid, (name, parts) in PARTS.items():
        bpy.ops.wm.read_factory_settings(use_empty=True)
        bpy.ops.import_scene.gltf(filepath=str(ROOT / f'public/models/weapons/{name}-lod0.glb'))
        bpy.context.view_layer.update()
        m = meshes()
        trees = {}
        for key, part in (('body', 'body'), ('magazine', 'mag')):
            if key in m:
                o = m[key]
                trees[part] = BVHTree.FromPolygons([o.matrix_world @ v.co for v in o.data.vertices], [list(f.vertices) for f in o.data.polygons])
        done = [resolve(p, trees) for p in parts]
        table[wid] = dict(tones=tones(name, m['body']), parts=done)
        print(f'{name}: {len(done)} parts')
        if PREVIEW:
            for o in m.values():
                o.color = (.62, .64, .68, 1)
            for p in done:
                preview_mesh(p, (1, .42, .05, 1))
            shot(name, PREVIEW)
    lines = ['/** Written by `scripts/weapons/details.py`; edit that, not this. */',
             "export type Tone = 'dark' | 'steel' | 'poly';", '',
             'export type DetailPart =',
             "  | { k: 'box'; at: number[]; size: number[]; tone: Tone; tilt: number; part: 'body' | 'mag' }",
             "  | { k: 'rod'; a: number[]; b: number[]; r: number; tone: Tone; part: 'body' | 'mag' }",
             "  | { k: 'ring'; at: number[]; R: number; r: number; axis: 'x' | 'y' | 'z'; tone: Tone; part: 'body' | 'mag' };", '',
             'export const WEAPON_DETAILS: Record<number, { tones: Record<Tone, number[]>; parts: DetailPart[] }> = {']
    for wid, d in table.items():
        lines.append(f"  {wid}: {{\n    tones: {json.dumps(d['tones'])},\n    parts: [")
        lines += [f'      {json.dumps(p)},' for p in d['parts']]
        lines.append('    ],\n  },')
    lines.append('};\n')
    (ROOT / 'src/game/weapons/weapon-details.ts').write_text('\n'.join(lines), encoding='utf-8')


main()
