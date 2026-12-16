"""Models the game's creatures and exports them as GLB files.

Run:  blender -b --factory-startup --python tools/blender/creatures.py -- models

Every model faces Blender -Y (towards the player in the game). Bones all point
straight up, so in three.js their local axes match the model's axes and the game
can animate them with plain rotations.
"""
import math
import os
import random
import sys

import bmesh
import bpy
from mathutils import Matrix, Vector, noise

OUT = sys.argv[sys.argv.index('--') + 1] if '--' in sys.argv else 'models'
random.seed(7)


def reset():
    bpy.ops.wm.read_factory_settings(use_empty=True)


def new_object(name, bm):
    mesh = bpy.data.meshes.new(name)
    bm.to_mesh(mesh)
    bm.free()
    obj = bpy.data.objects.new(name, mesh)
    bpy.context.collection.objects.link(obj)
    return obj


def apply(obj, modifier):
    bpy.context.view_layer.objects.active = obj
    bpy.ops.object.modifier_apply(modifier=modifier.name)


def flesh(name, chains, voxel, triangles, rough=0.0):
    """Fuses chains of (point, radius) into one smooth organic surface."""
    bm = bmesh.new()
    for chain in chains:
        for (a, ra), (b, rb) in zip(chain, chain[1:]):
            a, b = Vector(a), Vector(b)
            steps = max(2, int((b - a).length / (min(ra, rb) * 0.4)) + 1)
            for i in range(steps + 1):
                t = i / steps
                bmesh.ops.create_icosphere(
                    bm, subdivisions=2, radius=ra + (rb - ra) * t,
                    matrix=Matrix.Translation(a.lerp(b, t)))
    obj = new_object(name, bm)

    remesh = obj.modifiers.new('remesh', 'REMESH')
    remesh.mode = 'VOXEL'
    remesh.voxel_size = voxel
    apply(obj, remesh)
    smooth = obj.modifiers.new('smooth', 'SMOOTH')
    smooth.iterations = 4
    smooth.factor = 0.6
    apply(obj, smooth)
    count = sum(len(p.vertices) - 2 for p in obj.data.polygons)
    if count > triangles:
        decimate = obj.modifiers.new('decimate', 'DECIMATE')
        decimate.ratio = triangles / count
        apply(obj, decimate)

    if rough:
        mesh = obj.data
        mesh.update()
        normals = [v.normal.copy() for v in mesh.vertices]
        for v, n in zip(mesh.vertices, normals):
            v.co += n * noise.noise(v.co * 6.0) * rough + n * random.uniform(-0.4, 0.6) * rough
    return obj


def cone(name, base, tip, radius, sides=6):
    base, tip = Vector(base), Vector(tip)
    axis = tip - base
    bm = bmesh.new()
    bmesh.ops.create_cone(bm, cap_ends=True, segments=sides, radius1=radius, radius2=0.005,
                          depth=axis.length)
    rotation = Vector((0, 0, 1)).rotation_difference(axis.normalized()).to_matrix().to_4x4()
    bmesh.ops.transform(bm, matrix=Matrix.Translation((base + tip) / 2) @ rotation, verts=bm.verts)
    return new_object(name, bm)


def ball(name, at, radius):
    bm = bmesh.new()
    bmesh.ops.create_icosphere(bm, subdivisions=2, radius=radius, matrix=Matrix.Translation(Vector(at)))
    return new_object(name, bm)


def paint(obj, colour):
    """Stores a colour per vertex; colour is a tuple or a function of position and normal."""
    mesh = obj.data
    mesh.update()
    layer = mesh.color_attributes.new('Col', 'FLOAT_COLOR', 'POINT')
    for i, v in enumerate(mesh.vertices):
        c = colour(v.co, v.normal) if callable(colour) else colour
        layer.data[i].color = (c[0], c[1], c[2], 1.0)


def mix(a, b, t):
    t = max(0.0, min(1.0, t))
    return tuple(x + (y - x) * t for x, y in zip(a, b))


def segment_distance(p, a, b):
    ab = b - a
    t = 0.0 if ab.length_squared == 0 else max(0.0, min(1.0, (p - a).dot(ab) / ab.length_squared))
    return (p - (a + ab * t)).length


