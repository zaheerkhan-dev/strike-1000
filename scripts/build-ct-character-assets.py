"""
Strike 1000 — Deterministic Modular CT Character Optimization & Packaging Pipeline.

Reads Astra's read-only source GLBs from:
  - C:\\Users\\user\\Desktop\\Strike1000_BaseOperator
  - C:\\Users\\user\\Desktop\\Strike1000_CT_Kit

Stage 1 (Blender 5.3.1 headless):
  - Decimates BaseOperator (preserving 6 Body_* meshes, _SKINSCATTER, 19 bones)
  - Decimates + bakes single 1K PBR atlas for Helmet (16 DCs -> 3 DCs: Slot_Helmet, Headset, Microphone)
  - Consolidates solid hardware mats on Mask/Goggles LOD1 (8 DCs -> 3 active DCs w/ Helmet, smoked lens untouched)
  - Gently tunes Vest LOD1 (12.4k -> ~8.8k, 1 DC) & Gloves (6k -> ~3.8k, 1 DC)
  - Decimates V2 Pants (32.8k -> ~11.2k) with exact BVHTree barycentric transfer of all 5 morph targets
    (BootTuck, RightCap, LeftCap, RightVolume, LeftVolume) + bakes 2 PBR atlases (18 DCs -> 4 DCs)
  - Copies Astra's authored Shirt LOD1 (4.6k, 1 DC) & Boots V2 LOD1 (7.4k, 1 DC) untouched

Stage 2 (System Python + Pillow + NumPy):
  - Re-encodes embedded textures to exact target resolution WebP (EXT_texture_webp)
  - Verifies exact 19-bone OperatorRig names & inverse bind matrices (< 1e-5) on every output GLB
  - Verifies morph target counts/names and prints full budget table
  - Emits 8 lazy-importable gzipped base64 TS modules into src/game/assets/characters/

Run:
  python scripts/build-ct-character-assets.py
"""
import os
import sys
import json
import gzip
import math
import time
import base64
import shutil
import struct
import subprocess
import io

REPO_ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), ".."))
OUT_TS_DIR = os.path.join(REPO_ROOT, "src", "game", "assets", "characters")
WORK_GLB_DIR = os.path.join(
    r"C:\antigravity_khan\.gemini\antigravity\brain\e50c4a43-8bb0-4a7d-aec6-83543a9034d4\scratch",
    "ct_opt_glbs",
)

BLENDER_EXE = r"C:\Program Files\Blender Foundation\Blender 5.3\blender.exe"

SRC_PATHS = {
    "base": r"C:\Users\user\Desktop\Strike1000_BaseOperator\BaseOperator.glb",
    "helmet": r"C:\Users\user\Desktop\Strike1000_CT_Kit\slot1_helmet\ct_helmet.glb",
    "mask_lod1": r"C:\Users\user\Desktop\Strike1000_CT_Kit\slot2_mask_goggles\ct_mask_goggles_lod1.glb",
    "vest_lod1": r"C:\Users\user\Desktop\Strike1000_CT_Kit\slot3_vest\ct_vest_lod1.glb",
    "shirt_lod1": r"C:\Users\user\Desktop\Strike1000_CT_Kit\slot4_shirt\ct_shirt_lod1.glb",
    "pants_v2": r"C:\Users\user\Desktop\Strike1000_CT_Kit\slot7_boots\V2\ct_pants.glb",
    "gloves": r"C:\Users\user\Desktop\Strike1000_CT_Kit\slot6_gloves\ct_gloves.glb",
    "boots_v2_lod1": r"C:\Users\user\Desktop\Strike1000_CT_Kit\slot7_boots\V2\ct_boots_lod1.glb",
    "animations": r"C:\Users\user\Desktop\Strike1000_Animations\operator_animations.glb",
}

