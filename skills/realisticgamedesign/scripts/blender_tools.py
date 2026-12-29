"""Blender on the command line: quad remesh, bevels, UVs, high to low baking, LODs and GLB export.

Runs in three ways:
  blender -b -P blender_tools.py -- model.glb --faces 4000 --size 2048 --out model_game.glb
  python blender_tools.py model.glb --faces 4000 ...      after: pip install bpy   (Blender as a Python module)
  import blender_tools as bt                              from your own script, or through a Blender MCP server

Tested with Blender 5.3. The steps are functions, so an agent can call only the ones it needs.
"""
import argparse, json, math, os, sys

import bpy
import bmesh
import numpy as np
from mathutils import Vector
from mathutils.bvhtree import BVHTree

MAPS = ("normal", "ao", "curvature", "thickness", "position", "color", "roughness", "metallic", "emission")


# --- Scene helpers -------------------------------------------------------------------------------------
def reset():
    bpy.ops.wm.read_factory_settings(use_empty=True)


def select(objects, active=None):
    bpy.context.view_layer.update()
    for o in bpy.context.view_layer.objects:
        if o:
            o.select_set(False)
    for o in objects:
        o.hide_set(False)
        o.select_set(True)
    bpy.context.view_layer.objects.active = active or objects[0]


def duplicate(obj, name):
    o = obj.copy()
    o.data = obj.data.copy()
    o.name = o.data.name = name
    bpy.context.scene.collection.objects.link(o)
    return o


def apply_modifiers(obj):
    select([obj])
    bpy.ops.object.convert(target="MESH")
    return bpy.context.view_layer.objects.active


def load(path):
    """Imports a model and returns its meshes with transforms applied."""
    ext, before = os.path.splitext(path)[1].lower(), set(bpy.data.objects)
    if ext in (".glb", ".gltf"):
        bpy.ops.import_scene.gltf(filepath=path)
    elif ext == ".fbx":
        bpy.ops.import_scene.fbx(filepath=path)
    elif ext == ".obj":
        bpy.ops.wm.obj_import(filepath=path)
    elif ext == ".stl":
        bpy.ops.wm.stl_import(filepath=path)
    elif ext == ".ply":
        bpy.ops.wm.ply_import(filepath=path)
    elif ext == ".blend":
        with bpy.data.libraries.load(path) as (src, dst):
            dst.objects = src.objects
        for o in dst.objects:
            bpy.context.scene.collection.objects.link(o)
    else:
        raise SystemExit(f"Unknown file type: {ext}")
    meshes = [o for o in bpy.data.objects if o not in before and o.type == "MESH"]
    select(meshes)
    bpy.ops.object.parent_clear(type="CLEAR_KEEP_TRANSFORM")
    bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)  # an unapplied scale distorts bevels, UVs and bakes
    return meshes


def join(objects, name):
    select(objects)
    if len(objects) > 1:
        bpy.ops.object.join()
    o = bpy.context.view_layer.objects.active
    o.name = o.data.name = name
    return o


# --- Clean up and topology --------------------------------------------------------------------------------
def clean(obj, distance=0.0001):
    """Merge doubles, drop loose and zero-area parts, make all normals point outwards."""
    bm = bmesh.new()
    bm.from_mesh(obj.data)
    bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=distance)
    bmesh.ops.dissolve_degenerate(bm, edges=bm.edges, dist=distance)
    bmesh.ops.delete(bm, geom=[v for v in bm.verts if not v.link_faces], context="VERTS")
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    bm.to_mesh(obj.data)
    bm.free()
    obj.data.update()
    return obj


def make_manifold(obj):
    """Where more than two faces share an edge, or two sheets touch in one point, cut the spot out and close it again.
    One such edge in 17,000 faces is enough for QuadriFlow to refuse the whole mesh. Open rims stay open."""
    bm = bmesh.new()
    bm.from_mesh(obj.data)
    fixed = 0
    for _ in range(5):
        bad = {v for e in bm.edges if len(e.link_faces) > 2 for v in e.verts}
        bad |= {v for v in bm.verts if v.link_faces and sum(e.is_boundary for e in v.link_edges) > 2}
        if not bad:
            break
        fixed += len(bad)
        rims = {e for e in bm.edges if e.is_boundary}
        bmesh.ops.delete(bm, geom=list({f for v in bad for f in v.link_faces}), context="FACES")
        bmesh.ops.delete(bm, geom=[v for v in bm.verts if not v.link_faces], context="VERTS")
        holes = [e for e in bm.edges if e.is_valid and e.is_boundary and e not in rims]
        bmesh.ops.holes_fill(bm, edges=holes, sides=0)
    bmesh.ops.triangulate(bm, faces=[f for f in bm.faces if len(f.verts) > 4])
    bm.to_mesh(obj.data)
    bm.free()
    obj.data.update()
    return fixed


def is_closed(obj):
    bm = bmesh.new()
    bm.from_mesh(obj.data)
    ok = all(e.is_manifold for e in bm.edges)
    bm.free()
    return ok