def weigh(obj, bones, only=None):
    """Blends each vertex between its two nearest bones, or binds it all to one."""
    groups = {name: obj.vertex_groups.new(name=name) for name in bones}
    for v in obj.data.vertices:
        if only:
            groups[only].add([v.index], 1.0, 'REPLACE')
            continue
        scored = []
        for name, (_, a, b, radius) in bones.items():
            if a is None:
                continue
            # Distance measured in bone radii, so thick parts claim more of the surface.
            scored.append((segment_distance(v.co, Vector(a), Vector(b)) / radius, name))
        scored.sort()
        (d1, n1), (d2, n2) = scored[0], scored[1]
        w1, w2 = 1.0 / (d1 ** 6 + 1e-6), 1.0 / (d2 ** 6 + 1e-6)
        groups[n1].add([v.index], w1 / (w1 + w2), 'REPLACE')
        groups[n2].add([v.index], w2 / (w1 + w2), 'REPLACE')


def material():
    mat = bpy.data.materials.new('skin')
    mat.use_nodes = True
    nodes = mat.node_tree.nodes
    shader = next(n for n in nodes if n.type == 'BSDF_PRINCIPLED')
    attribute = nodes.new('ShaderNodeVertexColor')
    attribute.layer_name = 'Col'
    mat.node_tree.links.new(attribute.outputs['Color'], shader.inputs['Base Color'])
    shader.inputs['Roughness'].default_value = 0.8
    shader.inputs['Metallic'].default_value = 0.0
    return mat


def rig(name, parts, bones, views=((1.0, -1.0, 0.25, ''),)):
    """Joins the parts, adds an upright-bone armature and exports the result."""
    armature = bpy.data.armatures.new(name + '_rig')
    rig_obj = bpy.data.objects.new(name + '_rig', armature)
    bpy.context.collection.objects.link(rig_obj)
    bpy.context.view_layer.objects.active = rig_obj
    bpy.ops.object.mode_set(mode='EDIT')
    made = {}
    for bone_name, (parent, a, b, radius) in bones.items():
        bone = armature.edit_bones.new(bone_name)
        pivot = Vector(a) if a is not None else Vector((0, 0, 0))
        bone.head = pivot
        bone.tail = pivot + Vector((0, 0, 0.25))
        if parent:
            bone.parent = made[parent]
        made[bone_name] = bone
    bpy.ops.object.mode_set(mode='OBJECT')

    bpy.ops.object.select_all(action='DESELECT')
    for part in parts:
        part.select_set(True)
    body = parts[0]
    bpy.context.view_layer.objects.active = body
    bpy.ops.object.join()
    body.name = name
    body.data.materials.clear()
    body.data.materials.append(material())
    for polygon in body.data.polygons:
        polygon.use_smooth = True
    body.parent = rig_obj
    modifier = body.modifiers.new('armature', 'ARMATURE')
    modifier.object = rig_obj

    os.makedirs(OUT, exist_ok=True)
    path = os.path.join(OUT, name + '.glb')
    bpy.ops.export_scene.gltf(filepath=path, export_format='GLB', export_yup=True,
                              export_apply=False, export_skins=True, export_animations=False)
    tris = sum(len(p.vertices) - 2 for p in body.data.polygons)
    print(f'EXPORTED {name}: {tris} triangles, {os.path.getsize(path)} bytes')
    for x, y, z, suffix in views:
        preview(name + suffix, body, (x, y, z))


def preview(name, body, direction=(1.0, -1.0, 0.25)):
    """A side-on picture of the model, to check its shape."""
    scene = bpy.context.scene
    scene.render.engine = 'BLENDER_WORKBENCH'
    scene.display.shading.light = 'STUDIO'
    scene.display.shading.color_type = 'VERTEX'
    corners = [body.matrix_world @ Vector(c) for c in body.bound_box]
    tall = (max(c.z for c in corners) - min(c.z for c in corners)) > 1.8 * (max(c.x for c in corners) - min(c.x for c in corners))
    scene.render.resolution_x, scene.render.resolution_y = (560, 960) if tall else (900, 600)
    centre = sum(corners, Vector()) / 8
    size = max((c - centre).length for c in corners)
    camera = bpy.data.objects.new('camera', bpy.data.cameras.new('camera'))
    scene.collection.objects.link(camera)
    camera.location = centre + Vector(direction).normalized() * size * (3.0 if tall else 3.2)
    camera.rotation_euler = (centre - camera.location).to_track_quat('-Z', 'Y').to_euler()
    scene.camera = camera
    scene.render.filepath = os.path.join(os.path.dirname(os.path.abspath(OUT)), 'tools', 'preview', name + '.png')
    bpy.ops.render.render(write_still=True)