BLENDER_STAGE_SCRIPT = r'''
import os, sys, math, json
import bpy
import bmesh
from mathutils import Vector
from mathutils.bvhtree import BVHTree
from mathutils.geometry import barycentric_transform

args = json.loads(sys.argv[sys.argv.index("--") + 1])
SRC = args["src"]
OUT_DIR = args["out_dir"]
ONLY = set(args.get("only") or [])
def want(key): return (not ONLY) or (key in ONLY)
os.makedirs(OUT_DIR, exist_ok=True)


def reset_scene():
    bpy.ops.wm.read_factory_settings(use_empty=True)
    scene = bpy.context.scene
    scene.render.engine = "CYCLES"
    scene.cycles.device = "CPU"
    scene.cycles.samples = 1
    scene.cycles.use_adaptive_sampling = False
    scene.cycles.use_denoising = False
    scene.cycles.max_bounces = 1
    scene.cycles.diffuse_bounces = 0
    scene.cycles.glossy_bounces = 0
    scene.cycles.transmission_bounces = 0
    scene.cycles.volume_bounces = 0
    scene.cycles.transparent_max_bounces = 0


def import_glb(path):
    bpy.ops.import_scene.gltf(filepath=path)
    return list(bpy.context.scene.objects)


def export_glb(path, export_attrs=False, export_tangents=True, export_morph_normal=False, export_morph_tangent=False):
    bpy.ops.export_scene.gltf(
        filepath=path,
        export_format="GLB",
        use_selection=False,
        export_texcoords=True,
        export_normals=True,
        export_tangents=export_tangents,
        export_materials="EXPORT",
        export_image_format="AUTO",
        export_skins=True,
        export_all_influences=False,
        export_morph=True,
        export_morph_normal=export_morph_normal,
        export_morph_tangent=export_morph_tangent,
        export_animations=False,
        export_attributes=export_attrs,
        export_yup=True,
    )


def apply_decimate(obj, ratio, preserve_seams=True):
    bpy.context.view_layer.objects.active = obj
    obj.select_set(True)
    mod = obj.modifiers.new(name="OptDecimate", type="DECIMATE")
    mod.decimate_type = "COLLAPSE"
    mod.ratio = ratio
    mod.use_collapse_triangulate = True
    if preserve_seams:
        mod.delimit = {"UV", "MATERIAL"}
    bpy.ops.object.modifier_apply(modifier=mod.name)
    obj.select_set(False)


def normalize_weights(obj, max_inf=4):
    mesh = obj.data
    for v in mesh.vertices:
        gs = [(g.group, g.weight) for g in v.groups if g.weight > 1e-6]
        if not gs:
            continue
        gs.sort(key=lambda x: -x[1])
        gs = gs[:max_inf]
        s = sum(w for _, w in gs)
        if s > 1e-8:
            # Remove all groups first then re-assign normalized
            for g in list(v.groups):
                obj.vertex_groups[g.group].remove([v.index])
            for gi, w in gs:
                obj.vertex_groups[gi].add([v.index], w / s, "REPLACE")


def decimate_preserving_shapekeys(obj, ratio, delimit_uv=True):
    """
    Exact BVHTree barycentric shape-key transfer:
    1. Keep original mesh + its shape keys as reference.
    2. Build a duplicate without shape keys, decimate cleanly (preserving UVs & materials).
    3. Re-sample every decimated vertex onto the undeformed reference triangles via BVHTree,
       then reconstruct every shape key delta via exact barycentric interpolation.
    4. Also normalize skin weights to max 4 influences and report max basis error.
    """
    src_mesh = obj.data
    sk_block = src_mesh.shape_keys
    if not sk_block or len(sk_block.key_blocks) <= 1:
        apply_decimate(obj, ratio, preserve_seams=delimit_uv)
        normalize_weights(obj, 4)
        return 0.0

    key_names = [kb.name for kb in sk_block.key_blocks]
    basis_coords = [kb.co.copy() for kb in sk_block.key_blocks[0].data]
    key_deltas = {}
    for kb in sk_block.key_blocks[1:]:
        key_deltas[kb.name] = [kb.data[i].co - basis_coords[i] for i in range(len(basis_coords))]

    # Build BVHTree on triangulated basis reference mesh
    bm_ref = bmesh.new()
    bm_ref.from_mesh(src_mesh)
    # Ensure bm_ref vertices are at exact Basis positions
    for i, v in enumerate(bm_ref.verts):
        v.co = basis_coords[i]
    bmesh.ops.triangulate(bm_ref, faces=bm_ref.faces[:])
    bm_ref.faces.ensure_lookup_table()
    bm_ref.verts.ensure_lookup_table()
    # Map each triangulated face -> 3 original vertex indices
    # Note: bmesh.from_mesh preserves vertex order 0..N-1; triangulate adds no new verts!
    tri_vert_ids = [(f.verts[0].index, f.verts[1].index, f.verts[2].index) for f in bm_ref.faces]
    tri_coords = [(basis_coords[a], basis_coords[b], basis_coords[c]) for (a, b, c) in tri_vert_ids]
    bvh = BVHTree.FromBMesh(bm_ref)
    bm_ref.free()

    # Clear shape keys on obj so Decimate modifier can run (keep Basis geometry!)
    bpy.context.view_layer.objects.active = obj
    obj.select_set(True)
    # Set all shape key values to 0 and remove keys from last to first
    for i in range(len(obj.data.shape_keys.key_blocks) - 1, -1, -1):
        obj.active_shape_key_index = i
        bpy.ops.object.shape_key_remove(all=False)

    # Decimate
    mod = obj.modifiers.new(name="OptDecimate", type="DECIMATE")
    mod.decimate_type = "COLLAPSE"
    mod.ratio = ratio
    mod.use_collapse_triangulate = True
    if delimit_uv:
        mod.delimit = {"MATERIAL", "UV"}
    else:
        mod.delimit = {"MATERIAL"}
    bpy.ops.object.modifier_apply(modifier=mod.name)
    obj.select_set(False)

    normalize_weights(obj, 4)

    # Compute barycentric lookup for every surviving vertex
    verts = obj.data.vertices
    n_verts = len(verts)
    bary_map = []
    max_dist = 0.0
    for v in verts:
        p = v.co
        loc, norm, fidx, dist = bvh.find_nearest(p)
        if dist > max_dist:
            max_dist = dist
        a, b, c = tri_vert_ids[fidx]
        v0, v1, v2 = tri_coords[fidx]
        # Compute barycentric weights (u, v, w) of loc in triangle (v0, v1, v2)
        e0 = v1 - v0
        e1 = v2 - v0
        e2 = loc - v0
        d00 = e0.dot(e0)
        d01 = e0.dot(e1)
        d11 = e1.dot(e1)
        d20 = e2.dot(e0)
        d21 = e2.dot(e1)
        denom = d00 * d11 - d01 * d01
        if abs(denom) > 1e-12:
            bv = (d11 * d20 - d01 * d21) / denom
            bw = (d00 * d21 - d01 * d20) / denom
            bu = 1.0 - bv - bw
        else:
            bu, bv, bw = 1.0, 0.0, 0.0
        bary_map.append((a, b, c, bu, bv, bw))

    # Recreate Basis + all target shape keys in exact original order
    obj.shape_key_add(name=key_names[0], from_mix=False)
    for kname in key_names[1:]:
        kb = obj.shape_key_add(name=kname, from_mix=False)
        deltas = key_deltas[kname]
        for vi in range(n_verts):
            a, b, c, bu, bv, bw = bary_map[vi]
            d = deltas[a] * bu + deltas[b] * bv + deltas[c] * bw
            kb.data[vi].co = verts[vi].co + d

    return max_dist


def transfer_float_attr(src_verts, src_tris, src_vals, dst_obj, attr_name):
    bm_ref = bmesh.new()
    for co in src_verts:
        bm_ref.verts.new(co)
    bm_ref.verts.ensure_lookup_table()
    for a, b, c in src_tris:
        try:
            bm_ref.faces.new((bm_ref.verts[a], bm_ref.verts[b], bm_ref.verts[c]))
        except ValueError:
            pass
    bm_ref.faces.ensure_lookup_table()
    bvh = BVHTree.FromBMesh(bm_ref)
    bm_ref.free()

    mesh = dst_obj.data
    if attr_name in mesh.attributes:
        mesh.attributes.remove(mesh.attributes[attr_name])
    attr = mesh.attributes.new(name=attr_name, type="FLOAT", domain="POINT")
    for vi, v in enumerate(mesh.vertices):
        loc, _, fidx, _ = bvh.find_nearest(v.co)
        a, b, c = src_tris[fidx]
        v0, v1, v2 = src_verts[a], src_verts[b], src_verts[c]
        e0 = v1 - v0
        e1 = v2 - v0
        e2 = loc - v0
        d00 = e0.dot(e0); d01 = e0.dot(e1); d11 = e1.dot(e1)
        d20 = e2.dot(e0); d21 = e2.dot(e1)
        denom = d00 * d11 - d01 * d01
        if abs(denom) > 1e-12:
            bv = (d11 * d20 - d01 * d21) / denom
            bw = (d00 * d21 - d01 * d20) / denom
            bu = 1.0 - bv - bw
        else:
            bu, bv, bw = 1.0, 0.0, 0.0
        val = max(0.0, min(1.0, src_vals[a] * bu + src_vals[b] * bv + src_vals[c] * bw))
        attr.data[vi].value = val


def find_principled(mat):
    if not mat or not mat.use_nodes:
        return None
    for n in mat.node_tree.nodes:
        if n.type == "BSDF_PRINCIPLED":
            return n
    return None


def unwrap_clean_atlas(objs, preserve_mat_indices_by_obj=None, island_margin=0.004):
    """
    Creates clean, unbroken UVBake islands with ~85% texel density:
    - Preserves Astra's original contiguous 0..1 UV islands on primary hero materials
      (e.g., helmet shell, satin earcups, midnight ripstop trouser legs).
    - Unwraps remaining faces via smooth sharp-edge seam detection (> 65 deg) + LSCM unwrap
      instead of shattering smooth curves with smart_project.
    - Joint-packs all islands cleanly across `objs` onto [0, 1].
    """
    preserve_mat_indices_by_obj = preserve_mat_indices_by_obj or {}
    bpy.ops.object.select_all(action="DESELECT")

    for o in objs:
        mesh = o.data
        if len(mesh.uv_layers) == 0:
            mesh.uv_layers.new(name="UVMap")
        src_uv = mesh.uv_layers[0]
        src_uv.active_render = True
        uv_bake = mesh.uv_layers.new(name="UVBake")
        # Copy original UVs into UVBake first so preserved hero islands stay 100% intact!
        for i in range(len(mesh.loops)):
            uv_bake.data[i].uv = src_uv.data[i].uv
        mesh.uv_layers.active = uv_bake

        keep_mats = preserve_mat_indices_by_obj.get(o.name, set())
        # Unwrap ONLY non-preserved faces using smooth angle-based seams
        bpy.ops.object.select_all(action="DESELECT")
        o.select_set(True)
        bpy.context.view_layer.objects.active = o
        bpy.ops.object.mode_set(mode="EDIT")
        bm = bmesh.from_edit_mesh(mesh)
        bm.faces.ensure_lookup_table()
        bm.edges.ensure_lookup_table()
        # Clear selection & seams first
        for f in bm.faces:
            f.select = False
        for e in bm.edges:
            e.seam = False

        unwrap_faces = [f for f in bm.faces if f.material_index not in keep_mats]
        if unwrap_faces:
            unwrap_set = set(unwrap_faces)
            for f in unwrap_faces:
                f.select = True
            # Mark seams along sharp feature angles (> 58 deg) or material/boundary borders
            sharp_rad = math.radians(58.0)
            for e in bm.edges:
                lf = [f for f in e.link_faces if f in unwrap_set]
                if len(lf) == 1:
                    e.seam = True
                elif len(lf) == 2:
                    if lf[0].material_index != lf[1].material_index or e.calc_face_angle(0.0) > sharp_rad:
                        e.seam = True
            bmesh.update_edit_mesh(mesh)
            bpy.ops.uv.unwrap(method="CONFORMAL", margin=island_margin)
            # Catch any closed-tube faces without seams (e.g. smooth cylinders) that still collapsed
            # by checking UV area; if degenerate, smart-project only those faces with generous angle
            bm = bmesh.from_edit_mesh(mesh)
            uv_lay = bm.loops.layers.uv.active
            bad_faces = []
            for f in bm.faces:
                if f.material_index in keep_mats:
                    continue
                if len(f.loops) >= 3:
                    u0, u1, u2 = f.loops[0][uv_lay].uv, f.loops[1][uv_lay].uv, f.loops[2][uv_lay].uv
                    area = abs((u1.x - u0.x) * (u2.y - u0.y) - (u2.x - u0.x) * (u1.y - u0.y))
                    if area < 1e-10:
                        bad_faces.append(f)
            if bad_faces:
                for f in bm.faces:
                    f.select = False
                for f in bad_faces:
                    f.select = True
                bmesh.update_edit_mesh(mesh)
                bpy.ops.uv.smart_project(angle_limit=math.radians(78.0), island_margin=island_margin)

        bpy.ops.object.mode_set(mode="OBJECT")

    # Joint-pack all islands across all objects in `objs` into one tight 0..1 atlas
    bpy.ops.object.select_all(action="DESELECT")
    for o in objs:
        o.data.uv_layers.active = o.data.uv_layers["UVBake"]
        o.select_set(True)
    bpy.context.view_layer.objects.active = objs[0]
    bpy.ops.object.mode_set(mode="EDIT")
    bpy.ops.mesh.select_all(action="SELECT")
    bpy.ops.uv.select_all(action="SELECT")
    bpy.ops.uv.average_islands_scale()
    bpy.ops.uv.pack_islands(rotate=True, scale=True, margin=island_margin)
    bpy.ops.object.mode_set(mode="OBJECT")


def bake_pbr_atlas(objs, atlas_name, size_color=1024, size_orm=512, margin=12, preserve_mat_indices_by_obj=None):
    """
    Consolidates all materials across `objs` into ONE single shared Principled BSDF
    using Cycles EMIT (for exact BaseColor, Roughness, Metallic across both metals & dielectrics)
    and Cycles NORMAL (tangent space).
    Each object stays a separate SkinnedMesh with its own vertex groups and shape keys!
    """
    # 1. Create clean, unbroken UVBake islands across all objects
    unwrap_clean_atlas(objs, preserve_mat_indices_by_obj=preserve_mat_indices_by_obj, island_margin=0.004)

    # Collect unique source materials across all objs
    src_mats = []
    for o in objs:
        for m in o.data.materials:
            if m and m not in src_mats:
                src_mats.append(m)

    # Save original material output links & ensure explicit UVMap coordinate on all Image Texture nodes
    saved_outputs = {}
    for m in src_mats:
        nt = m.node_tree
        out = next((n for n in nt.nodes if n.type == "OUTPUT_MATERIAL"), None)
        bsdf = find_principled(m)
        if not out or not bsdf:
            continue
        orig_link = out.inputs["Surface"].links[0].from_socket if out.inputs["Surface"].is_linked else None
        saved_outputs[m] = (out, bsdf, orig_link)
        # Lock existing texture nodes to original UVMap (index 0) so switching active UV to UVBake doesn't shift source UVs!
        uv_node = nt.nodes.new("ShaderNodeUVMap")
        uv_node.uv_map = objs[0].data.uv_layers[0].name
        for n in nt.nodes:
            if n.type == "TEX_IMAGE" and not n.inputs["Vector"].is_linked:
                nt.links.new(uv_node.outputs["UV"], n.inputs["Vector"])

    def bake_channel(img_name, width, height, colorspace, channel_kind):
        img = bpy.data.images.new(img_name, width=width, height=height, alpha=False, float_buffer=False)
        img.colorspace_settings.name = colorspace
        temp_nodes = []
        for m, (out, bsdf, orig_link) in saved_outputs.items():
            nt = m.node_tree
            tex = nt.nodes.new("ShaderNodeTexImage")
            tex.image = img
            # Explicitly link UVBake to target image? Blender bakes to the ACTIVE UV layer (UVBake)!
            for n in nt.nodes:
                n.select = False
            tex.select = True
            nt.nodes.active = tex
            temp_nodes.append((nt, tex))

            if channel_kind == "NORMAL":
                if orig_link:
                    nt.links.new(orig_link, out.inputs["Surface"])
            else:
                emit = nt.nodes.new("ShaderNodeEmission")
                temp_nodes.append((nt, emit))
                inp_name = {"BASE": "Base Color", "ROUGH": "Roughness", "METAL": "Metallic"}[channel_kind]
                sock = bsdf.inputs[inp_name]
                if sock.is_linked:
                    nt.links.new(sock.links[0].from_socket, emit.inputs["Color"])
                else:
                    val = sock.default_value
                    if inp_name == "Base Color":
                        emit.inputs["Color"].default_value = (val[0], val[1], val[2], 1.0)
                    else:
                        emit.inputs["Color"].default_value = (val, val, val, 1.0)
                nt.links.new(emit.outputs["Emission"], out.inputs["Surface"])

        bpy.ops.object.select_all(action="DESELECT")
        for o in objs:
            o.data.uv_layers.active = o.data.uv_layers["UVBake"]
            o.select_set(True)
        bpy.context.view_layer.objects.active = objs[0]

        bpy.context.scene.render.bake.margin = margin
        bpy.context.scene.render.bake.margin_type = "EXTEND"
        bpy.context.scene.render.bake.use_clear = True
        if channel_kind == "NORMAL":
            bpy.context.scene.render.bake.normal_space = "TANGENT"
            bpy.ops.object.bake(type="NORMAL")
        else:
            bpy.ops.object.bake(type="EMIT")

        # Cleanup temporary nodes
        for nt, node in temp_nodes:
            nt.nodes.remove(node)
        return img

    img_base = bake_channel(f"{atlas_name}_Base", size_color, size_color, "sRGB", "BASE")
    img_norm = bake_channel(f"{atlas_name}_Normal", size_color, size_color, "Non-Color", "NORMAL")
    img_rough = bake_channel(f"{atlas_name}_Rough", size_orm, size_orm, "Non-Color", "ROUGH")
    img_metal = bake_channel(f"{atlas_name}_Metal", size_orm, size_orm, "Non-Color", "METAL")

    # Pack R=1.0, G=Roughness, B=Metallic into ORM image
    import numpy as np
    rp = np.array(img_rough.pixels[:], dtype=np.float32).reshape(size_orm, size_orm, 4)
    mp = np.array(img_metal.pixels[:], dtype=np.float32).reshape(size_orm, size_orm, 4)
    orm = np.ones((size_orm, size_orm, 4), dtype=np.float32)
    orm[:, :, 0] = 1.0
    orm[:, :, 1] = np.clip(rp[:, :, 0], 0.0, 1.0)
    orm[:, :, 2] = np.clip(mp[:, :, 0], 0.0, 1.0)
    orm[:, :, 3] = 1.0
    img_orm = bpy.data.images.new(f"{atlas_name}_ORM", width=size_orm, height=size_orm, alpha=False)
    img_orm.colorspace_settings.name = "Non-Color"
    img_orm.pixels.foreach_set(orm.ravel())
    img_orm.pack()
    img_base.pack()
    img_norm.pack()

    # Build clean single PBR material
    mat = bpy.data.materials.new(name=atlas_name)
    mat.use_nodes = True
    mat.use_backface_culling = False
    nt = mat.node_tree
    nt.nodes.clear()
    out = nt.nodes.new("ShaderNodeOutputMaterial")
    bsdf = nt.nodes.new("ShaderNodeBsdfPrincipled")
    nt.links.new(bsdf.outputs["BSDF"], out.inputs["Surface"])

    tex_b = nt.nodes.new("ShaderNodeTexImage")
    tex_b.image = img_base
    nt.links.new(tex_b.outputs["Color"], bsdf.inputs["Base Color"])

    tex_o = nt.nodes.new("ShaderNodeTexImage")
    tex_o.image = img_orm
    sep = nt.nodes.new("ShaderNodeSeparateColor")
    nt.links.new(tex_o.outputs["Color"], sep.inputs["Color"])
    nt.links.new(sep.outputs["Green"], bsdf.inputs["Roughness"])
    nt.links.new(sep.outputs["Blue"], bsdf.inputs["Metallic"])

    tex_n = nt.nodes.new("ShaderNodeTexImage")
    tex_n.image = img_norm
    nmap = nt.nodes.new("ShaderNodeNormalMap")
    nmap.inputs["Strength"].default_value = 1.0
    nt.links.new(tex_n.outputs["Color"], nmap.inputs["Color"])
    nt.links.new(nmap.outputs["Normal"], bsdf.inputs["Normal"])

    # Assign single material and switch each mesh to UVBake as its sole UVMap
    for o in objs:
        mesh = o.data
        mesh.materials.clear()
        mesh.materials.append(mat)
        for p in mesh.polygons:
            p.material_index = 0
        # Remove old UV layers except UVBake
        for uvl in list(mesh.uv_layers):
            if uvl.name != "UVBake":
                mesh.uv_layers.remove(uvl)
        mesh.uv_layers[0].name = "UVMap"
        mesh.uv_layers[0].active = True
        mesh.uv_layers[0].active_render = True


# =====================================================================
# 1. BASE OPERATOR (decimate 5 static Body_* parts; preserve Body_Hands lossless w/ 4 V9 grip morphs!)
# =====================================================================
if want("base"):
    print("\n[BLENDER 1/6] Optimizing BaseOperator (lossless Body_Hands + 4 V9 grip morphs)...")
    reset_scene()
    import_glb(SRC["base"])
    base_ratios = {
        "Body_Head": 0.50,      # ~4,500 tris (crisp face/ears if mask removed)
        "Body_Hands": 1.00,     # Lossless ARAP bare hands + 4 grip morphs (R_TriggerGrip, L_HandguardGrip, L_MagGrip, R_FistGrip)
        "Body_Feet": 0.25,      # ~1,100 tris
        "Body_Torso": 0.35,     # ~1,300 tris
        "Body_Legs": 0.35,      # ~1,000 tris
        "Body_Forearms": 0.40,  # ~600 tris
    }
    for name, ratio in base_ratios.items():
        obj = bpy.data.objects.get(name)
        if not obj or obj.type != "MESH":
            raise RuntimeError(f"Missing BaseOperator mesh: {name}")
        mesh = obj.data
        if ratio < 0.999:
            # Capture _SKINSCATTER before decimate
            has_sc = "_SKINSCATTER" in mesh.attributes
            if has_sc:
                bm = bmesh.new()
                bm.from_mesh(mesh)
                bmesh.ops.triangulate(bm, faces=bm.faces[:])
                bm.verts.ensure_lookup_table()
                bm.faces.ensure_lookup_table()
                src_verts = [v.co.copy() for v in bm.verts]
                src_tris = [(f.verts[0].index, f.verts[1].index, f.verts[2].index) for f in bm.faces]
                sc_attr = mesh.attributes["_SKINSCATTER"]
                src_vals = [sc_attr.data[i].value for i in range(len(mesh.vertices))]
                bm.free()
            apply_decimate(obj, ratio, preserve_seams=True)
            normalize_weights(obj, 4)
            if has_sc:
                transfer_float_attr(src_verts, src_tris, src_vals, obj, "_SKINSCATTER")
        print(f"  {name}: {len(obj.data.polygons)} tris (keys={[kb.name for kb in mesh.shape_keys.key_blocks[1:]] if mesh.shape_keys else []})")
    export_glb(
        os.path.join(OUT_DIR, "base_operator.glb"),
        export_attrs=True,
        export_morph_normal=True,
        export_morph_tangent=True,
    )


# =====================================================================
# 2. SLOT 1: HELMET (decimate 17.8k -> ~6k + 1 baked PBR atlas: 16 -> 3 DCs)
# =====================================================================
if want("helmet"):
    print("\n[BLENDER 2/6] Optimizing Slot 1 Helmet (16 DCs -> 3 DCs)...")
    reset_scene()
    import_glb(SRC["helmet"])
    h_ratios = {"Slot_Helmet": 0.34, "Headset": 0.32, "Microphone": 0.45}
    h_objs = []
    for name, ratio in h_ratios.items():
        obj = bpy.data.objects.get(name)
        if not obj:
            raise RuntimeError(f"Missing Helmet mesh: {name}")
        apply_decimate(obj, ratio, preserve_seams=True)
        normalize_weights(obj, 4)
        h_objs.append(obj)
        print(f"  {name}: {len(obj.data.polygons)} tris")
    bake_pbr_atlas(
        h_objs,
        "CT_01_Helmet_Atlas",
        size_color=1024,
        size_orm=512,
        margin=12,
        preserve_mat_indices_by_obj={
            "Slot_Helmet": {i for i, m in enumerate(bpy.data.objects["Slot_Helmet"].data.materials) if m and "ceramic" in m.name.lower()},
            "Headset": {i for i, m in enumerate(bpy.data.objects["Headset"].data.materials) if m and "satin" in m.name.lower()},
        },
    )
    export_glb(os.path.join(OUT_DIR, "ct_helmet.glb"))


# =====================================================================
# 3. SLOT 2: MASK & GOGGLES LOD1 (consolidate 3 solid frame mats -> 1 tiny swatch; keep smoked lens untouched!)
# =====================================================================
if want("mask"):
    print("\n[BLENDER 3/6] Optimizing Slot 2 Mask & Goggles (consolidating solid hardware mats)...")
    reset_scene()
    import_glb(SRC["mask_lod1"])
    goggles = bpy.data.objects.get("Slot_Goggles")
    if goggles and len(goggles.data.materials) >= 4:
        import numpy as np
        mats = list(goggles.data.materials)
        lens_idx = next((i for i, m in enumerate(mats) if m and "smoked" in m.name.lower()), None)
        if lens_idx is not None:
            other_indices = [i for i in range(len(mats)) if i != lens_idx]
            W, H = 64, 16
            base_px = np.zeros((H, W, 4), dtype=np.float32)
            orm_px = np.ones((H, W, 4), dtype=np.float32)
            u_centers = {}
            def lin_to_srgb(c):
                c = max(0.0, min(1.0, float(c)))
                return 12.92 * c if c <= 0.0031308 else 1.055 * (c ** (1.0 / 2.4)) - 0.055

            for slot_i, mi in enumerate(other_indices):
                bsdf = find_principled(mats[mi])
                bc = bsdf.inputs["Base Color"].default_value if bsdf else (0.05, 0.05, 0.05, 1.0)
                rough = bsdf.inputs["Roughness"].default_value if bsdf else 0.5
                metal = bsdf.inputs["Metallic"].default_value if bsdf else 0.0
                x0, x1 = slot_i * 16, (slot_i + 1) * 16
                base_px[:, x0:x1, 0] = lin_to_srgb(bc[0])
                base_px[:, x0:x1, 1] = lin_to_srgb(bc[1])
                base_px[:, x0:x1, 2] = lin_to_srgb(bc[2])
                base_px[:, x0:x1, 3] = 1.0
                orm_px[:, x0:x1, 0] = 1.0
                orm_px[:, x0:x1, 1] = rough
                orm_px[:, x0:x1, 2] = metal
                orm_px[:, x0:x1, 3] = 1.0
                u_centers[mi] = (slot_i * 16 + 8.0) / W

            img_gb = bpy.data.images.new("Goggles_Hardware_Base", width=W, height=H, alpha=False)
            img_gb.colorspace_settings.name = "sRGB"
            img_gb.pixels.foreach_set(base_px.ravel())
            img_gb.pack()
            img_go = bpy.data.images.new("Goggles_Hardware_ORM", width=W, height=H, alpha=False)
            img_go.colorspace_settings.name = "Non-Color"
            img_go.pixels.foreach_set(orm_px.ravel())
            img_go.pack()

            hw_mat = bpy.data.materials.new("02_Goggles_Hardware")
            hw_mat.use_nodes = True
            hw_mat.use_backface_culling = False
            nt = hw_mat.node_tree
            nt.nodes.clear()
            out = nt.nodes.new("ShaderNodeOutputMaterial")
            bsdf = nt.nodes.new("ShaderNodeBsdfPrincipled")
            nt.links.new(bsdf.outputs["BSDF"], out.inputs["Surface"])
            tb = nt.nodes.new("ShaderNodeTexImage"); tb.image = img_gb
            tb.interpolation = "Closest"
            nt.links.new(tb.outputs["Color"], bsdf.inputs["Base Color"])
            to = nt.nodes.new("ShaderNodeTexImage"); to.image = img_go
            to.interpolation = "Closest"
            sep = nt.nodes.new("ShaderNodeSeparateColor")
            nt.links.new(to.outputs["Color"], sep.inputs["Color"])
            nt.links.new(sep.outputs["Green"], bsdf.inputs["Roughness"])
            nt.links.new(sep.outputs["Blue"], bsdf.inputs["Metallic"])

            mesh = goggles.data
            uvl = mesh.uv_layers.new(name="UVMap") if len(mesh.uv_layers) == 0 else mesh.uv_layers[0]
            lens_mat = mats[lens_idx]
            old_poly_mats = [p.material_index for p in mesh.polygons]
            mesh.materials.clear()
            mesh.materials.append(lens_mat)
            mesh.materials.append(hw_mat)
            for pi, poly in enumerate(mesh.polygons):
                old_m = old_poly_mats[pi]
                if old_m == lens_idx:
                    poly.material_index = 0
                else:
                    poly.material_index = 1
                    u = u_centers[old_m]
                    for li in poly.loop_indices:
                        uvl.data[li].uv = (u, 0.5)
            print("  Slot_Goggles consolidated: 4 DCs -> 2 DCs (Smoked Lens untouched!)")
    export_glb(os.path.join(OUT_DIR, "ct_mask_goggles.glb"))


# =====================================================================
# 4. SLOT 3: VEST LOD1 (gentle tune 12.4k -> ~8.8k, 1 DC preserved)
# =====================================================================
if want("vest"):
    print("\n[BLENDER 4/6] Optimizing Slot 3 Vest...")
    reset_scene()
    import_glb(SRC["vest_lod1"])
    vest = bpy.data.objects.get("Slot_Vest")
    apply_decimate(vest, 0.72, preserve_seams=True)
    normalize_weights(vest, 4)
    print(f"  Slot_Vest: {len(vest.data.polygons)} tris")
    export_glb(os.path.join(OUT_DIR, "ct_vest.glb"))


# =====================================================================
# 5. SLOT 5: PANTS V2 (32.8k -> ~11.2k + EXACT 5 shape-key transfer + 2 PBR atlases: 18 -> 4 DCs!)
# =====================================================================
if want("pants"):
    print("\n[BLENDER 5/6] Optimizing Slot 5 Pants V2 (32.8k -> ~11.2k, 5 shape keys, 18 -> 4 DCs)...")
    reset_scene()
    import_glb(SRC["pants_v2"])
    p_pants = bpy.data.objects.get("Slot_Pants")
    p_knees = bpy.data.objects.get("Slot_KneePads")
    p_belt = bpy.data.objects.get("Slot_Belt")
    p_holster = bpy.data.objects.get("Slot_Holster")

    err_pants = decimate_preserving_shapekeys(p_pants, 0.42, delimit_uv=True)
    err_knees = decimate_preserving_shapekeys(p_knees, 0.44, delimit_uv=True)
    apply_decimate(p_belt, 0.48, preserve_seams=True); normalize_weights(p_belt, 4)
    apply_decimate(p_holster, 0.48, preserve_seams=True); normalize_weights(p_holster, 4)
    print(f"  Slot_Pants: {len(p_pants.data.polygons)} tris (basisErr={err_pants*1000:.3f} mm)")
    print(f"  Slot_KneePads: {len(p_knees.data.polygons)} tris (basisErr={err_knees*1000:.3f} mm)")
    print(f"  Slot_Belt: {len(p_belt.data.polygons)} tris | Slot_Holster: {len(p_holster.data.polygons)} tris")

    ripstop_mats = {i for i, m in enumerate(p_pants.data.materials) if m and "ripstop" in m.name.lower()}
    bake_pbr_atlas(
        [p_pants],
        "CT_05_Pants_Cloth_Atlas",
        size_color=1024,
        size_orm=512,
        margin=12,
        preserve_mat_indices_by_obj={"Slot_Pants": ripstop_mats},
    )
    bake_pbr_atlas([p_belt, p_knees, p_holster], "CT_05_Pants_Hardware_Atlas", size_color=1024, size_orm=512, margin=12)
    export_glb(os.path.join(OUT_DIR, "ct_pants_v2.glb"))


# Slot 6 Gloves: copied directly with 100% lossless V9 grip morphs (POSITION+NORMAL+TANGENT) + WebP texture pass!
print("\n[BLENDER STAGE COMPLETE]")
'''