def resize(obj, k):
    a = np.empty(len(obj.data.vertices) * 3, "f4")
    obj.data.vertices.foreach_get("co", a)
    obj.data.vertices.foreach_set("co", a * k)
    obj.data.update()


def _rings(bm):
    """Every open edge loop as (edges, centre, length)."""
    left, out = {e for e in bm.edges if e.is_boundary}, []
    while left:
        ring, todo = [], [left.pop()]
        while todo:
            e = todo.pop()
            ring.append(e)
            near = {n for v in e.verts for n in v.link_edges if n in left}
            left -= near
            todo += near
        out.append((ring, sum((v.co for e in ring for v in e.verts), Vector()) / (2 * len(ring)), sum(e.calc_length() for e in ring)))
    return out


def close_holes(low, high, sides=6):
    """QuadriFlow sometimes forgets a face or two, mostly beside an open rim, or leaves one lying around alone. Removes the
    loose ones and closes gaps of a few edges, but only where the high mesh has no opening of about that size."""
    bm = bmesh.new()
    bm.from_mesh(high.data)
    real = [(c, length) for _, c, length in _rings(bm)]
    bm.free()
    bm = bmesh.new()
    bm.from_mesh(low.data)
    crumbs = [f for f in bm.faces if sum(len(e.link_faces) - 1 for e in f.edges) == 0]  # faces without any neighbour
    bmesh.ops.delete(bm, geom=crumbs, context="FACES")
    holes = [e for ring, c, length in _rings(bm) if len(ring) <= sides and not any((c - k).length < length and 0.7 < n / length < 1.4 for k, n in real) for e in ring]
    if holes:
        new = bmesh.ops.holes_fill(bm, edges=holes, sides=sides)["faces"]
        bmesh.ops.poke(bm, faces=[f for f in new if len(f.verts) > 4])
        bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    bm.to_mesh(low.data)
    low.data.update()
    bm.free()
    return len(holes)


def gap(high, low, points=6000):
    """How far the low mesh misses the high one at its worst spot (99.8th percentile, metres). A hole or a lost brim shows up here."""
    tree = BVHTree.FromObject(low, bpy.context.evaluated_depsgraph_get())
    v = high.data.vertices
    picks = np.random.default_rng(1).choice(len(v), min(points, len(v)), replace=False)
    d = [tree.find_nearest(v[int(i)].co)[3] or 0.0 for i in picks]
    return float(np.percentile(d, 99.8))


def _half(obj):
    """Cuts the mesh along x = 0 and keeps the +x side."""
    bm = bmesh.new()
    bm.from_mesh(obj.data)
    cut = bmesh.ops.bisect_plane(bm, geom=[*bm.verts, *bm.edges, *bm.faces], plane_co=(0, 0, 0), plane_no=(1, 0, 0), clear_inner=True)["geom_cut"]
    for v in cut:
        if isinstance(v, bmesh.types.BMVert):
            v.co.x = 0
    bm.to_mesh(obj.data)
    bm.free()


def _mirror(obj, reach, closed):
    """Puts the open rim back on x = 0 and adds the other side, joined along that line. closed: every rim comes from the cut."""
    bm = bmesh.new()
    bm.from_mesh(obj.data)
    for v in bm.verts:
        if v.is_boundary and (closed or abs(v.co.x) < reach):
            v.co.x = 0
    bmesh.ops.mirror(bm, geom=[*bm.verts, *bm.edges, *bm.faces], axis="X", merge_dist=reach * 1e-3)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    bm.to_mesh(obj.data)
    bm.free()


