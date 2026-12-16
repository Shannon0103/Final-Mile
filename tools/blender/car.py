"""Models the player's car: a tired old estate wagon, plus every upgrade as its own named part.

Run:  blender -b --factory-startup --python tools/blender/car.py -- models

The front points to Blender +Y (away from the camera in the game).

Node names the game relies on:
  wheelFL, wheelFR, wheelRL, wheelRR   spin about their own centres
  gun                                  the roof cannon, which recoils
  <upgrade><tier> or <upgrade><tier>_x shown once that upgrade reaches that tier
"""
import base64
import math
import os
import random
import sys

import bmesh
import bpy
from mathutils import Matrix, Vector, noise

OUT = sys.argv[sys.argv.index('--') + 1] if '--' in sys.argv else 'models'
random.seed(11)
bpy.ops.wm.read_factory_settings(use_empty=True)

MATERIALS = {}


def material(name, color, rough=0.6, metal=0.1, glow=None, strength=0.0, vertex=False):
    mat = bpy.data.materials.new(name)
    mat.use_nodes = True
    nodes = mat.node_tree.nodes
    shader = next(n for n in nodes if n.type == 'BSDF_PRINCIPLED')
    shader.inputs['Base Color'].default_value = (*color, 1)
    shader.inputs['Roughness'].default_value = rough
    shader.inputs['Metallic'].default_value = metal
    if glow:
        shader.inputs['Emission Color'].default_value = (*glow, 1)
        shader.inputs['Emission Strength'].default_value = strength
    if vertex:
        attribute = nodes.new('ShaderNodeVertexColor')
        attribute.layer_name = 'Col'
        mat.node_tree.links.new(attribute.outputs['Color'], shader.inputs['Base Color'])
    MATERIALS[name] = mat
    return mat


material('paint', (1, 1, 1), rough=0.52, metal=0.25, vertex=True)
material('primer', (0.16, 0.17, 0.17), rough=0.8)
material('glass', (0.012, 0.02, 0.026), rough=0.08, metal=0.7)
material('crack', (0.35, 0.42, 0.46), rough=0.3)
material('steel', (0.2, 0.19, 0.175), rough=0.42, metal=0.85)
material('rust', (0.13, 0.055, 0.025), rough=0.75, metal=0.5)
material('dark', (0.022, 0.02, 0.019), rough=0.7, metal=0.3)
material('rubber', (0.009, 0.008, 0.008), rough=0.95)
material('red', (0.3, 0.012, 0.006), rough=0.4, metal=0.3)
material('olive', (0.06, 0.075, 0.028), rough=0.65, metal=0.3)
material('yellow', (0.55, 0.3, 0.01), rough=0.5, metal=0.3)
material('tail', (0.35, 0.004, 0.002), rough=0.3, glow=(1.0, 0.02, 0.008), strength=2.2)
material('head', (0.8, 0.72, 0.5), rough=0.2, glow=(1.0, 0.85, 0.55), strength=4.0)
material('lamp', (0.8, 0.78, 0.7), rough=0.2, glow=(1.0, 0.9, 0.65), strength=3.0)


def make(name, bm, mat, smooth=False, bevel=0.0):
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    mesh = bpy.data.meshes.new(name)
    bm.to_mesh(mesh)
    bm.free()
    mesh.materials.append(MATERIALS[mat])
    obj = bpy.data.objects.new(name, mesh)
    bpy.context.collection.objects.link(obj)
    if bevel:
        mod = obj.modifiers.new('bevel', 'BEVEL')
        mod.width = bevel
        mod.segments = 2
        mod.limit_method = 'ANGLE'
        bpy.context.view_layer.objects.active = obj
        bpy.ops.object.modifier_apply(modifier=mod.name)
    for polygon in obj.data.polygons:
        polygon.use_smooth = smooth
    return obj


def box(center, size, mat, rot=(0, 0, 0), bevel=0.012):
    bm = bmesh.new()
    turn = Matrix.Rotation(rot[2], 4, 'Z') @ Matrix.Rotation(rot[1], 4, 'Y') @ Matrix.Rotation(rot[0], 4, 'X')
    bmesh.ops.create_cube(bm, size=1.0, matrix=Matrix.Translation(center) @ turn @ Matrix.Diagonal((*size, 1)))
    return make('box', bm, mat, bevel=min(bevel, min(size) * 0.3))