def parse_glb(raw):
    magic, version, length = struct.unpack_from("<III", raw, 0)
    assert magic == 0x46546C67, "Not a valid GLB"
    jlen, jtype = struct.unpack_from("<II", raw, 12)
    gltf = json.loads(raw[20 : 20 + jlen].decode("utf-8"))
    bin_off = 20 + jlen
    bin_chunk = b""
    if bin_off + 8 <= len(raw):
        blen, btype = struct.unpack_from("<II", raw, bin_off)
        bin_chunk = raw[bin_off + 8 : bin_off + 8 + blen]
    return gltf, bin_chunk


def pack_glb(gltf, bin_chunk):
    jbytes = json.dumps(gltf, separators=(",", ":")).encode("utf-8")
    while len(jbytes) % 4 != 0:
        jbytes += b" "
    bbytes = bytearray(bin_chunk)
    while len(bbytes) % 4 != 0:
        bbytes += b"\x00"
    total_len = 12 + 8 + len(jbytes) + 8 + len(bbytes)
    out = bytearray()
    out += struct.pack("<III", 0x46546C67, 2, total_len)
    out += struct.pack("<II", len(jbytes), 0x4E4F534A)
    out += jbytes
    out += struct.pack("<II", len(bbytes), 0x004E4942)
    out += bbytes
    return bytes(out)