def quad_remesh(high, faces=4000, name=None, sharp=True, symmetry=False, voxel=None):
    """A new all-quad mesh that follows the form (QuadriFlow). voxel: size of a voxel remesh that first fuses
    overlapping or open parts into one skin; None decides by itself, 0 forbids it. symmetry: for models that are the same
    left and right of x = 0; one half is remeshed and mirrored, so an edge loop runs down the middle of a face. QuadriFlow may refuse a mesh or lose
    a thin rim and accept almost the same mesh, so several settings are tried and the closest result is kept."""
    size = max(high.dimensions)
    fuse = voxel or (voxel is None and not is_closed(high) and size / 220)
    k = 10 / size  # QuadriFlow treats edges below 0.1 mm as broken, so small models are worked on enlarged
    edge = math.sqrt(sum(p.area for p in high.data.polygons) / faces)
    # (voxel size, face count, smoothing): fine relief such as knitting only confuses the direction of the quads
    tries = [(1, 1, 5), (0.88, 1, 9), (1.14, 1, 3), (0.8, 1.1, 14), (1.3, 1, 7), (0.7, 1.2, 20)] if fuse else [(0, 1, 0), (0, 1.07, 0), (0, 0.94, 3), (0, 1.13, 6), (0, 0.86, 10), (0, 1.25, 16)]
    best, miss, closed = None, 1e9, is_closed(high)
    for factor, amount, soft in tries:
        low = duplicate(high, "quads")
        for m in list(low.modifiers):
            low.modifiers.remove(m)
        resize(low, k)
        if factor:
            select([low])
            low.data.remesh_voxel_size = fuse * factor * k
            bpy.ops.object.voxel_remesh()
        if soft and not sharp:
            m = low.modifiers.new("soft", "SMOOTH")
            m.factor, m.iterations = 0.5, soft
            low = apply_modifiers(low)
        if not factor:
            make_manifold(low)
        if symmetry:
            _half(low)
        select([low])
        result = bpy.ops.object.quadriflow_remesh(target_faces=int(faces * amount * (0.5 if symmetry else 1)), use_preserve_sharp=sharp, use_preserve_boundary=True, use_mesh_symmetry=False, smooth_normals=True)
        if "FINISHED" not in result or len(low.data.polygons) < faces * (0.1 if symmetry else 0.2):
            bpy.data.objects.remove(low)
            continue
        resize(low, 1 / k)
        snap(low, high)
        if symmetry:
            _mirror(low, edge * 0.6, bool(factor) or closed)
        close_holes(low, high)
        unfold(low, high)
        off = gap(high, low)
        if off < miss:
            if best:
                bpy.data.objects.remove(best)
            best, miss = low, off
        else:
            bpy.data.objects.remove(low)
        if miss < edge * 0.6:
            break
    if best is None:  # it refused every time: reduce, then join triangles to quads
        best = duplicate(high, "quads")
        m = best.modifiers.new("decimate", "DECIMATE")
        m.ratio = min(1, faces * 2 / max(1, sum(len(p.vertices) - 2 for p in best.data.polygons)))
        best = apply_modifiers(best)
        bm = bmesh.new()
        bm.from_mesh(best.data)
        bmesh.ops.join_triangles(bm, faces=bm.faces, angle_face_threshold=math.radians(40), angle_shape_threshold=math.radians(40))
        bm.to_mesh(best.data)
        bm.free()
        snap(best, high)
    best["gap"] = round(miss, 5) if miss < 1e8 else 0.0
    best.name = best.data.name = name or high.name + "_low"
    best.data.shade_smooth()
    return best


def snap(low, high):
    """Puts the vertices of the low mesh back on the surface of the high one."""
    m = low.modifiers.new("snap", "SHRINKWRAP")
    m.target, m.wrap_method = high, "NEAREST_SURFACEPOINT"
    return apply_modifiers(low)


def bent(f, tree):
    """How many corners of a face point into the model. Above 0 it lies on its back or is folded in on itself."""
    n = tree.find_nearest(f.calc_center_median())[1]
    p = [v.co for v in f.verts]
    k = len(p)
    return sum((p[(i + 1) % k] - p[i]).cross(p[i - 1] - p[i]).dot(n) <= 0 for i in range(k)) if n else 0


def unfold(low, high, rounds=24):
    """After remeshing and snapping, a few quads can lie folded over their neighbours; in the game they are black triangles.
    Moves single points towards the middle of their neighbours, on the surface, and only where that straightens a face.
    Returns the number of faces that are still bent."""
    tree = BVHTree.FromObject(high, bpy.context.evaluated_depsgraph_get())
    bm = bmesh.new()
    bm.from_mesh(low.data)
    for turn in range(rounds):
        left = [f for f in bm.faces if bent(f, tree)]
        if not left:
            break
        for v in {v for f in left for v in f.verts}:
            rim = [e for e in v.link_edges if e.is_boundary]  # points on an open rim slide along it
            if rim and len(rim) != 2:
                continue
            old, was = v.co.copy(), sum(bent(f, tree) for f in v.link_faces)
            goal = sum((e.other_vert(v).co for e in (rim or v.link_edges)), Vector()) / len(rim or v.link_edges)
            for step in (0.3, 0.6, 1.0):
                c = old.lerp(goal, step)
                if not rim:
                    spot, up = tree.find_nearest(c)[:2]
                    if spot is not None and up.dot(v.normal) > 0:  # in thin parts the nearest point may be on the other side
                        c = spot
                v.co = c
                now = sum(bent(f, tree) for f in v.link_faces)
                if now < was or (now == was and turn > 5):
                    break
            else:
                v.co = old
    left = sum(bent(f, tree) > 0 for f in bm.faces)
    bm.to_mesh(low.data)
    low.data.update()
    bm.free()
    return left


def hard_surface(obj, bevel=0.01, segments=2, angle=30):
    """For machines and buildings: small bevels on hard edges plus weighted normals, so flat sides stay flat."""
    obj.data.shade_smooth()
    b = obj.modifiers.new("bevel", "BEVEL")
    b.width, b.segments, b.limit_method, b.angle_limit = bevel, segments, "ANGLE", math.radians(angle)
    b.harden_normals = True
    w = obj.modifiers.new("weighted", "WEIGHTED_NORMAL")
    w.keep_sharp, w.weight = True, 75
    return apply_modifiers(obj)


# --- UVs -------------------------------------------------------------------------------------------------
def seams_by_angle(obj, angle=60):
    bm = bmesh.new()
    bm.from_mesh(obj.data)
    for e in bm.edges:
        e.seam = len(e.link_faces) == 2 and e.calc_face_angle(0) > math.radians(angle)
    bm.to_mesh(obj.data)
    bm.free()