def tube(a, b, radius, mat, sides=8, tip=None):
    a, b = Vector(a), Vector(b)
    axis = b - a
    turn = Vector((0, 0, 1)).rotation_difference(axis.normalized()).to_matrix().to_4x4()
    bm = bmesh.new()
    bmesh.ops.create_cone(bm, cap_ends=True, segments=sides, radius1=radius,
                          radius2=radius if tip is None else tip, depth=axis.length,
                          matrix=Matrix.Translation((a + b) / 2) @ turn)
    return make('tube', bm, mat, smooth=sides > 8 and tip is None)


def rail(points, radius, mat):
    return [tube(a, b, radius, mat) for a, b in zip(points, points[1:])]


def spike(base, tip, radius, mat='steel'):
    return tube(base, tip, radius, mat, sides=6, tip=0.0)


def quad(points, mat):
    bm = bmesh.new()
    bm.faces.new([bm.verts.new(p) for p in points])
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    mesh = bpy.data.meshes.new('quad')
    bm.to_mesh(mesh)
    bm.free()
    mesh.materials.append(MATERIALS[mat])
    obj = bpy.data.objects.new('quad', mesh)
    bpy.context.collection.objects.link(obj)
    return obj


def prism(profile, half_width, mat, bevel=0.05):
    """A side outline in (y, z), pushed across the car. half_width may vary with height."""
    bm = bmesh.new()
    left = [bm.verts.new((-half_width(z), y, z)) for y, z in profile]
    right = [bm.verts.new((half_width(z), y, z)) for y, z in profile]
    bm.faces.new(left)
    bm.faces.new(list(reversed(right)))
    for i in range(len(profile)):
        j = (i + 1) % len(profile)
        bm.faces.new((left[i], left[j], right[j], right[i]))
    return make('prism', bm, mat, smooth=False, bevel=bevel)


def join(objects, name, origin=(0, 0, 0)):
    flat = []
    for o in objects:
        flat.extend(o if isinstance(o, list) else [o])
    bpy.ops.object.select_all(action='DESELECT')
    for o in flat:
        o.select_set(True)
    bpy.context.view_layer.objects.active = flat[0]
    if len(flat) > 1:
        bpy.ops.object.join()
    obj = bpy.context.view_layer.objects.active
    obj.name = name
    obj.data.name = name
    obj.data.transform(Matrix.Translation(-Vector(origin)))
    obj.location = origin
    return obj


def weather(obj, base, fade=1.0):
    """Cuts the panels finely and paints sun-fading, rust and road filth on the vertices."""
    bm = bmesh.new()
    bm.from_mesh(obj.data)
    for _ in range(3):
        long_edges = [e for e in bm.edges if e.calc_length() > 0.13]
        if not long_edges:
            break
        bmesh.ops.subdivide_edges(bm, edges=long_edges, cuts=1, use_grid_fill=True)
    bmesh.ops.triangulate(bm, faces=[f for f in bm.faces if len(f.verts) > 4])
    bm.to_mesh(obj.data)
    bm.free()

    mesh = obj.data
    layer = mesh.color_attributes.new('Col', 'BYTE_COLOR', 'CORNER')
    rust, dirt, bare = Vector((0.11, 0.035, 0.012)), Vector((0.07, 0.05, 0.032)), Vector((0.32, 0.28, 0.22))
    for loop, datum in zip(mesh.loops, layer.data):
        p = mesh.vertices[loop.vertex_index].co + obj.location
        colour = Vector(base) * (1.0 + noise.noise(p * 2.2) * 0.22 * fade)
        sun = max(0.0, noise.noise(p * 1.1 + Vector((4, 1, 7))))
        colour = colour.lerp(bare, min(1.0, sun * 1.5) * 0.55 * fade)
        patch = noise.noise(p * 3.4) * 0.65 + noise.noise(p * 9.0) * 0.45
        low = max(0.0, 1.0 - (p.z - 0.55) / 0.55)
        if patch > 0.34 - low * 0.2:
            colour = colour.lerp(rust, min(1.0, (patch - 0.34 + low * 0.2) * 7))
        colour = colour.lerp(dirt, min(1.0, low * low * (0.7 + noise.noise(p * 7.0))))
        datum.color = (max(0, colour.x), max(0, colour.y), max(0, colour.z), 1.0)