def trex():
    reset()
    spine = [((0, 5.4, 2.5), 0.07), ((0, 4.0, 2.75), 0.24), ((0, 2.5, 3.0), 0.5), ((0, 1.2, 3.1), 0.82),
             ((0, 0.3, 3.15), 1.02), ((0, -0.7, 3.25), 0.98), ((0, -1.45, 3.55), 0.74), ((0, -1.95, 4.15), 0.5),
             ((0, -2.35, 4.7), 0.48)]
    head = [((0, -2.35, 4.85), 0.6), ((0, -2.95, 4.9), 0.52), ((0, -3.6, 4.75), 0.33), ((0, -4.0, 4.68), 0.24)]
    chains = [spine, head]
    for s in (-1, 1):
        chains.append([((s * 0.62, 0.55, 3.0), 0.68), ((s * 0.98, -0.3, 1.9), 0.4), ((s * 0.98, 0.5, 0.8), 0.22),
                       ((s * 0.98, 0.15, 0.22), 0.2), ((s * 0.98, -0.55, 0.14), 0.13)])
        for toe in (-0.28, 0.28):
            chains.append([((s * 0.98, 0.15, 0.2), 0.15), ((s * 0.98 + toe, -0.45, 0.12), 0.09)])
        chains.append([((s * 0.68, -1.25, 3.0), 0.24), ((s * 0.85, -1.6, 2.4), 0.13), ((s * 0.78, -2.15, 2.45), 0.08)])
        # Brow ridges.
        chains.append([((s * 0.34, -2.45, 5.3), 0.2), ((s * 0.28, -3.0, 5.2), 0.1)])
    body = flesh('body', chains, voxel=0.075, triangles=15000, rough=0.012)

    hide, belly, stripe = (0.075, 0.055, 0.032), (0.29, 0.22, 0.13), (0.022, 0.016, 0.012)

    def skin(p, n):
        colour = mix(hide, belly, -n.z * 1.4 + (0.35 if p.y < -1.0 and n.y < -0.3 else 0.0))
        band = math.sin(p.y * 4.6 + noise.noise(p * 1.7) * 3.0)
        if n.z > 0.15 and band > 0.45:
            colour = mix(colour, stripe, (band - 0.45) * 2.5)
        grain = 1.0 + noise.noise(p * 5.0) * 0.35
        return tuple(c * grain for c in colour)
    paint(body, skin)

    jaw = flesh('jaw', [[((0, -2.35, 4.35), 0.36), ((0, -3.0, 4.18), 0.27), ((0, -3.75, 4.1), 0.14)]],
                voxel=0.06, triangles=1200)
    paint(jaw, lambda p, n: mix(hide, belly, -n.z + 0.2) if n.z < 0.6 else (0.19, 0.02, 0.015))

    parts, ivory = [body], (0.62, 0.55, 0.36)
    jaw_parts = [jaw]
    for s in (-1, 1):
        for i in range(8):
            t = i / 7
            x, y = s * (0.34 - 0.17 * t), -2.85 - 1.12 * t
            tooth = cone('tooth', (x, y, 4.56 - 0.02 * t), (x * 1.04, y - 0.03, 4.56 - 0.3 + 0.1 * t), 0.055)
            paint(tooth, ivory)
            parts.append(tooth)
            low = cone('tooth', (x * 0.82, y + 0.12, 4.3 - 0.12 * t), (x * 0.86, y + 0.1, 4.52 - 0.14 * t), 0.045)
            paint(low, ivory)
            jaw_parts.append(low)
        eye = ball('eye', (s * 0.47, -2.82, 5.04), 0.09)
        paint(eye, (1.0, 0.45, 0.01))
        pupil = ball('pupil', (s * 0.545, -2.85, 5.04), 0.035)
        paint(pupil, (0.0, 0.0, 0.0))
        parts += [eye, pupil]
        for toe in (-0.28, 0.0, 0.28):
            x = s * 0.98 + toe
            claw = cone('claw', (x, -0.47, 0.13), (x, -0.85, 0.02), 0.08)
            paint(claw, (0.03, 0.025, 0.02))
            parts.append(claw)

    bones = {
        'root': (None, None, None, 1.0),
        'hips': ('root', (0, 0.9, 3.1), (0, -0.2, 3.15), 1.0),
        'chest': ('hips', (0, -0.3, 3.2), (0, -1.45, 3.55), 0.95),
        'neck': ('chest', (0, -1.55, 3.7), (0, -2.2, 4.55), 0.52),
        'head': ('neck', (0, -2.3, 4.7), (0, -4.0, 4.7), 0.55),
        'jaw': ('head', (0, -2.35, 4.4), (0, -3.7, 4.1), 0.3),
        'tail1': ('hips', (0, 1.3, 3.1), (0, 2.5, 3.0), 0.66),
        'tail2': ('tail1', (0, 2.5, 3.0), (0, 4.0, 2.75), 0.36),
        'tail3': ('tail2', (0, 4.0, 2.75), (0, 5.4, 2.5), 0.17),
    }
    for s, side in ((-1, 'L'), (1, 'R')):
        bones['thigh' + side] = ('hips', (s * 0.66, 0.55, 3.0), (s * 0.98, -0.3, 1.9), 0.55)
        bones['shin' + side] = ('thigh' + side, (s * 0.98, -0.3, 1.9), (s * 0.98, 0.5, 0.8), 0.3)
        bones['foot' + side] = ('shin' + side, (s * 0.98, 0.5, 0.8), (s * 0.98, -0.55, 0.14), 0.2)
        bones['arm' + side] = ('chest', (s * 0.68, -1.25, 3.0), (s * 0.82, -1.9, 2.4), 0.17)

    groups = {k: v for k, v in bones.items() if k != 'jaw'}
    weigh(body, groups)
    for part in parts[1:]:
        weigh(part, bones, only='footR' if part.name.startswith('claw') and part.data.vertices[0].co.x > 0
              else 'footL' if part.name.startswith('claw') else 'head')
    for part in jaw_parts:
        weigh(part, bones, only='jaw')
    rig('trex', parts + jaw_parts, bones)