def seams_by_region(obj, region):
    """region(centre, normal) returns any value; a seam runs wherever two neighbouring faces differ. This is how
    a tailor cuts cloth: front and back, inner and outer sleeve."""
    bm = bmesh.new()
    bm.from_mesh(obj.data)
    tag = {f.index: region(f.calc_center_median(), f.normal) for f in bm.faces}
    for e in bm.edges:
        e.seam = len(e.link_faces) != 2 or tag[e.link_faces[0].index] != tag[e.link_faces[1].index]
    bm.to_mesh(obj.data)
    bm.free()


def unwrap(objects, method="auto", margin=0.006, angle=66):
    """UVs for one or several objects that share a texture. method: 'smart' cuts by angle, 'seams' uses marked
    seams with the minimum-stretch solver, 'auto' takes seams when there are any. Islands get equal texel density."""
    objects = objects if isinstance(objects, (list, tuple)) else [objects]
    for o in objects:
        if not o.data.uv_layers:
            o.data.uv_layers.new(name="UVMap")
        marked = any(e.use_seam for e in o.data.edges)
        select([o])
        bpy.ops.object.mode_set(mode="EDIT")
        bpy.ops.mesh.select_all(action="SELECT")
        if method == "smart" or (method == "auto" and not marked):
            bpy.ops.uv.smart_project(angle_limit=math.radians(angle), island_margin=margin, area_weight=0.6)
        else:
            try:
                bpy.ops.uv.unwrap(method="MINIMUM_STRETCH", fill_holes=True, margin=margin)
            except (TypeError, RuntimeError):
                bpy.ops.uv.unwrap(method="ANGLE_BASED", margin=margin)
        bpy.ops.object.mode_set(mode="OBJECT")
    pack(objects, margin)
    return objects


def pack(objects, margin=0.006, weights=None):
    """Equal texel density everywhere, then pack. weights: {object name: factor}; a face deserves more pixels than a sole."""
    select(objects)
    bpy.ops.object.mode_set(mode="EDIT")
    bpy.ops.mesh.select_all(action="SELECT")
    bpy.ops.uv.select_all(action="SELECT")
    bpy.ops.uv.average_islands_scale()
    bpy.ops.object.mode_set(mode="OBJECT")
    for o in objects:
        k = (weights or {}).get(o.name, 1)
        if k != 1:
            uv = o.data.uv_layers.active.data
            a = np.empty(len(uv) * 2, "f4")
            uv.foreach_get("uv", a)
            uv.foreach_set("uv", a * k)
    select(objects)
    bpy.ops.object.mode_set(mode="EDIT")
    bpy.ops.mesh.select_all(action="SELECT")
    bpy.ops.uv.select_all(action="SELECT")
    bpy.ops.uv.pack_islands(margin=margin, rotate=True, shape_method="CONCAVE")
    bpy.ops.object.mode_set(mode="OBJECT")


# --- Baking ------------------------------------------------------------------------------------------------
def _cycles(samples):
    s = bpy.context.scene
    s.render.engine = "CYCLES"
    s.cycles.samples = samples
    s.cycles.use_denoising = False
    prefs = bpy.context.preferences.addons.get("cycles")
    if prefs:  # use the graphics card when there is one
        for kind in ("OPTIX", "CUDA", "HIP", "METAL", "ONEAPI"):
            try:
                prefs.preferences.compute_device_type = kind
                prefs.preferences.get_devices()
                if any(d.use for d in prefs.preferences.devices if d.type != "CPU"):
                    s.cycles.device = "GPU"
                    return
            except TypeError:
                pass
    s.cycles.device = "CPU"


def _emit(objects, build):
    """Gives the objects a temporary material whose emission shows a value, and returns a function that undoes it."""
    m = bpy.data.materials.new("bake_probe")
    m.use_nodes = True
    n, l = m.node_tree.nodes, m.node_tree.links
    n.clear()
    out, e = n.new("ShaderNodeOutputMaterial"), n.new("ShaderNodeEmission")
    l.new(e.outputs[0], out.inputs[0])
    l.new(build(n, l), e.inputs[0])
    old = [(o, [s.material for s in o.material_slots]) for o in objects]
    for o in objects:
        if not o.material_slots:
            o.data.materials.append(m)
        for s in o.material_slots:
            s.material = m

    def undo():
        for o, mats in old:
            for s, was in zip(o.material_slots, mats):
                s.material = was
            if not mats:
                o.data.materials.clear()
        bpy.data.materials.remove(m)

    return undo


def _probe(kind, size):
    def pointiness(n, l):
        g, r = n.new("ShaderNodeNewGeometry"), n.new("ShaderNodeMapRange")
        r.inputs[1].default_value, r.inputs[2].default_value = 0.44, 0.56  # 0.5 is flat; edges bright, cavities dark
        l.new(g.outputs["Pointiness"], r.inputs[0])
        return r.outputs[0]

    def thickness(n, l):
        a = n.new("ShaderNodeAmbientOcclusion")
        a.inside, a.samples = True, 16
        a.inputs["Distance"].default_value = size * 0.06
        return a.outputs["AO"]

    def position(n, l):
        g = n.new("ShaderNodeNewGeometry")
        return g.outputs["Position"]

    def occlusion(n, l):
        a = n.new("ShaderNodeAmbientOcclusion")
        a.samples = 16
        a.inputs["Distance"].default_value = size * 0.25
        return a.outputs["AO"]

    return {"curvature": pointiness, "thickness": thickness, "position": position, "ao": occlusion}[kind]