def arch(centre_y, radius=0.63, floor=0.56):
    """The cut-out over a wheel, front to back."""
    start = math.asin((floor - 0.52) / radius)
    return [(centre_y + radius * math.cos(a), 0.52 + radius * math.sin(a))
            for a in (start + (math.pi - 2 * start) * i / 10 for i in range(11))]


def cabin_width(z):
    return 0.965 - max(0.0, z - 1.3) * 0.17


PAINT = (0.36, 0.12, 0.028)
WHEELS = {'FL': (-1.04, 1.34), 'FR': (1.04, 1.34), 'RL': (-1.04, -1.34), 'RR': (1.04, -1.34)}


def body():
    parts = []
    low = [(-2.06, 0.6), (-2.1, 1.27), (-1.98, 1.33), (1.0, 1.34), (2.0, 1.17), (2.12, 1.0), (2.13, 0.6)]
    low += arch(1.34) + arch(-1.34)
    shell = prism(low, lambda z: 1.0, 'paint', bevel=0.07)
    weather(shell, PAINT)
    parts.append(shell)
    top = [(-2.04, 1.3), (-1.9, 1.98), (-1.74, 2.08), (0.22, 2.09), (0.42, 2.02), (1.08, 1.32)]
    cabin = prism(top, cabin_width, 'paint', bevel=0.055)
    weather(cabin, PAINT)
    parts.append(cabin)

    # Glass down both sides: rear quarter, back door, front door.
    for s in (-1, 1):
        for outline in ([(-1.8, 1.43), (-1.1, 1.43), (-1.1, 1.93), (-1.72, 1.93)],
                        [(-1.0, 1.43), (-0.14, 1.43), (-0.14, 1.95), (-1.0, 1.95)],
                        [(-0.04, 1.43), (0.84, 1.43), (0.3, 1.95), (-0.04, 1.95)]):
            parts.append(quad([(s * (cabin_width(z) + 0.012), y, z) for y, z in outline], 'glass'))
        # Door gaps, handles and mirrors.
        for y in (-1.05, -0.09, 0.93):
            parts.append(box((s * 1.0, y, 0.98), (0.012, 0.022, 0.66), 'dark', bevel=0))
        for y in (-0.86, 0.1):
            parts.append(box((s * 1.012, y, 1.17), (0.03, 0.17, 0.045), 'steel'))
        parts.append(tube((s * 0.96, 0.98, 1.36), (s * 1.18, 0.98, 1.45), 0.025, 'dark'))
        parts.append(box((s * 1.22, 0.96, 1.5), (0.14, 0.09, 0.17), 'dark'))
        parts.append(box((s * 1.005, 0.0, 0.66), (0.05, 1.3, 0.09), 'dark'))

    # Windscreen and rear window, each laid just proud of its slope.
    def pane(y0, z0, y1, z1, lift, mat, inset=0.1):
        pts = []
        for x_sign, t in ((-1, 0.13), (1, 0.13), (1, 0.88), (-1, 0.88)):
            y, z = y0 + (y1 - y0) * t, z0 + (z1 - z0) * t
            pts.append((x_sign * (cabin_width(z) - inset), y + lift, z))
        return quad(pts, mat)
    parts.append(pane(1.08, 1.32, 0.42, 2.02, 0.022, 'glass'))
    parts.append(pane(-2.04, 1.3, -1.9, 1.98, -0.022, 'glass', 0.13))

    # The back end, which the player looks at most.
    for x, lit in ((-0.8, 'tail'), (0.8, 'tail')):
        parts.append(box((x, -2.11, 1.07), (0.28, 0.05, 0.3), 'dark'))
        parts.append(box((x, -2.14, 1.1), (0.22, 0.03, 0.18), lit))
        parts.append(box((x, -2.14, 0.97), (0.22, 0.03, 0.05), 'crack'))
    parts.append(box((0.04, -2.12, 0.98), (0.6, 0.03, 0.18), 'yellow'))
    parts.append(box((0, -2.115, 1.2), (1.1, 0.02, 0.02), 'dark', bevel=0))
    parts.append(box((0, -2.13, 1.16), (0.22, 0.04, 0.05), 'steel'))
    # A bumper hanging slightly crooked, and the exhaust.
    parts.append(box((0.02, -2.17, 0.7), (2.06, 0.16, 0.17), 'steel', rot=(0, 0.035, 0)))
    parts.append(tube((-0.62, -1.6, 0.5), (-0.62, -2.28, 0.47), 0.065, 'rust', sides=10))
    # Front: bumper, grille, headlamps.
    parts.append(box((0, 2.18, 0.7), (2.04, 0.14, 0.18), 'steel', rot=(0, -0.02, 0)))
    parts.append(box((0, 2.13, 0.95), (1.0, 0.04, 0.22), 'dark'))
    for i in range(6):
        parts.append(box((-0.4 + i * 0.16, 2.155, 0.95), (0.03, 0.02, 0.19), 'steel', bevel=0))
    for x in (-0.74, 0.74):
        parts.append(box((x, 2.14, 0.96), (0.3, 0.05, 0.19), 'head'))

    # Ugliness: a replacement door in grey primer, a patched bonnet and a bent aerial.
    parts.append(box((-1.008, -0.57, 1.02), (0.018, 0.9, 0.55), 'primer'))
    parts.append(box((0.45, 1.55, 1.262), (0.62, 0.55, 0.02), 'primer', rot=(-0.168, 0, 0.12)))
    parts.append(rail([(0.86, 0.9, 1.36), (0.9, 0.82, 2.15), (0.98, 0.55, 2.55)], 0.012, 'steel'))
    # Roof gutters.
    for s in (-1, 1):
        parts.append(tube((s * 0.8, -1.75, 2.1), (s * 0.8, 0.2, 2.11), 0.028, 'dark'))
    return join(parts, 'body')