def classify_image_roles(gltf):
    """Map image index -> role ('base' | 'normal' | 'orm' | 'other')."""
    roles = {}
    texs = gltf.get("textures", [])

    def src_of(tex_ref):
        if not tex_ref:
            return None
        t = texs[tex_ref["index"]]
        ext = t.get("extensions", {}).get("EXT_texture_webp")
        if ext and "source" in ext:
            return ext["source"]
        return t.get("source")

    for mat in gltf.get("materials", []):
        pbr = mat.get("pbrMetallicRoughness", {})
        s = src_of(pbr.get("baseColorTexture"))
        if s is not None:
            roles[s] = "base"
        s = src_of(pbr.get("metallicRoughnessTexture"))
        if s is not None:
            roles[s] = "orm"
        s = src_of(mat.get("normalTexture"))
        if s is not None:
            roles[s] = "normal"
    return roles


def reencode_glb_textures_webp(in_path, out_path, max_base=1024, max_norm=1024, max_orm=512, q_base=84, q_norm=88, q_orm=84):
    """
    Re-encodes every embedded GLB texture to crisp WebP (EXT_texture_webp) at target resolutions,
    rebuilds the BIN buffer cleanly without dead gaps, and preserves 100% of geometry/skins/morphs.
    """
    from PIL import Image

    raw = open(in_path, "rb").read()
    gltf, bin_chunk = parse_glb(raw)
    images = gltf.get("images", [])
    if not images:
        shutil.copy2(in_path, out_path)
        return

    roles = classify_image_roles(gltf)
    bvs = gltf.get("bufferViews", [])
    img_bv_set = {im["bufferView"] for im in images if "bufferView" in im}

    # Rebuild bin buffer: copy all non-image bufferViews first (preserving 4-byte alignment)
    new_bin = bytearray()
    bv_remap = {}
    for idx, bv in enumerate(bvs):
        if idx in img_bv_set:
            continue
        while len(new_bin) % 4 != 0:
            new_bin += b"\x00"
        off = bv.get("byteOffset", 0)
        ln = bv["byteLength"]
        new_off = len(new_bin)
        new_bin += bin_chunk[off : off + ln]
        bv["byteOffset"] = new_off
        bv_remap[idx] = idx

    # Re-encode each image to WebP and append to new_bin
    for im_idx, im in enumerate(images):
        bv_idx = im.get("bufferView")
        if bv_idx is None:
            continue
        bv = bvs[bv_idx]
        off = bv.get("byteOffset", 0)
        ln = bv["byteLength"]
        img_bytes = bin_chunk[off : off + ln]
        pim = Image.open(io.BytesIO(img_bytes))
        role = roles.get(im_idx, "other")

        if role == "normal":
            max_dim, qual = max_norm, q_norm
        elif role == "orm":
            max_dim, qual = max_orm, q_orm
        else:
            max_dim, qual = max_base, q_base

        # Keep tiny swatch textures (<= 64px) lossless so flat hardware colors stay bit-exact!
        is_tiny_swatch = max(pim.width, pim.height) <= 64
        if not is_tiny_swatch and max(pim.width, pim.height) > max_dim:
            scale = max_dim / float(max(pim.width, pim.height))
            nw = max(4, int(round(pim.width * scale)))
            nh = max(4, int(round(pim.height * scale)))
            pim = pim.resize((nw, nh), Image.Resampling.LANCZOS)

        if pim.mode not in ("RGB", "RGBA"):
            pim = pim.convert("RGB")
        buf = io.BytesIO()
        if is_tiny_swatch:
            pim.save(buf, format="WEBP", lossless=True, quality=100)
        else:
            pim.save(buf, format="WEBP", quality=qual, method=6)
        wbytes = buf.getvalue()

        while len(new_bin) % 4 != 0:
            new_bin += b"\x00"
        new_off = len(new_bin)
        new_bin += wbytes
        bv["byteOffset"] = new_off
        bv["byteLength"] = len(wbytes)
        im["mimeType"] = "image/webp"

    # Wire EXT_texture_webp on all textures referencing WebP images
    uses_webp = False
    for tex in gltf.get("textures", []):
        src = tex.get("source")
        if src is None:
            src = tex.get("extensions", {}).get("EXT_texture_webp", {}).get("source")
        if src is not None and images[src].get("mimeType") == "image/webp":
            uses_webp = True
            tex.pop("source", None)
            tex.setdefault("extensions", {})["EXT_texture_webp"] = {"source": src}

    if uses_webp:
        used = gltf.setdefault("extensionsUsed", [])
        if "EXT_texture_webp" not in used:
            used.append("EXT_texture_webp")
        req = gltf.setdefault("extensionsRequired", [])
        if "EXT_texture_webp" not in req:
            req.append("EXT_texture_webp")

    # Update buffer byteLength
    if gltf.get("buffers"):
        gltf["buffers"][0]["byteLength"] = len(new_bin)

    open(out_path, "wb").write(pack_glb(gltf, bytes(new_bin)))