def bake(high, low, size=2048, maps=("normal", "ao", "curvature"), cage=None, samples=16, margin=None, folder=None, isolate=True):
    """Transfers the detail of `high` to textures of `low`. Both arguments may be lists.
    cage: how far rays start outside the low mesh (metres); too small leaves holes, too large hits neighbours.
    isolate: hides everything else, so that a hat which can be taken off leaves no shadow on the forehead.
    Returns { map name: image }. Position is a float image in object space, everything else 8 bit."""
    high = high if isinstance(high, (list, tuple)) else [high]
    low = low if isinstance(low, (list, tuple)) else [low]
    _cycles(samples)
    b = bpy.context.scene.render.bake
    b.use_selected_to_active, b.use_clear = True, False
    b.margin, b.margin_type = margin if margin is not None else max(4, size // 128), "EXTEND"
    extent = max(max(o.dimensions) for o in low)
    b.cage_extrusion = cage or extent * 0.02
    b.max_ray_distance = b.cage_extrusion * 2.2
    images = {}
    for kind in maps:
        img = bpy.data.images.new(f"bake_{kind}", size, size, alpha=False, float_buffer=kind == "position")
        img.colorspace_settings.name = "sRGB" if kind in ("color", "emission") else "Non-Color"
        img.generated_color = (0.5, 0.5, 1, 1) if kind == "normal" else (0, 0, 0, 1) if kind in ("position", "metallic", "emission") else (1, 1, 1, 1)
        undo = []
        if kind in ("ao", "curvature", "thickness", "position"):
            undo.append(_emit(high, _probe(kind, extent)))
        target = bpy.data.materials.new("bake_target")
        target.use_nodes = True
        node = target.node_tree.nodes.new("ShaderNodeTexImage")
        node.image = img
        target.node_tree.nodes.active = node
        keep = [(o, [s.material for s in o.material_slots]) for o in low]
        for o in low:
            o.data.materials.clear()
            o.data.materials.append(target)
        kind_of = {"normal": "NORMAL", "color": "DIFFUSE", "roughness": "ROUGHNESS", "emission": "EMIT", "metallic": "EMIT"}.get(kind, "EMIT")
        if kind == "metallic":
            undo.append(_emit(high, lambda n, l: n.new("ShaderNodeValue").outputs[0]))
        if kind == "color":
            b.use_pass_direct = b.use_pass_indirect = False
            b.use_pass_color = True
        pairs = [(high, o) for o in low] if len(high) != len(low) else [([h], o) for h, o in zip(high, low)]  # one to one keeps neighbours apart
        for hs, o in pairs:
            others = [x for x in bpy.context.scene.objects if x.type == "MESH" and x not in hs and x is not o and not x.hide_render] if isolate else []
            for x in others:
                x.hide_render = True
            select([*hs, o], active=o)
            bpy.ops.object.bake(type=kind_of)
            for x in others:
                x.hide_render = False
        for u in undo:
            u()
        for o, mats in keep:
            o.data.materials.clear()
            for m in mats:
                o.data.materials.append(m)
        bpy.data.materials.remove(target)
        if folder:
            img.filepath_raw = os.path.join(folder, f"{kind}.{'exr' if kind == 'position' else 'png'}")
            img.file_format = "OPEN_EXR" if kind == "position" else "PNG"
            img.save()
        images[kind] = img
    return images


def pixels(img):
    """Image as a float array [row, column, rgba]; row 0 is the bottom, like UV space."""
    a = np.empty(len(img.pixels), "f4")
    img.pixels.foreach_get(a)
    return a.reshape(img.size[1], img.size[0], 4)


def image(name, a, color=False, quality=None):
    h, w = a.shape[:2]
    if a.shape[2] == 3:
        a = np.concatenate([a, np.ones((h, w, 1), "f4")], 2)
    img = bpy.data.images.new(name, w, h, alpha=False)
    img.colorspace_settings.name = "sRGB" if color else "Non-Color"
    img.pixels.foreach_set(a.astype("f4").ravel())
    img.update()
    img.pack()
    return img


# --- Material, LODs, export ----------------------------------------------------------------------------------
def material(name, color=None, normal=None, orm=None, base=(0.8, 0.8, 0.8), roughness=0.7, metallic=0.0, alpha=False, normal_strength=1.0):
    """Principled material wired the way the glTF exporter expects it. orm: occlusion, roughness, metalness in r, g, b."""
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    n, l, p = m.node_tree.nodes, m.node_tree.links, m.node_tree.nodes["Principled BSDF"]
    p.inputs["Base Color"].default_value = (*base, 1)
    p.inputs["Roughness"].default_value, p.inputs["Metallic"].default_value = roughness, metallic

    def tex(img):
        t = n.new("ShaderNodeTexImage")
        t.image = img
        return t

    if color:
        t = tex(color)
        l.new(t.outputs[0], p.inputs["Base Color"])
        if alpha:
            l.new(t.outputs[1], p.inputs["Alpha"])
    if normal:
        k = n.new("ShaderNodeNormalMap")
        k.inputs[0].default_value = normal_strength
        l.new(tex(normal).outputs[0], k.inputs[1])
        l.new(k.outputs[0], p.inputs["Normal"])
    if orm:
        s = n.new("ShaderNodeSeparateColor")
        l.new(tex(orm).outputs[0], s.inputs[0])
        l.new(s.outputs[1], p.inputs["Roughness"])
        l.new(s.outputs[2], p.inputs["Metallic"])
        g = bpy.data.node_groups.get("glTF Material Output") or bpy.data.node_groups.new("glTF Material Output", "ShaderNodeTree")
        if not any(i.name == "Occlusion" for i in g.interface.items_tree):
            g.interface.new_socket("Occlusion", in_out="INPUT", socket_type="NodeSocketFloat")
        q = n.new("ShaderNodeGroup")
        q.node_tree = g
        l.new(s.outputs[0], q.inputs["Occlusion"])
    return m


def lods(obj, ratios=(0.4, 0.12)):
    """Simpler copies named *_LOD1, *_LOD2. UVs, weights and textures stay valid."""
    out = []
    for i, r in enumerate(ratios, 1):
        o = duplicate(obj, f"{obj.name}_LOD{i}")
        m = o.modifiers.new("lod", "DECIMATE")
        m.ratio, m.use_collapse_triangulate = r, True
        arm = [k for k in o.modifiers if k.type == "ARMATURE"]
        o.modifiers.move(len(o.modifiers) - 1, 0)
        select([o])
        bpy.ops.object.modifier_apply(modifier="lod")
        out.append(o)
    return out


def collision(obj, faces=64):
    """A convex hull with few faces, named UCX_ as Unreal expects."""
    bm = bmesh.new()
    for v in obj.data.vertices:
        bm.verts.new(v.co)
    hull = bmesh.ops.convex_hull(bm, input=bm.verts)
    bmesh.ops.delete(bm, geom=[v for v in bm.verts if not v.link_faces], context="VERTS")
    me = bpy.data.meshes.new("UCX_" + obj.name)
    bm.to_mesh(me)
    bm.free()
    o = bpy.data.objects.new(me.name, me)
    bpy.context.scene.collection.objects.link(o)
    if len(me.polygons) > faces:
        m = o.modifiers.new("d", "DECIMATE")
        m.ratio = faces / len(me.polygons)
        o = apply_modifiers(o)
    return o


def export_glb(objects, path, animations=False, jpeg=90):
    select(objects)
    bpy.ops.export_scene.gltf(
        filepath=path, export_format="GLB", use_selection=True, export_apply=False, export_animations=animations, export_morph=True, export_skins=True, export_tangents=True,
        export_image_format="JPEG" if jpeg else "AUTO", export_jpeg_quality=jpeg or 90, export_yup=True,
    )
    return os.path.getsize(path)


def preview(objects, path, size=720, views=("front", "three", "side"), mode="final", samples=24, focus=None):
    """Renders the objects from several sides into one picture, so whoever builds the model can look at it.
    mode: 'final' as it is, 'clay' form only, 'wire' shows the topology, 'checker' shows stretched UVs. Needs Pillow only
    for more than one view. focus: (x, y, z, radius) zooms in."""
    s = bpy.context.scene
    _cycles(samples)
    s.cycles.use_denoising = True
    hidden = [o for o in s.objects if o.type == "MESH" and o not in objects and not o.hide_render]
    for o in hidden:
        o.hide_render = True
    made, undo = [], None
    if mode != "final":
        m = bpy.data.materials.new("preview")
        m.use_nodes = True
        n, l, p = m.node_tree.nodes, m.node_tree.links, m.node_tree.nodes["Principled BSDF"]
        p.inputs["Base Color"].default_value, p.inputs["Roughness"].default_value = (0.55, 0.53, 0.5, 1), 0.6
        if mode == "checker":
            t, u = n.new("ShaderNodeTexChecker"), n.new("ShaderNodeUVMap")
            t.inputs["Scale"].default_value = 48
            t.inputs["Color1"].default_value, t.inputs["Color2"].default_value = (0.85, 0.85, 0.85, 1), (0.12, 0.25, 0.4, 1)
            l.new(u.outputs[0], t.inputs[0])
            l.new(t.outputs[0], p.inputs["Base Color"])
        old = [(o, [k.material for k in o.material_slots]) for o in objects]
        for o in objects:
            o.data.materials.clear()
            o.data.materials.append(m)

        def undo():
            for o, mats in old:
                o.data.materials.clear()
                for k in mats:
                    o.data.materials.append(k)

        if mode == "wire":
            for o in objects:
                w = duplicate(o, o.name + "_wire")
                k = w.modifiers.new("w", "WIREFRAME")
                k.thickness, k.use_even_offset, k.offset = max(o.dimensions) * 0.0016, False, 1
                d = bpy.data.materials.new("wire")
                d.use_nodes = True
                d.node_tree.nodes["Principled BSDF"].inputs["Base Color"].default_value = (0.02, 0.02, 0.02, 1)
                w.data.materials.clear()
                w.data.materials.append(d)
                made.append(w)
    box = np.array([o.matrix_world @ Vector(c) for o in objects for c in o.bound_box])
    centre, radius = (box.min(0) + box.max(0)) / 2, float(np.linalg.norm(box.max(0) - box.min(0))) / 2
    if focus:
        centre, radius = np.array(focus[:3]), focus[3]
    world = s.world or bpy.data.worlds.new("preview")
    s.world = world
    world.use_nodes = True
    bg = world.node_tree.nodes.get("Background") or world.node_tree.nodes.new("ShaderNodeBackground")
    bg.inputs[0].default_value, bg.inputs[1].default_value = (0.55, 0.62, 0.72, 1), 0.4
    for at, power, wide, tone in (((-1.9, -2.2, 2.1), 9, 1.2, (1, 0.93, 0.85)), ((2.6, -1, 0.4), 2.2, 2.2, (0.75, 0.85, 1)), ((1.2, 2.6, 1.8), 9, 1, (0.85, 0.92, 1))):  # key, fill, rim
        d = bpy.data.lights.new("preview", "AREA")
        d.energy, d.size, d.color = power * radius * radius * 9, wide * radius, tone
        o = bpy.data.objects.new("preview", d)
        o.location = Vector(centre) + Vector(at) * radius
        o.rotation_euler = (-Vector(at)).to_track_quat("-Z", "Y").to_euler()
        s.collection.objects.link(o)
        made.append(o)
    cam = bpy.data.objects.new("preview_cam", bpy.data.cameras.new("preview_cam"))
    s.collection.objects.link(cam)
    made.append(cam)
    s.camera, cam.data.lens, cam.data.clip_end, cam.data.clip_start = cam, 85, radius * 30, radius * 0.01
    s.render.resolution_x = s.render.resolution_y = size
    side = {"front": (0, -1, 0.03), "three": (-0.62, -0.8, 0.1), "side": (-1, -0.04, 0.03), "back": (0.35, 1, 0.12), "top": (0, -0.5, 1), "low": (0.3, -1, -0.3)}
    files = []
    for v in views:
        d = Vector(side[v]).normalized()
        cam.location = Vector(centre) + d * radius * 4.75
        cam.rotation_euler = (-d).to_track_quat("-Z", "Y").to_euler()
        files.append(path if len(views) == 1 else f"{os.path.splitext(path)[0]}_{v}.png")
        s.render.filepath = files[-1]
        bpy.ops.render.render(write_still=True)
    for o in made:
        bpy.data.objects.remove(o)
    for o in hidden:
        o.hide_render = False
    if undo:
        undo()
    if len(files) > 1:
        try:
            from PIL import Image
        except ImportError:
            return files
        sheet = Image.new("RGB", (size * len(files), size))
        for i, f in enumerate(files):
            sheet.paste(Image.open(f).convert("RGB"), (i * size, 0))
            os.remove(f)
        sheet.save(path)
    return path


def report(obj, size=2048):
    """Numbers a 3D artist checks before handing over a model. Folded faces and stretched UVs should be 0 or close to it."""
    me = obj.data
    bm = bmesh.new()
    bm.from_mesh(me)
    n = len(bm.faces)
    r = {
        "name": obj.name, "faces": n, "triangles": sum(len(f.verts) - 2 for f in bm.faces),
        "quads %": round(100 * sum(len(f.verts) == 4 for f in bm.faces) / max(1, n), 1), "n-gons": sum(len(f.verts) > 4 for f in bm.faces),
        "poles (6+ edges)": sum(len(v.link_edges) > 5 for v in bm.verts), "open or broken edges": sum(not e.is_manifold for e in bm.edges),
        "size m": [round(v, 3) for v in obj.dimensions],
    }
    bm.free()
    me.calc_loop_triangles()
    t = len(me.loop_triangles)
    if not t:
        return r
    corner, vert = np.empty(t * 3, "i4"), np.empty(len(me.loops), "i4")
    me.loop_triangles.foreach_get("loops", corner)
    me.loops.foreach_get("vertex_index", vert)
    co, no = np.empty(len(me.vertices) * 3, "f4"), np.empty(len(me.vertices) * 3, "f4")
    me.vertices.foreach_get("co", co)
    me.vertices.foreach_get("normal", no)
    p, q = co.reshape(-1, 3)[vert[corner]].reshape(-1, 3, 3).astype("f8"), no.reshape(-1, 3)[vert[corner]].reshape(-1, 3, 3)
    cross = np.cross(p[:, 1] - p[:, 0], p[:, 2] - p[:, 0])
    world = np.linalg.norm(cross, axis=1) / 2
    r["folded triangles"] = int(((cross * q.sum(1)).sum(1) < 0).sum())
    if me.uv_layers.active:
        uv = np.empty(len(me.loops) * 2, "f4")
        me.uv_layers.active.data.foreach_get("uv", uv)
        u = uv.reshape(-1, 2)[corner].reshape(-1, 3, 2).astype("f8")
        a, b = u[:, 1] - u[:, 0], u[:, 2] - u[:, 0]
        area = (a[:, 0] * b[:, 1] - a[:, 1] * b[:, 0]) / 2
        k = math.sqrt(np.abs(area).sum() / max(world.sum(), 1e-12))
        # how many metres one unit of u and of v covers on the surface; from that the most and the least squeezed direction
        d = np.where(np.abs(area) < 1e-14, 1e-14, 2 * area)[:, None]
        su = ((p[:, 1] - p[:, 0]) * b[:, 1:2] - (p[:, 2] - p[:, 0]) * a[:, 1:2]) / d
        sv = ((p[:, 2] - p[:, 0]) * a[:, 0:1] - (p[:, 1] - p[:, 0]) * b[:, 0:1]) / d
        x, y, z = (su * su).sum(1), (su * sv).sum(1), (sv * sv).sum(1)
        root = np.sqrt((x - z) ** 2 + 4 * y * y)
        wide, narrow = np.sqrt((x + z + root) / 2) * k, np.sqrt(np.maximum((x + z - root) / 2, 1e-12)) * k
        off = world[(wide > 2) | (narrow < 0.5)].sum()
        r.update({"uv area used %": round(100 * float(np.abs(area).sum()), 1), "texels per cm": round(k * size / 100, 1),
                  "stretched area %": round(100 * float(off / max(world.sum(), 1e-12)), 1), "mirrored uv triangles": int((area < -1e-12).sum())})
    return r


# --- One command -------------------------------------------------------------------------------------------
def main(argv):
    a = argparse.ArgumentParser(description="High poly in, game model out: quads, UVs, baked maps, LODs, GLB.")
    a.add_argument("model")
    a.add_argument("--out", default=None, help="default: <model>_game.glb")
    a.add_argument("--faces", type=int, default=4000, help="quads of the game model; 0 keeps the topology as it is")
    a.add_argument("--size", type=int, default=2048, help="texture size in pixels")
    a.add_argument("--maps", default="normal,ao,curvature,color,roughness", help=",".join(MAPS))
    a.add_argument("--uv", default="auto", choices=("auto", "smart", "seams", "keep"))
    a.add_argument("--hard", type=float, default=0, help="bevel width in metres for machines and buildings, for example 0.01")
    a.add_argument("--voxel", type=float, default=None, help="fuse overlapping parts first; voxel size in metres")
    a.add_argument("--cage", type=float, default=None)
    a.add_argument("--lods", default="0.4,0.12", help="ratios, empty for none")
    a.add_argument("--collision", action="store_true")
    a.add_argument("--samples", type=int, default=16)
    a.add_argument("--preview", action="store_true", help="also render pictures: final, wire, UV checker")
    o = a.parse_args(argv)
    out = o.out or os.path.splitext(o.model)[0] + "_game.glb"
    folder = os.path.splitext(out)[0] + "_maps"
    os.makedirs(folder, exist_ok=True)
    reset()
    high = clean(join(load(o.model), "high"))
    if o.hard:
        high = hard_surface(high, o.hard)
    low = quad_remesh(high, o.faces, "model", voxel=o.voxel) if o.faces else duplicate(high, "model")
    if o.uv != "keep":
        unwrap(low, o.uv)
    maps = bake(high, low, o.size, [m for m in o.maps.split(",") if m], cage=o.cage, samples=o.samples, folder=folder)
    ao = pixels(maps["ao"]) if "ao" in maps else np.ones((o.size, o.size, 4), "f4")
    rough = pixels(maps["roughness"])[..., 0] if "roughness" in maps else np.full((o.size, o.size), 0.7, "f4")
    metal = pixels(maps["metallic"])[..., 0] if "metallic" in maps else np.zeros((o.size, o.size), "f4")
    if "curvature" in maps:  # edges are touched and polished, cavities collect dust
        c = pixels(maps["curvature"])[..., 0] - 0.5
        rough = np.clip(rough - np.clip(c, 0, 1) * 0.25 + np.clip(-c, 0, 1) * 0.2, 0.05, 1)
    orm = image("orm", np.stack([ao[..., 0], rough, metal], 2))
    low.data.materials.clear()
    low.data.materials.append(material("model", maps.get("color"), maps.get("normal"), orm))
    objects = [low, *lods(low, [float(v) for v in o.lods.split(",") if v])]
    if o.collision:
        objects.append(collision(low))
    size = export_glb(objects, out)
    if o.preview:
        for mode in ("final", "wire", "checker"):
            preview([low], f"{os.path.splitext(out)[0]}_{mode}.png", views=("three", "side"), mode=mode)
    print(json.dumps([report(x, o.size) for x in objects], indent=1))
    print(f"{out}  {size / 1e6:.1f} MB, maps in {folder}")


if __name__ == "__main__":
    main(sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else sys.argv[1:])