def wheel(key):
    x, y = WHEELS[key]
    s = 1 if x > 0 else -1
    c = Vector((x, y, 0.52))
    parts = []
    bm = bmesh.new()
    turn = Matrix.Rotation(math.pi / 2, 4, 'Y')
    bmesh.ops.create_cone(bm, cap_ends=True, segments=24, radius1=0.5, radius2=0.5, depth=0.4,
                          matrix=Matrix.Translation(c) @ turn)
    parts.append(make('tyre', bm, 'rubber', bevel=0.09))
    parts.append(tube(c + Vector((s * 0.19, 0, 0)), c + Vector((s * 0.215, 0, 0)), 0.3, 'rust', sides=18))
    parts.append(tube(c + Vector((s * 0.21, 0, 0)), c + Vector((s * 0.25, 0, 0)), 0.1, 'steel', sides=10))
    for i in range(5):
        a = i * math.tau / 5
        d = Vector((0, math.cos(a), math.sin(a)))
        parts.append(tube(c + Vector((s * 0.225, 0, 0)) + d * 0.08, c + Vector((s * 0.225, 0, 0)) + d * 0.27, 0.035, 'steel', sides=6))
    return join(parts, 'wheel' + key, c)


def tyre_upgrades(key, parent):
    x, y = WHEELS[key]
    s = 1 if x > 0 else -1
    c = Vector((x, y, 0.52))
    lugs = []
    for i in range(16):
        a = i * math.tau / 16
        d = Vector((0, math.cos(a), math.sin(a)))
        lugs.append(box(c + d * 0.515, (0.45, 0.11, 0.07), 'rubber', rot=(a - math.pi / 2, 0, 0)))
    ring = []
    for i in range(20):
        a0, a1 = i * math.tau / 20, (i + 1) * math.tau / 20
        p0 = c + Vector((s * 0.225, math.cos(a0) * 0.33, math.sin(a0) * 0.33))
        p1 = c + Vector((s * 0.225, math.cos(a1) * 0.33, math.sin(a1) * 0.33))
        ring.append(tube(p0, p1, 0.028, 'yellow', sides=6))
    spikes = [spike(c + Vector((s * 0.24, 0, 0)), c + Vector((s * 0.58, 0, 0)), 0.09)]
    for i in range(5):
        a = i * math.tau / 5
        base = c + Vector((s * 0.22, math.cos(a) * 0.18, math.sin(a) * 0.18))
        spikes.append(spike(base, base + Vector((s * 0.2, 0, 0)), 0.04))
    for name, pieces in (('tyres1_', lugs), ('tyres2_', ring), ('tyres3_', spikes)):
        child = join(pieces, name + key, c)
        child.parent = parent
        child.matrix_parent_inverse = Matrix.Identity(4)
        child.location = (0, 0, 0)


