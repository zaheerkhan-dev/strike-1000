"""Bake a joined weapon to the shared PBR atlas set and export LOD0 / LOD2 GLBs."""
import os
import bmesh
import bpy
import numpy as np
from kit import MATERIALS, bl

SIZE = 1024


def srgb(c):
    c = c / 255
    return c / 12.92 if c <= .04045 else ((c + .055) / 1.055) ** 2.4


def material(m, spec, mode):
    alb, rough, metal, zone = spec
    m.use_nodes = True
    t = m.node_tree
    t.nodes.clear()
    N, L = t.nodes.new, t.links.new
    out, geo = N('ShaderNodeOutputMaterial'), N('ShaderNodeNewGeometry')
    co = N('ShaderNodeTexCoord').outputs['Object']

    def noise(scale, detail=4, stretch=None):
        n = N('ShaderNodeTexNoise')
        n.inputs['Scale'].default_value, n.inputs['Detail'].default_value = scale, detail
        if stretch:
            q = N('ShaderNodeMapping')
            q.inputs['Scale'].default_value = stretch
            L(co, q.inputs[0])
            L(q.outputs[0], n.inputs['Vector'])
        else:
            L(co, n.inputs['Vector'])
        return n.outputs[0]

    def math(op, a, b=0., c=0.):
        q = N('ShaderNodeMath')
        q.operation = op
        for i, v in enumerate((a, b, c)):
            if isinstance(v, (int, float)):
                q.inputs[i].default_value = v
            else:
                L(v, q.inputs[i])
        return q.outputs[0]

    def ramp(x, a, b):
        q = N('ShaderNodeMapRange')
        q.interpolation_type = 'SMOOTHSTEP'
        L(x, q.inputs[0])
        q.inputs[1].default_value, q.inputs[2].default_value = a, b
        return q.outputs[0]

    bev = N('ShaderNodeBevel')
    bev.samples, bev.inputs['Radius'].default_value = 6, .0016
    dot = N('ShaderNodeVectorMath')
    dot.operation = 'DOT_PRODUCT'
    L(bev.outputs[0], dot.inputs[0])
    L(geo.outputs['True Normal'], dot.inputs[1])
    ao = N('ShaderNodeAmbientOcclusion')
    ao.samples, ao.inputs['Distance'].default_value = 16, .022
    inner = N('ShaderNodeAmbientOcclusion')              # inside AO: convex edges only
    inner.inside, inner.samples, inner.inputs['Distance'].default_value = True, 12, .0022
    convex = math('SUBTRACT', 1, inner.outputs['AO'])
    grain, patch = noise(900, 3), noise(38, 5)
    is_metal = metal > .5
    edge = math('MULTIPLY', ramp(convex, .30, .62), ramp(patch, .36, .60))
    edge = math('MULTIPLY', edge, .62 if is_metal else .30)
    brushed = noise(60, 4, (14, .5, 14)) if is_metal else noise(420, 3)

    def emit(col):
        e = N('ShaderNodeEmission')
        L(col, e.inputs[0]) if not isinstance(col, tuple) else setattr(e.inputs[0], 'default_value', col)
        L(e.outputs[0], out.inputs[0])

    def combine(r, g, b):
        q = N('ShaderNodeCombineColor')
        for i, v in enumerate((r, g, b)):
            if isinstance(v, (int, float)):
                q.inputs[i].default_value = v
            else:
                L(v, q.inputs[i])
        return q.outputs[0]

    if mode == 'albedo':
        base = [srgb(c) for c in alb]
        var = math('MULTIPLY_ADD', patch, .34, .83)
        var = math('MULTIPLY', var, math('MULTIPLY_ADD', brushed, .30, .85))
        var = math('MULTIPLY', var, math('MULTIPLY_ADD', ramp(ao.outputs['AO'], .05, .8), .35, .65))
        worn = [srgb(c) for c in ((176, 174, 170) if is_metal else [min(255, c * 1.5 + 14) for c in alb])]
        chan = [math('ADD', math('MULTIPLY', math('MULTIPLY', var, b), math('SUBTRACT', 1, edge)), math('MULTIPLY', edge, w))
                for b, w in zip(base, worn)]
        emit(combine(*chan))
    elif mode == 'orm':
        r = math('ADD', rough, math('MULTIPLY', math('SUBTRACT', patch, .5), .26))
        r = math('ADD', r, math('MULTIPLY', math('SUBTRACT', grain, .5), .10))
        r = math('SUBTRACT', r, math('MULTIPLY', edge, .16))
        emit(combine(ao.outputs['AO'], r, metal))
    elif mode == 'zones':
        emit(tuple([1. if zone == i else 0. for i in range(3)] + [1.]))
    else:
        b = N('ShaderNodeBsdfPrincipled')
        bump = N('ShaderNodeBump')
        bump.inputs['Strength'].default_value = .10 if is_metal else .30
        bump.inputs['Distance'].default_value = .0003
        L(noise(1500 if is_metal else 1100, 2), bump.inputs['Height'])
        L(bev.outputs[0], bump.inputs['Normal'])
        L(bump.outputs[0], b.inputs['Normal'])
        L(b.outputs[0], out.inputs[0])