def yeti():
    reset()
    chains = [[((0, 0.1, 2.1), 0.82), ((0, -0.05, 2.9), 1.0), ((0, -0.15, 3.55), 1.25), ((0, -0.35, 4.15), 0.75)],
              [((0, -0.45, 4.3), 0.55), ((0, -0.65, 4.7), 0.62), ((0, -0.85, 4.6), 0.45)]]
    for s in (-1, 1):
        chains.append([((s * 0.6, 0.1, 2.0), 0.6), ((s * 0.82, -0.15, 1.15), 0.42), ((s * 0.82, 0.0, 0.4), 0.34),
                       ((s * 0.82, -0.6, 0.26), 0.28)])
        chains.append([((s * 1.05, -0.1, 3.75), 0.72), ((s * 1.9, -0.1, 3.0), 0.46), ((s * 2.15, -0.35, 2.1), 0.42),
                       ((s * 2.2, -0.6, 1.35), 0.47)])
    body = flesh('body', chains, voxel=0.085, triangles=15000, rough=0.055)
    fur, shade, hide = (0.66, 0.7, 0.76), (0.27, 0.32, 0.4), (0.09, 0.11, 0.15)

    def coat(p, n):
        colour = mix(fur, shade, 0.5 - n.z * 0.8 + noise.noise(p * 3.0) * 0.6)
        face = p.y < -1.0 and p.z > 4.3 and abs(p.x) < 0.45
        palm = abs(p.x) > 1.7 and p.z < 1.6
        if face or palm or p.z < 0.35:
            colour = hide
        return colour
    paint(body, coat)

    parts = [body]
    for s in (-1, 1):
        eye = ball('eye', (s * 0.21, -1.27, 4.82), 0.075)
        paint(eye, (0.1, 0.75, 1.0))
        horn = cone('horn', (s * 0.4, -0.55, 5.1), (s * 1.0, -0.45, 5.65), 0.16)
        paint(horn, (0.16, 0.13, 0.1))
        fang = cone('fang', (s * 0.17, -1.22, 4.4), (s * 0.18, -1.3, 4.66), 0.06)
        paint(fang, (0.7, 0.65, 0.45))
        parts += [eye, horn, fang]
        for i in (-0.2, 0.0, 0.2):
            claw = cone('claw' + ('R' if s > 0 else 'L'), (s * 2.2 + i, -0.85, 1.05), (s * 2.2 + i, -1.15, 0.72), 0.075)
            paint(claw, (0.05, 0.05, 0.06))
            parts.append(claw)
    mouth = ball('mouth', (0, -1.1, 4.47), 0.2)
    paint(mouth, (0.07, 0.005, 0.01))
    parts.append(mouth)

    bones = {
        'root': (None, None, None, 1.0),
        'hips': ('root', (0, 0.1, 2.1), (0, -0.05, 2.9), 0.9),
        'chest': ('hips', (0, -0.05, 3.0), (0, -0.3, 4.0), 1.15),
        'head': ('chest', (0, -0.45, 4.3), (0, -0.85, 4.7), 0.6),
    }
    for s, side in ((-1, 'L'), (1, 'R')):
        bones['arm' + side] = ('chest', (s * 1.1, -0.1, 3.75), (s * 1.95, -0.1, 3.0), 0.55)
        bones['fore' + side] = ('arm' + side, (s * 1.95, -0.1, 3.0), (s * 2.2, -0.6, 1.3), 0.45)
        bones['thigh' + side] = ('hips', (s * 0.6, 0.1, 2.0), (s * 0.82, -0.15, 1.15), 0.55)
        bones['shin' + side] = ('thigh' + side, (s * 0.82, -0.15, 1.15), (s * 0.82, -0.5, 0.3), 0.38)

    weigh(body, bones)
    for part in parts[1:]:
        if part.name.startswith('claw'):
            only = 'fore' + part.name[4]
        else:
            only = 'head'
        weigh(part, bones, only=only)
    rig('yeti', parts, bones)