def plate(center, size, mat, rot=(0, 0, 0)):
    """A welded-on sheet with a rivet at each corner."""
    out = [box(center, size, mat, rot=rot)]
    thin = min(range(3), key=lambda i: size[i])
    wide = [i for i in range(3) if i != thin]
    turn = Matrix.Rotation(rot[2], 4, 'Z') @ Matrix.Rotation(rot[1], 4, 'Y') @ Matrix.Rotation(rot[0], 4, 'X')
    for a in (-1, 1):
        for b in (-1, 1):
            for face in (-1, 1):
                local = [0, 0, 0]
                local[wide[0]] = a * (size[wide[0]] / 2 - 0.05)
                local[wide[1]] = b * (size[wide[1]] / 2 - 0.05)
                local[thin] = face * size[thin] / 2
                out.append(box(Vector(center) + turn @ Vector(local), (0.04, 0.04, 0.04), 'steel', bevel=0))
    return out


def upgrades():
    # --- Armour plating ---
    one = []
    for s in (-1, 1):
        one += plate((s * 1.04, 0.42, 1.02), (0.035, 0.92, 0.55), 'rust' if s < 0 else 'steel', rot=(0.04 * s, 0, 0))
        one += plate((s * 1.04, -0.6, 1.0), (0.035, 0.82, 0.5), 'steel' if s < 0 else 'olive', rot=(-0.05, 0, 0))
        one += plate((s * 1.035, -1.82, 1.14), (0.035, 0.42, 0.3), 'primer')
    one += plate((0.08, -2.125, 1.23), (1.2, 0.03, 0.17), 'steel', rot=(0, 0.03, 0))
    join(one, 'hull1')

    two = []
    for s in (-1, 1):
        for z in (1.56, 1.7, 1.84):
            x = s * (cabin_width(z) + 0.06)
            two.append(tube((x, -1.75, z), (x, 0.65 - (z - 1.43) * 1.0, z), 0.024, 'steel'))
        for y in (-1.55, -0.6, 0.2):
            two.append(tube((s * 1.04, y, 1.4), (s * 0.92, y, 1.98), 0.028, 'steel'))
    two += plate((0, -0.95, 2.135), (1.4, 1.2, 0.04), 'rust')
    for y in (-1.4, -1.1, -0.8, -0.5):
        two.append(box((0, y, 2.17), (1.3, 0.07, 0.035), 'steel'))
    join(two, 'hull2')

    three = []
    for s in (-1, 1):
        three += plate((s * 1.09, 0.0, 0.62), (0.07, 1.44, 0.34), 'dark', rot=(0, -0.22 * s, 0))
        for y in (-0.55, -0.18, 0.19, 0.56):
            three.append(spike((s * 1.12, y, 0.64), (s * 1.42, y, 0.62), 0.06))
        three.append(rail([(s * 1.04, -2.06, 1.3), (s * 0.93, -1.86, 2.2), (s * 0.9, 0.3, 2.22), (s * 1.04, 1.1, 1.36)], 0.045, 'dark'))
    for y in (-1.86, -0.3, 0.3):
        three.append(tube((-0.91, y, 2.21), (0.91, y, 2.21), 0.04, 'dark'))
    # A slotted steel shutter over the rear window.
    for z, y in ((1.46, -2.1), (1.6, -2.075), (1.74, -2.045), (1.88, -2.015)):
        three.append(box((0, y, z), (1.5, 0.035, 0.09), 'rust', rot=(-0.2, 0, 0)))
    for i in range(7):
        x = -0.66 + i * 0.22
        three.append(tube((x, 1.14, 1.34), (x * 0.93, 0.48, 2.06), 0.018, 'steel'))
    join(three, 'hull3')

    # --- Bull bar ---
    bar = []
    for z in (0.72, 1.12):
        bar.append(tube((-0.98, 2.36, z), (0.98, 2.36, z), 0.06, 'steel', sides=10))
    for x in (-0.95, -0.35, 0.35, 0.95):
        bar.append(tube((x, 2.36, 0.62), (x, 2.36, 1.2), 0.05, 'steel', sides=10))
        bar.append(tube((x, 2.36, 0.72), (x, 2.12, 0.72), 0.05, 'dark'))
    join(bar, 'ram1')

    guard = []
    for s in (-1, 1):
        guard.append(rail([(s * 0.95, 2.36, 1.12), (s * 1.22, 1.95, 1.18), (s * 1.2, 1.0, 0.8)], 0.055, 'dark'))
        guard += plate((s * 0.66, 2.42, 0.9), (0.58, 0.04, 0.42), 'rust')
        guard.append(spike((s * 1.2, 1.96, 1.18), (s * 1.55, 2.05, 1.24), 0.07))
    join(guard, 'ram2')

    plow = []
    for s in (-1, 1):
        plow += plate((s * 0.72, 2.55, 0.55), (1.58, 0.09, 0.52), 'yellow', rot=(-0.18, 0, -0.32 * s))
        for i in range(4):
            x = 0.2 + i * 0.36
            y = 2.82 - x * 0.33
            plow.append(spike((s * x, y, 0.66), (s * (x + 0.1), y + 0.4, 0.7), 0.075))
        plow.append(spike((s * 1.4, 2.32, 0.55), (s * 1.78, 2.3, 0.55), 0.09))
    join(plow, 'ram3')

    # --- Tyres: flared guards over the wheels ---
    flares = []
    for x, y in WHEELS.values():
        s = 1 if x > 0 else -1
        for i in range(7):
            a = math.radians(30 + i * 20)
            flares.append(box((s * 1.14, y + math.cos(a) * 0.66, 0.52 + math.sin(a) * 0.66), (0.34, 0.25, 0.05), 'dark', rot=(a - math.pi / 2, 0, 0)))
    join(flares, 'tyres2_guards')

    # --- Jump jets ---
    springs = []
    for x, y in WHEELS.values():
        s = 1 if x > 0 else -1
        for dy in (-0.62, 0.62):
            if abs(y + dy) > 1.9:
                continue
            for i in range(5):
                z = 0.56 + i * 0.09
                springs.append(box((s * 1.03, y + dy, z), (0.12, 0.13, 0.04), 'red', rot=(0, 0.25 * (-1) ** i, 0)))
            springs.append(tube((s * 1.02, y + dy, 0.48), (s * 1.02, y + dy, 1.06), 0.028, 'steel'))
    join(springs, 'jumps1')

    boosters = []
    for s in (-1, 1):
        boosters.append(tube((s * 1.14, -2.3, 0.98), (s * 1.14, -1.62, 0.98), 0.14, 'olive', sides=14))
        boosters.append(tube((s * 1.14, -1.62, 0.98), (s * 1.14, -1.45, 0.98), 0.14, 'red', sides=14, tip=0.02))
        boosters.append(tube((s * 1.14, -2.45, 0.98), (s * 1.14, -2.3, 0.98), 0.17, 'dark', sides=14, tip=0.11))
        boosters.append(box((s * 1.04, -1.95, 0.98), (0.12, 0.34, 0.08), 'steel'))
    join(boosters, 'jumps2')

    rockets = []
    for x in (-0.33, 0.33):
        rockets.append(tube((x, -2.0, 0.56), (x, -2.3, 0.54), 0.13, 'steel', sides=14))
        rockets.append(tube((x, -2.3, 0.54), (x, -2.52, 0.53), 0.13, 'dark', sides=14, tip=0.19))
        rockets.append(tube((x, -2.47, 0.533), (x, -2.49, 0.532), 0.11, 'lamp', sides=14))
    for s in (-1, 1):
        rockets.append(box((s * 0.98, -2.0, 1.62), (0.05, 0.42, 0.62), 'red', rot=(0.35, 0, 0)))
    join(rockets, 'jumps3')

    # --- Shell rack ---
    crates = []
    for x, y in ((-0.45, -1.52), (0.42, -1.45)):
        crates.append(box((x, y, 2.28), (0.55, 0.42, 0.27), 'olive', rot=(0, 0, 0.12 * x)))
        crates.append(box((x, y, 2.3), (0.57, 0.08, 0.29), 'dark', rot=(0, 0, 0.12 * x)))
        crates.append(box((x, y - 0.215, 2.28), (0.2, 0.015, 0.07), 'yellow', rot=(0, 0, 0.12 * x)))
    join(crates, 'ammo1')

    belt = []
    for i in range(15):
        x = -0.62 + i * 0.088
        z = 1.3 - math.sin(i / 14 * math.pi) * 0.14
        belt.append(tube((x, -2.19, z - 0.08), (x, -2.19, z + 0.06), 0.032, 'yellow'))
        belt.append(spike((x, -2.19, z + 0.06), (x, -2.19, z + 0.13), 0.032, 'red'))
    join(belt, 'ammo3')

    # --- Light bar ---
    lights = [box((0, 0.3, 2.27), (1.62, 0.12, 0.09), 'dark')]
    for s in (-1, 1):
        lights.append(tube((s * 0.72, 0.3, 2.08), (s * 0.72, 0.3, 2.25), 0.035, 'dark'))
    for i in range(6):
        x = -0.62 + i * 0.248
        lights.append(box((x, 0.355, 2.27), (0.2, 0.03, 0.1), 'lamp'))
        lights.append(box((x, 0.23, 2.27), (0.19, 0.02, 0.05), 'yellow'))
    join(lights, 'lights1')

    spots = []
    for s in (-1, 1):
        spots.append(tube((s * 0.98, 0.88, 1.55), (s * 1.16, 0.94, 1.62), 0.03, 'dark'))
        spots.append(tube((s * 1.17, 0.82, 1.64), (s * 1.17, 1.02, 1.64), 0.14, 'steel', sides=14))
        spots.append(tube((s * 1.17, 1.02, 1.64), (s * 1.17, 1.045, 1.64), 0.12, 'lamp', sides=14))
        spots.append(box((s * 0.62, -1.84, 2.2), (0.22, 0.1, 0.12), 'dark'))
        spots.append(box((s * 0.62, -1.9, 2.2), (0.18, 0.02, 0.08), 'tail'))
    join(spots, 'lights2')

    # --- Sealed cab ---
    snorkel = rail([(1.02, 1.5, 1.05), (1.1, 1.15, 1.3), (1.04, 0.75, 1.72), (0.99, 0.36, 2.16), (0.99, 0.36, 2.42)], 0.085, 'dark')
    snorkel.append(tube((0.99, 0.36, 2.42), (0.99, 0.5, 2.46), 0.13, 'dark', sides=12))
    join(snorkel, 'seal1')

    tanks = []
    for x in (-0.72, -0.44):
        tanks.append(tube((x, -2.24, 1.3), (x, -2.2, 1.86), 0.12, 'yellow', sides=14))
        tanks.append(tube((x, -2.2, 1.86), (x, -2.195, 1.96), 0.05, 'steel'))
    for z in (1.42, 1.72):
        tanks.append(box((-0.58, -2.28 + (z - 1.3) * 0.07, z), (0.56, 0.05, 0.06), 'dark'))
    for s in (-1, 1):
        for a, b in (((-1.84, 1.39), (0.9, 1.39)), ((-1.76, 1.98), (0.3, 1.99))):
            tanks.append(tube((s * (cabin_width(a[1]) + 0.025), a[0], a[1]), (s * (cabin_width(b[1]) + 0.025), b[0], b[1]), 0.035, 'rubber'))
    join(tanks, 'seal2')

    # --- Auto-turret ---
    turret = [tube((0.5, -0.75, 2.1), (0.5, -0.75, 2.34), 0.11, 'dark', sides=12),
              box((0.5, -0.75, 2.46), (0.34, 0.4, 0.24), 'yellow', bevel=0.05),
              tube((0.5, -0.55, 2.47), (0.5, -0.05, 2.47), 0.045, 'dark'),
              box((0.5, -0.54, 2.54), (0.1, 0.05, 0.06), 'tail')]
    join(turret, 'turret1')