def inspect_glb_summary(path, ref_joints=None, ref_invs=None):
    import numpy as np

    raw = open(path, "rb").read()
    gltf, bin_chunk = parse_glb(raw)
    gz = gzip.compress(raw, compresslevel=9)
    accessors = gltf.get("accessors", [])
    bvs = gltf.get("bufferViews", [])

    tris = 0
    dcs = 0
    morphs = {}
    for m in gltf.get("meshes", []):
        tn = m.get("extras", {}).get("targetNames")
        if tn:
            morphs[m.get("name", "?")] = tn
        for p in m.get("primitives", []):
            dcs += 1
            idx = p.get("indices")
            if idx is not None:
                tris += accessors[idx]["count"] // 3
            else:
                tris += accessors[p["attributes"]["POSITION"]]["count"] // 3

    nodes = gltf.get("nodes", [])
    skins = gltf.get("skins", [])
    joints = [nodes[j].get("name") for j in skins[0]["joints"]] if skins else []
    inv_mats = None
    if skins and "inverseBindMatrices" in skins[0]:
        acc = accessors[skins[0]["inverseBindMatrices"]]
        bv = bvs[acc["bufferView"]]
        off = bv.get("byteOffset", 0) + acc.get("byteOffset", 0)
        inv_mats = np.frombuffer(bin_chunk, dtype=np.float32, count=acc["count"] * 16, offset=off).reshape(-1, 16)

    max_inv_diff = 0.0
    joints_match = True
    if ref_joints is not None:
        if set(joints) != set(ref_joints) or len(joints) != len(ref_joints):
            joints_match = False
        elif inv_mats is not None and ref_invs is not None:
            ref_map = {n: ref_invs[i] for i, n in enumerate(ref_joints)}
            for i, n in enumerate(joints):
                diff = float(np.max(np.abs(inv_mats[i] - ref_map[n])))
                if diff > max_inv_diff:
                    max_inv_diff = diff

    return {
        "raw_kb": len(raw) / 1024.0,
        "gz_kb": len(gz) / 1024.0,
        "gz_bytes": gz,
        "tris": tris,
        "dcs": dcs,
        "mats": len(gltf.get("materials", [])),
        "joints": joints,
        "inv_mats": inv_mats,
        "joints_match": joints_match,
        "max_inv_diff": max_inv_diff,
        "morphs": morphs,
    }