def husk():
    reset()
    chains = [[((0, 0, 0.92), 0.17), ((0, -0.02, 1.18), 0.15), ((0, -0.08, 1.42), 0.22), ((0, -0.13, 1.56), 0.07)],
              [((0, -0.18, 1.66), 0.09), ((0, -0.2, 1.76), 0.135), ((0, -0.23, 1.71), 0.1)]]
    for s in (-1, 1):
        chains.append([((s * 0.11, 0, 0.92), 0.12), ((s * 0.16, -0.05, 0.52), 0.078), ((s * 0.17, 0.02, 0.1), 0.055),
                       ((s * 0.17, -0.16, 0.05), 0.055)])
        chains.append([((s * 0.2, -0.07, 1.45), 0.095), ((s * 0.36, -0.15, 1.17), 0.06), ((s * 0.36, -0.46, 1.1), 0.045),
                       ((s * 0.36, -0.57, 1.08), 0.05)])
    body = flesh('body', chains, voxel=0.027, triangles=3200, rough=0.006)
    skin, shirt, trousers, gore = (0.2, 0.23, 0.15), (0.055, 0.07, 0.095), (0.045, 0.032, 0.024), (0.085, 0.004, 0.002)

    def clothes(p, n):
        if p.z > 1.57:
            colour = skin
        elif p.z > 0.98:
            colour = skin if abs(p.x) > 0.31 and p.z < 1.3 else shirt
        else:
            colour = skin if p.z < 0.2 else trousers
        if noise.noise(p * 7.0) > 0.38:
            colour = gore
        elif p.z > 0.98 and noise.noise(p * 4.0 + Vector((5, 5, 5))) > 0.42:
            colour = skin
        return tuple(c * (1.0 + noise.noise(p * 11.0) * 0.4) for c in colour)
    paint(body, clothes)

    parts = [body]
    for s in (-1, 1):
        eye = ball('eye', (s * 0.047, -0.325, 1.755), 0.019)
        paint(eye, (0.75, 0.72, 0.45))
        parts.append(eye)
    mouth = ball('mouth', (0, -0.3, 1.675), 0.035)
    paint(mouth, (0.04, 0.0, 0.0))
    parts.append(mouth)

    bones = {
        'root': (None, None, None, 1.0),
        'hips': ('root', (0, 0, 0.92), (0, -0.02, 1.18), 0.17),
        'chest': ('hips', (0, -0.02, 1.18), (0, -0.12, 1.52), 0.2),
        'head': ('chest', (0, -0.14, 1.58), (0, -0.23, 1.78), 0.13),
    }
    for s, side in ((-1, 'L'), (1, 'R')):
        bones['arm' + side] = ('chest', (s * 0.2, -0.07, 1.45), (s * 0.36, -0.15, 1.17), 0.085)
        bones['fore' + side] = ('arm' + side, (s * 0.36, -0.15, 1.17), (s * 0.36, -0.57, 1.08), 0.06)
        bones['thigh' + side] = ('hips', (s * 0.11, 0, 0.92), (s * 0.16, -0.05, 0.52), 0.1)
        bones['shin' + side] = ('thigh' + side, (s * 0.16, -0.05, 0.52), (s * 0.17, -0.1, 0.06), 0.07)

    weigh(body, bones)
    for part in parts[1:]:
        weigh(part, bones, only='head')
    rig('husk', parts, bones)