def gun():
    origin = (0, -0.42, 2.1)
    base = [tube((0, -0.42, 2.09), (0, -0.42, 2.22), 0.3, 'dark', sides=16),
            box((0, -0.45, 2.36), (0.34, 0.55, 0.26), 'steel', bevel=0.05),
            tube((0, -0.2, 2.37), (0, 0.72, 2.37), 0.065, 'dark', sides=10),
            tube((0, 0.62, 2.37), (0, 0.76, 2.37), 0.095, 'dark', sides=10)]
    cannon = join(base, 'gun', origin)
    extras = {
        'ammo2_drum': [tube((-0.3, -0.5, 2.36), (-0.14, -0.5, 2.36), 0.2, 'olive', sides=16),
                       box((-0.15, -0.5, 2.42), (0.1, 0.2, 0.08), 'yellow')],
        'ammo3_barrels': [tube((s * 0.16, -0.25, 2.35), (s * 0.16, 0.95, 2.35), 0.05, 'steel', sides=10) for s in (-1, 1)],
    }
    for name, pieces in extras.items():
        child = join(pieces, name, origin)
        child.parent = cannon
        child.matrix_parent_inverse = Matrix.Identity(4)
        child.location = (0, 0, 0)


def export():
    os.makedirs(OUT, exist_ok=True)
    path = os.path.join(OUT, 'car.glb')
    bpy.ops.export_scene.gltf(filepath=path, export_format='GLB', export_yup=True, export_apply=False,
                              export_skins=False, export_animations=False)
    tris = sum(sum(len(p.vertices) - 2 for p in o.data.polygons) for o in bpy.data.objects if o.type == 'MESH')
    print(f'EXPORTED car: {tris} triangles, {os.path.getsize(path)} bytes')
    with open(path, 'rb') as source:
        data = base64.b64encode(source.read()).decode('ascii')
    with open(os.path.join(OUT, 'car.js'), 'w') as target:
        target.write("// Made by tools/blender/car.py from car.glb.\nexport default '%s';\n" % data)