def bake(o, name, tex_dir):
    s = bpy.context.scene
    s.render.engine = 'CYCLES'
    s.cycles.device, s.cycles.samples, s.cycles.use_denoising = 'CPU', 16, False
    bpy.ops.object.select_all(action='DESELECT')
    o.select_set(True)
    bpy.context.view_layer.objects.active = o
    luma = {}
    for mode in ('albedo', 'orm', 'normal', 'zones'):
        size = SIZE if mode in ('albedo', 'normal') else SIZE // 2
        img = bpy.data.images.new(mode, size, size, float_buffer=mode != 'zones')
        img.colorspace_settings.name = 'Non-Color'
        for m in o.data.materials:
            material(m, MATERIALS[m.name], mode)
            q = m.node_tree.nodes.new('ShaderNodeTexImage')
            q.image = img
            m.node_tree.nodes.active = q
        bpy.ops.object.bake(type='NORMAL' if mode == 'normal' else 'EMIT', margin=8, use_clear=True)
        px = np.array(img.pixels[:], np.float32).reshape(size, size, 4)[::-1, :, :3]
        if mode == 'albedo':
            px = np.where(px <= .0031308, px * 12.92, 1.055 * np.maximum(px, 1e-9) ** (1 / 2.4) - .055)
        if mode == 'normal':
            px[(px == 0).all(2)] = (.5, .5, 1)
        px = (np.clip(px, 0, 1) * 255 + .5).astype(np.uint8)
        luma[mode] = px
        np.save(os.path.join(tex_dir, f'{name}-{mode}.npy'), px)
    a, z = luma['albedo'][::2, ::2].mean(2), luma['zones'] > 128
    print('ZONELUMA', name, [int(a[z[..., i]].mean()) if z[..., i].any() else 60 for i in range(3)])


def export(o, pivot, path, ratio=None):
    """Split by the part stamp and write Body + Magazine."""
    c = o.copy()
    c.data = o.data.copy()
    bpy.context.scene.collection.objects.link(c)
    bpy.ops.object.select_all(action='DESELECT')
    bpy.context.view_layer.objects.active = c
    c.select_set(True)
    if ratio:
        m = c.modifiers.new('d', 'DECIMATE')
        m.ratio = ratio
        bpy.ops.object.modifier_apply(modifier=m.name)
    part = np.zeros(len(c.data.polygons), np.int32)
    c.data.attributes['part'].data.foreach_get('value', part)
    objs = []
    for k, nm in ((0, 'Body'), (1, 'Magazine')):
        d = c.data.copy()
        b = bmesh.new()
        b.from_mesh(d)
        b.faces.ensure_lookup_table()
        bmesh.ops.delete(b, geom=[f for f in b.faces if part[f.index] != k], context='FACES')
        p = bl(pivot) if k else bl((0, 0, 0))
        b.to_mesh(d)
        b.free()
        q = bpy.data.objects.new(nm, d)
        d.name = nm
        d.attributes.remove(d.attributes['part'])
        for v in d.vertices:
            v.co -= p
        q.location = p
        bpy.context.scene.collection.objects.link(q)
        objs.append(q)
    bpy.data.objects.remove(c)
    bpy.ops.object.select_all(action='DESELECT')
    for q in objs:
        q.select_set(True)
    bpy.ops.export_scene.gltf(filepath=path, export_format='GLB', use_selection=True, export_materials='NONE',
                              export_yup=True, export_tangents=False, export_animations=False)
    print('EXPORT', path, [(q.name, len(q.data.polygons)) for q in objs])
    for q in objs:
        bpy.data.meshes.remove(q.data)