def tube(name, points, radii, sides=6):
    """A tube swept along a line of points, with a radius at each point."""
    points = [Vector(p) for p in points]
    bm = bmesh.new()
    rings = []
    for i, (p, r) in enumerate(zip(points, radii)):
        tangent = (points[min(i + 1, len(points) - 1)] - points[max(i - 1, 0)]).normalized()
        helper = Vector((0, 0, 1)) if abs(tangent.z) < 0.9 else Vector((1, 0, 0))
        u = tangent.cross(helper).normalized()
        v = tangent.cross(u).normalized()
        rings.append([bm.verts.new(p + (u * math.cos(a) + v * math.sin(a)) * r)
                      for a in (math.tau * k / sides for k in range(sides))])
    for a, b in zip(rings, rings[1:]):
        for k in range(sides):
            bm.faces.new((a[k], a[(k + 1) % sides], b[(k + 1) % sides], b[k]))
    bm.faces.new(rings[0][::-1])
    bm.faces.new(rings[-1])
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    return new_object(name, bm)


def bend(points, per=4):
    """Smooths a short line of control points (Catmull-Rom), returning many more points."""
    pts = [Vector(p) for p in points]
    ext = [pts[0] * 2 - pts[1]] + pts + [pts[-1] * 2 - pts[-2]]
    out = []
    for i in range(1, len(ext) - 2):
        p0, p1, p2, p3 = ext[i - 1], ext[i], ext[i + 1], ext[i + 2]
        for k in range(per):
            t = k / per
            out.append(0.5 * ((2 * p1) + (-p0 + p2) * t + (2 * p0 - 5 * p1 + 4 * p2 - p3) * t * t + (-p0 + 3 * p1 - 3 * p2 + p3) * t ** 3))
    out.append(pts[-1])
    return out


def taper(n, a, b):
    return [a + (b - a) * i / (n - 1) for i in range(n)]


def horn(name, base, axis, length, throat, mouth, sides=18):
    """A bullhorn speaker: a thin flared shell, open at both ends. Returns (object, a function giving the distance along its axis)."""
    axis = Vector(axis).normalized()
    base = Vector(base)
    bm = bmesh.new()
    helper = Vector((0, 0, 1)) if abs(axis.z) < 0.9 else Vector((1, 0, 0))
    u = axis.cross(helper).normalized()
    v = axis.cross(u).normalized()
    rings = []
    for i in range(9):
        t = i / 8
        r = throat + (mouth - throat) * t ** 2.3
        c = base + axis * length * t
        rings.append([bm.verts.new(c + (u * math.cos(a) + v * math.sin(a)) * r) for a in (math.tau * k / sides for k in range(sides))])
    for a, b in zip(rings, rings[1:]):
        for k in range(sides):
            bm.faces.new((a[k], a[(k + 1) % sides], b[(k + 1) % sides], b[k]))
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    obj = new_object(name, bm)
    shell = obj.modifiers.new('shell', 'SOLIDIFY')
    shell.thickness = 0.045
    shell.offset = 1
    apply(obj, shell)
    return obj, (base, axis)