def preview():
    """Two pictures with every upgrade fitted and two of the bare car, from behind and in front."""
    scene = bpy.context.scene
    scene.render.engine = 'BLENDER_WORKBENCH'
    scene.display.shading.light = 'STUDIO'
    scene.display.shading.color_type = 'MATERIAL'
    for name, mat in MATERIALS.items():
        shader = next(n for n in mat.node_tree.nodes if n.type == 'BSDF_PRINCIPLED')
        colour = shader.inputs['Base Color'].default_value
        mat.diffuse_color = (*PAINT, 1) if name == 'paint' else colour
    scene.render.resolution_x = 800
    scene.render.resolution_y = 560
    camera = bpy.data.objects.new('camera', bpy.data.cameras.new('camera'))
    scene.collection.objects.link(camera)
    scene.camera = camera
    folder = os.path.join(os.path.dirname(os.path.abspath(OUT)), 'tools', 'preview')
    extras = [o for o in bpy.data.objects if o.type == 'MESH' and any(o.name.startswith(k) for k in
              ('hull', 'ram', 'tyres', 'jumps', 'ammo', 'lights', 'seal', 'turret'))]
    for label, shown in (('bare', False), ('full', True)):
        for o in extras:
            o.hide_render = not shown
        for view, where in (('rear', (4.2, -6.6, 4.2)), ('front', (-4.6, 6.4, 3.0))):
            camera.location = Vector(where)
            camera.rotation_euler = (Vector((0, 0, 1.1)) - camera.location).to_track_quat('-Z', 'Y').to_euler()
            scene.render.filepath = os.path.join(folder, f'car_{label}_{view}.png')
            bpy.ops.render.render(write_still=True)


body()
for key in WHEELS:
    tyre_upgrades(key, wheel(key))
upgrades()
gun()
export()
preview()