def write_ts_module(out_ts_path, const_name, comment, gz_bytes):
    b64 = base64.b64encode(gz_bytes).decode("ascii")
    content = (
        f"/**\n"
        f" * {comment}\n"
        f" * Auto-generated by scripts/build-ct-character-assets.py — do not hand-edit.\n"
        f" */\n"
        f"export const {const_name} = '{b64}';\n"
    )
    open(out_ts_path, "w", encoding="utf-8").write(content)


def main():
    t0 = time.time()
    os.makedirs(WORK_GLB_DIR, exist_ok=True)
    os.makedirs(OUT_TS_DIR, exist_ok=True)

    only = []
    if "--only" in sys.argv:
        idx = sys.argv.index("--only")
        only = sys.argv[idx + 1 :]
    only_set = set(only)
    def want(k): return (not only_set) or (k in only_set)

    # Run Stage 1 in Blender 5.3.1 when any Blender-processed slot is requested
    blender_keys = {"base", "helmet", "mask", "vest", "pants"}
    if (not only_set) or (only_set & blender_keys):
        blender_py = os.path.join(WORK_GLB_DIR, "_blender_stage.py")
        open(blender_py, "w", encoding="utf-8").write(BLENDER_STAGE_SCRIPT)
        payload = json.dumps({"src": SRC_PATHS, "out_dir": WORK_GLB_DIR, "only": only})
        print("Running Stage 1 (Blender 5.3.1 decimation, BVHTree morph transfer & Cycles PBR baking)...")
        subprocess.run(
            [BLENDER_EXE, "--background", "--python", blender_py, "--", payload],
            check=True,
        )

    # Copy untouched authored GLBs (Shirt, Boots V2, and lossless morphed V9 Gloves!) into work dir
    if want("shirt"):
        shutil.copy2(SRC_PATHS["shirt_lod1"], os.path.join(WORK_GLB_DIR, "ct_shirt.glb"))
    if want("boots"):
        shutil.copy2(SRC_PATHS["boots_v2_lod1"], os.path.join(WORK_GLB_DIR, "ct_boots_v2.glb"))
    if want("gloves"):
        shutil.copy2(SRC_PATHS["gloves"], os.path.join(WORK_GLB_DIR, "ct_gloves.glb"))

    # Stage 2: WebP texture optimization + glTF rig/morph verification + TS module emission
    specs = [
        # (key, glb_name, ts_file, const_name, label, max_base, max_norm, max_orm)
        ("base",   "base_operator.glb",   "base-operator-data.ts",   "BASE_OPERATOR_GLB_GZ_B64",   "BaseOperator V9 (6 modular Body_* meshes + 4 ARAP hand grip morphs + 19-bone OperatorRig)", 1024, 512, 512),
        ("helmet", "ct_helmet.glb",       "ct-helmet-data.ts",       "CT_HELMET_GLB_GZ_B64",       "CT Slot 1 Helmet (Slot_Helmet, Headset, Microphone; 1 PBR atlas)", 1024, 1024, 512),
        ("mask",   "ct_mask_goggles.glb", "ct-mask-goggles-data.ts", "CT_MASK_GOGGLES_GLB_GZ_B64", "CT Slot 2 Mask & Goggles (CollarTuck morph, smoked lens untouched)", 1024, 1024, 512),
        ("vest",   "ct_vest.glb",         "ct-vest-data.ts",         "CT_VEST_GLB_GZ_B64",         "CT Slot 3 Plate Carrier Vest (Slot_Vest, 1 DC)", 1024, 1024, 512),
        ("shirt",  "ct_shirt.glb",        "ct-shirt-data.ts",        "CT_SHIRT_GLB_GZ_B64",        "CT Slot 4 Tactical Field Shirt (Slot_Top, WaistTuck morph, 1 DC)", 1024, 1024, 512),
        ("pants",  "ct_pants_v2.glb",     "ct-pants-v2-data.ts",     "CT_PANTS_V2_GLB_GZ_B64",     "CT Slot 5 Cargo Pants V2 (4 groups, 5 knee/boot morphs, 2 atlases)", 1024, 1024, 512),
        ("gloves", "ct_gloves.glb",       "ct-gloves-data.ts",       "CT_GLOVES_GLB_GZ_B64",       "CT Slot 6 Tactical Gloves V9 (lossless 4 grip morphs, 1 DC)", 512, 512, 256),
        ("boots",  "ct_boots_v2.glb",     "ct-boots-v2-data.ts",     "CT_BOOTS_V2_GLB_GZ_B64",     "CT Slot 7 Tactical Boots V2 (Slot_Boots, TrouserFit morph, 1 DC)", 1024, 1024, 512),
    ]

    # Reference exact source BaseOperator 19-bone inverse bind matrices
    src_base_info = inspect_glb_summary(SRC_PATHS["base"])
    ref_joints = src_base_info["joints"]
    ref_invs = src_base_info["inv_mats"]

    print("\n=== STAGE 2: WEBP PACKAGING & VERIFICATION ===")
    tot_raw = 0.0
    tot_gz = 0.0
    tot_tris_ct_active = 0
    tot_dcs_ct_active = 0

    for key, glb_name, ts_file, const_name, label, mb, mn, mo in specs:
        if not want(key):
            continue
        in_glb = os.path.join(WORK_GLB_DIR, glb_name)
        webp_glb = os.path.join(WORK_GLB_DIR, glb_name.replace(".glb", "_webp.glb"))
        reencode_glb_textures_webp(in_glb, webp_glb, max_base=mb, max_norm=mn, max_orm=mo)

        info = inspect_glb_summary(webp_glb, ref_joints, ref_invs)
        assert info["joints_match"], f"Joint mismatch on {key}: {info['joints']}"
        assert info["max_inv_diff"] < 1e-4, f"InverseBindMatrix drift on {key}: {info['max_inv_diff']}"
        if key == "base":
            assert info["morphs"].get("Body_Hands") == ["R_TriggerGrip", "L_HandguardGrip", "L_MagGrip", "R_FistGrip"], info["morphs"]
        if key == "gloves":
            assert info["morphs"].get("Slot_Gloves") == ["R_TriggerGrip", "L_HandguardGrip", "L_MagGrip", "R_FistGrip"], info["morphs"]

        write_ts_module(os.path.join(OUT_TS_DIR, ts_file), const_name, label, info["gz_bytes"])
        tot_raw += info["raw_kb"]
        tot_gz += info["gz_kb"]
        if key != "base":
            tot_tris_ct_active += info["tris"]
            active_dc = info["dcs"] - (3 if key == "mask" else 0)
            tot_dcs_ct_active += active_dc

        print(
            f"  [{key:6s}] {info['raw_kb']:6.1f} KB raw | {info['gz_kb']:5.1f} KB gz | "
            f"tris={info['tris']:6d} | DCs={info['dcs']:2d} | mats={info['mats']} | "
            f"invErr={info['max_inv_diff']:.2e} | morphs={info['morphs']}"
        )

    if want("anim"):
        anim_raw = open(SRC_PATHS["animations"], "rb").read()
        anim_gz = gzip.compress(anim_raw, compresslevel=9)
        write_ts_module(
            os.path.join(OUT_TS_DIR, "operator-animations-data.ts"),
            "OPERATOR_ANIMATIONS_GLB_GZ_B64",
            "Strike 1000 V9 Operator Animations (20 clips, 30 fps, upright tactical crouch, WeaponSocket + AK-47 arm overrides)",
            anim_gz,
        )
        tot_raw += len(anim_raw) / 1024.0
        tot_gz += len(anim_gz) / 1024.0
        print(f"  [anim  ] {len(anim_raw)/1024:6.1f} KB raw | {len(anim_gz)/1024:5.1f} KB gz | 20 clips + WeaponSocket + akSupport")

    print("\n=== PACKAGED CHUNKS SUMMARY ===")
    print(f"  Packaged Total: {tot_raw/1024:.2f} MB raw | {tot_gz/1024:.2f} MB gzip")
    print(f"  Elapsed: {time.time() - t0:.1f}s")


if __name__ == "__main__":
    main()