def wailer():
    """Siren Head: a gaunt giant with an exposed ribcage and two bullhorn speakers on a pole for a head."""
    reset()
    flesh_col = (0.33, 0.115, 0.07)
    bone_col = (0.55, 0.38, 0.27)
    dark = (0.03, 0.012, 0.012)
    cream = (0.72, 0.66, 0.56)

    def sinew(p, n):
        grain = 1.0 + noise.noise(p * 4.0) * 0.55
        return tuple(c * grain for c in mix(flesh_col, bone_col, 0.25 + noise.noise(p * 2.0 + Vector((5, 1, 3))) * 0.5))

    parts = []

    def add(obj, colour=sinew):
        paint(obj, colour)
        parts.append(obj)
        return obj

    # Spine: a knobbly column from the pelvis to the base of the neck.
    spine_pts = bend([(0, 0.26, 6.3), (0, 0.32, 7.6), (0, 0.3, 9.0), (0, 0.18, 9.55)], 5)
    add(tube('spine', spine_pts, [0.15 if i % 2 else 0.11 for i in range(len(spine_pts))], 6), lambda p, n: bone_col)
    add(tube('sternum', [(0, -0.46, 9.15), (0, -0.5, 8.3), (0, -0.44, 7.4)], [0.09, 0.07, 0.05], 6), lambda p, n: bone_col)
    # Ribs: thin hoops round the chest, longer in the middle.
    # The cavity behind the ribs is dark, so the cage reads from the front.
    add(tube('cavity', [(0, 0.1, 7.2), (0, 0.08, 8.2), (0, 0.1, 9.1)], [0.36, 0.42, 0.32], 8), lambda p, n: (0.07, 0.018, 0.016))
    for k in range(11):
        z = 9.2 - k * 0.21
        rx = 0.34 + 0.34 * math.sin(math.pi * (k + 0.6) / 12)
        for s in (-1, 1):
            pts = []
            for i in range(9):
                phi = 0.15 + 2.85 * i / 8
                pts.append((s * rx * math.sin(phi), 0.32 - 0.78 * (1 - math.cos(phi)) / 2, z - 0.42 * phi / math.pi))
            add(tube('rib', pts, taper(9, 0.062, 0.048), 5), lambda p, n: mix(bone_col, flesh_col, 0.35))
    # Pelvis and the stringy muscle across the belly.
    add(tube('pelvis', [(-0.58, 0.02, 6.2), (0, 0.06, 6.0), (0.58, 0.02, 6.2)], [0.2, 0.24, 0.2], 7))
    for s in (-1, 1):
        add(tube('belly', bend([(s * 0.25, 0.2, 6.4), (s * 0.34, -0.15, 6.9), (s * 0.22, -0.4, 7.4)], 3), taper(7, 0.06, 0.045), 5))
    # Collar bones and the long, thin neck.
    for s in (-1, 1):
        add(tube('collar', [(s * 0.12, -0.12, 9.5), (s * 0.55, -0.12, 9.42), (s * 0.9, 0.0, 9.3)], [0.07, 0.07, 0.1], 5), lambda p, n: bone_col)
    neck_pts = bend([(0, 0.18, 9.5), (0, 0.02, 10.4), (0, -0.2, 11.3), (0, -0.42, 12.1)], 4)
    add(tube('neck', neck_pts, taper(len(neck_pts), 0.19, 0.12), 6))

    for s, side in ((-1, 'L'), (1, 'R')):
        # Legs: very long, stringy, with big knobbly knees and splayed feet.
        thigh = bend([(s * 0.55, 0.0, 6.3), (s * 0.7, -0.12, 4.8), (s * 0.85, -0.2, 3.3)], 4)
        add(tube('thigh' + side, thigh, taper(len(thigh), 0.3, 0.2), 6))
        add(ball('knee', (s * 0.86, -0.22, 3.3), 0.2))
        shin = bend([(s * 0.86, -0.22, 3.3), (s * 0.88, -0.1, 1.8), (s * 0.9, 0.06, 0.4)], 4)
        add(tube('shin' + side, shin, taper(len(shin), 0.2, 0.12), 6))
        for t, spread in enumerate((-0.38, 0.0, 0.38)):
            toe = bend([(s * 0.9, 0.08, 0.32), (s * 0.9 + spread * 0.6, -0.5, 0.12), (s * 0.9 + spread, -1.05, 0.06)], 3)
            add(tube('toe' + side, toe, taper(len(toe), 0.08, 0.045), 5))
            add(cone('claw', (s * 0.9 + spread, -1.05, 0.06), (s * 0.9 + spread * 1.2, -1.32, 0.03), 0.045, 4), lambda p, n: cream)
        # Arms: hang past the knees; the hands have three long fingers.
        arm = bend([(s * 0.9, 0.0, 9.3), (s * 1.05, -0.12, 7.9), (s * 1.18, -0.28, 6.4)], 4)
        add(tube('arm' + side, arm, taper(len(arm), 0.2, 0.15), 6))
        add(ball('shoulder', (s * 0.9, 0.0, 9.3), 0.2))
        add(ball('elbow', (s * 1.18, -0.28, 6.4), 0.15))
        fore = bend([(s * 1.18, -0.28, 6.4), (s * 1.22, -0.4, 5.0), (s * 1.25, -0.55, 3.7)], 4)
        add(tube('fore' + side, fore, taper(len(fore), 0.15, 0.09), 6))
        for f, spread in enumerate((-0.2, 0.0, 0.2)):
            finger = bend([(s * 1.25, -0.55, 3.7), (s * 1.25 + spread * 0.7, -0.75, 3.0), (s * 1.25 + spread * 1.5, -0.8, 2.15)], 3)
            add(tube('finger' + side, finger, taper(len(finger), 0.06, 0.03), 5))
            add(cone('nail', (s * 1.25 + spread * 1.5, -0.8, 2.15), (s * 1.25 + spread * 1.75, -0.78, 1.8), 0.032, 4), lambda p, n: cream)

    # The head: a crossbar on the pole with a bullhorn at each end. Cables run down the back of the neck.
    head_parts = []

    def hadd(obj, colour):
        paint(obj, colour)
        parts.append(obj)
        head_parts.append(obj)

    hadd(tube('crossbar', [(-0.62, -0.38, 12.05), (0, -0.46, 12.35), (0.66, -0.52, 12.68)], [0.07, 0.09, 0.07], 6), lambda p, n: bone_col)
    for name, base, axis, length, throat, mouth in (
            ('hornA', (-0.6, -0.42, 12.05), (-0.3, -1.0, -0.25), 1.3, 0.2, 0.82),
            ('hornB', (0.66, -0.52, 12.68), (0.28, -1.0, 0.1), 1.15, 0.18, 0.72)):
        obj, (origin, direction) = horn(name, base, axis, length, throat, mouth)

        def horn_colour(p, n, origin=origin, direction=direction, length=length):
            radial = (p - origin) - direction * (p - origin).dot(direction)
            inside = n.dot(radial) < 0
            along = (p - origin).dot(direction) / length
            if inside:
                return mix((0.16, 0.025, 0.025), (0.5, 0.12, 0.1), along * along)
            return mix((0.5, 0.45, 0.4), cream, along)
        hadd(obj, horn_colour)
        # A ring of small teeth round the inside of the mouth.
        rim_c = origin + direction * length
        helper = Vector((0, 0, 1)) if abs(direction.z) < 0.9 else Vector((1, 0, 0))
        u = direction.cross(helper).normalized()
        v = direction.cross(u).normalized()
        for k in range(14):
            a = math.tau * k / 14
            ring = (u * math.cos(a) + v * math.sin(a))
            tooth = cone('tooth', rim_c + ring * mouth * 0.96 - direction * 0.02,
                         rim_c + ring * mouth * 0.7 - direction * 0.16, 0.034, 4)
            hadd(tooth, lambda p, n: (0.85, 0.8, 0.7))
    for s in (-1, 1):
        wire = bend([(s * 0.06, 0.12, 12.0), (s * 0.12, 0.2, 10.5), (s * 0.1, 0.3, 9.0), (s * 0.2, 0.34, 7.4)], 4)
        add(tube('cable', wire, [0.03] * len(wire), 4), lambda p, n: dark)

    bones = {
        'root': (None, None, None, 1.0),
        'hips': ('root', (0, 0.05, 6.2), (0, 0, 7.0), 0.9),
        'chest': ('hips', (0, 0.1, 7.0), (0, -0.1, 9.3), 1.0),
        'neck': ('chest', (0, 0.1, 9.5), (0, -0.4, 12.0), 0.3),
        'head': ('neck', (0, -0.42, 12.1), (0, -0.7, 12.6), 0.9),
    }
    for s, side in ((-1, 'L'), (1, 'R')):
        bones['arm' + side] = ('chest', (s * 0.9, 0.0, 9.3), (s * 1.18, -0.28, 6.4), 0.35)
        bones['fore' + side] = ('arm' + side, (s * 1.18, -0.28, 6.4), (s * 1.25, -0.55, 3.7), 0.3)
        bones['thigh' + side] = ('hips', (s * 0.55, 0.0, 6.3), (s * 0.86, -0.22, 3.3), 0.4)
        bones['shin' + side] = ('thigh' + side, (s * 0.86, -0.22, 3.3), (s * 0.9, 0.06, 0.4), 0.3)
    for part in parts:
        weigh(part, bones, only='head' if part in head_parts else None)
    rig('wailer', parts, bones, views=((1.0, -1.0, 0.25, ''), (0.5, -1.0, 0.1, '_front'), (-1.0, -0.2, 0.05, '_side')))


ONLY = sys.argv[sys.argv.index('--') + 2:] if '--' in sys.argv else []
MODELS = {'trex': trex, 'yeti': yeti, 'husk': husk, 'wailer': wailer}
for model_name, build in MODELS.items():
    if not ONLY or model_name in ONLY:
        build()


# The game loads each model as a script (the online host does not serve .glb files).
def pack():
    import base64, os
    folder = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', '..', 'models')
    for name in (ONLY or MODELS):
        with open(os.path.join(folder, name + '.glb'), 'rb') as source:
            data = base64.b64encode(source.read()).decode('ascii')
        with open(os.path.join(folder, name + '.js'), 'w') as target:
            target.write("// Made by tools/blender/creatures.py from %s.glb.\nexport default '%s';\n" % (name, data))


pack()
