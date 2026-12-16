"""Two ships for the sea: a container ship and a tanker, lofted from real hull sections.

Run:  blender -b --factory-startup --python tools/blender/ships.py -- models

Both are static meshes with the waterline at z = 0 and the bow towards -Y.  Colours live in vertex colours.
Also renders tools/preview/ships.png.
"""
import base64
import math
import os
import random
import sys

import bmesh
import bpy
from mathutils import Matrix, Vector, noise

HERE = os.path.dirname(os.path.abspath(__file__))
_source = open(os.path.join(HERE, 'creatures.py'), encoding='utf-8').read().split('\ndef trex')[0]
exec(compile(_source, 'creatures_helpers', 'exec'))
random.seed(5)

LENGTH, BEAM, DRAFT, FREEBOARD = 52.0, 9.0, 3.0, 3.4
STATIONS = 26


def lerp(a, b, t):
    return a + (b - a) * t


def half_beam(t):
    if t < 0.07:
        return BEAM / 2 * lerp(0.74, 1.0, t / 0.07)
    if t < 0.6:
        return BEAM / 2
    k = (t - 0.6) / 0.4
    return BEAM / 2 * max(0.03, math.cos(k * math.pi / 2) ** 0.75)


def station(t):
    """Hull section points for one station, as (x, z) pairs on the starboard side, keel to deck."""
    hb = half_beam(t)
    y = LENGTH / 2 - t * LENGTH
    keel = -DRAFT * (1.0 - 0.8 * max(0.0, (t - 0.82) / 0.18) ** 2)
    sheer = FREEBOARD + 1.6 * t ** 3 + 0.5 * (1 - t) ** 4
    return y, [(0.0, keel), (hb * 0.5, keel), (hb * 0.88, keel * 0.72), (hb * 0.99, keel * 0.18), (hb, 0.0),
               (hb * 1.03, sheer * 0.5), (hb * 1.06, sheer)]


def loft(rings, closed=False):
    bm = bmesh.new()
    verts = [[bm.verts.new(p) for p in ring] for ring in rings]
    for a, b in zip(verts, verts[1:]):
        count = len(a) if closed else len(a) - 1
        for i in range(count):
            j = (i + 1) % len(a)
            try:
                bm.faces.new((a[i], a[j], b[j], b[i]))
            except ValueError:
                pass
    return bm


def box(at, size, rot=0.0):
    bm = bmesh.new()
    bmesh.ops.create_cube(bm, size=1.0, matrix=Matrix.Translation(Vector(at)) @ Matrix.Rotation(rot, 4, 'Z')
                          @ Matrix.Diagonal((*size, 1)))
    return bm


def cylinder(at, radius, depth, segments=12, taper=1.0):
    bm = bmesh.new()
    bmesh.ops.create_cone(bm, cap_ends=True, segments=segments, radius1=radius, radius2=radius * taper, depth=depth,
                          matrix=Matrix.Translation(Vector(at)))
    return bm


def make(name, bm, colour):
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    obj = new_object(name, bm)
    paint(obj, colour)
    return obj


def rust(base, seed=0.0):
    """Streaks of rust running down paintwork."""
    def colour(p, n):
        k = noise.noise(Vector((p.x * 0.8, p.y * 0.35, p.z * 0.2 + seed)))
        streak = max(0.0, noise.noise(Vector((p.x * 3.0, p.y * 1.4, 1.0 + seed))) - 0.1) * 1.4 * (1.2 - min(1.0, max(0.0, p.z) / 4.0))
        c = mix(base, (0.34, 0.14, 0.06), min(1.0, streak))
        return tuple(x * (0.82 + 0.3 * k) for x in c)
    return colour


def hull_parts(hull_colour, antifoul):
    rings = []
    for i in range(STATIONS):
        t = i / (STATIONS - 1)
        y, pts = station(t)
        right = [Vector((x, y, z)) for x, z in pts]
        left = [Vector((-x, y, z)) for x, z in reversed(pts[1:])]
        rings.append(right + left)
    # ring layout: 0 keel .. 4 starboard waterline .. 6 starboard deck | 7 port deck .. 9 port waterline .. 12 port bilge
    lower = loft([ring[9:] + ring[:5] for ring in rings])
    starboard = loft([ring[4:7] for ring in rings])
    port = loft([[Vector((-v.x, v.y, v.z)) for v in ring[4:7]] for ring in rings])
    deck = loft([[ring[6], ring[7]] for ring in rings])
    cap = bmesh.new()
    try:
        cap.faces.new([cap.verts.new(v) for v in rings[0]])
    except ValueError:
        pass
    return [make('lower', lower, rust(antifoul, 3.0)), make('upper', starboard, rust(hull_colour)),
            make('port', port, rust(hull_colour, 9.0)),
            make('deck', deck, lambda p, n: tuple(x * (0.85 + 0.3 * noise.noise(p * 2.0)) for x in (0.13, 0.15, 0.13))),
            make('transom', cap, rust(hull_colour, 5.0))]


def superstructure(white=(0.78, 0.76, 0.7), funnel=(0.5, 0.12, 0.08), y0=LENGTH / 2 - 9.0, tiers=4):
    parts = []
    z = FREEBOARD + 0.2
    width = 7.0
    for i in range(tiers):
        h = 2.2
        w = width - i * 0.35
        parts.append(make('tier%d' % i, box((0, y0, z + h / 2), (w, 6.6 - i * 0.5, h)), lambda p, n: tuple(
            x * (0.85 + 0.25 * noise.noise(p * 3.0)) for x in white)))
        # a band of dark windows on each face
        parts.append(make('win%d' % i, box((0, y0, z + h * 0.55), (w + 0.06, 6.62 - i * 0.5, 0.55)), lambda p, n: (0.03, 0.045, 0.06)))
        z += h
    # bridge wings, wider than the house
    parts.append(make('wings', box((0, y0 - 0.2, z + 0.5), (BEAM * 0.98, 2.2, 1.0)), lambda p, n: tuple(x * 0.9 for x in white)))
    parts.append(make('bridgewin', box((0, y0 - 1.15, z + 0.55), (BEAM * 0.9, 0.08, 0.5)), lambda p, n: (0.04, 0.07, 0.1)))
    # funnel and mast
    parts.append(make('funnel', cylinder((0, y0 + 2.8, z - 1.3), 1.05, 3.6, 14, 0.8), lambda p, n: funnel if p.z < z + 0.1 else (0.05, 0.05, 0.05)))
    parts.append(make('mast', cylinder((0, y0 - 0.3, z + 3.2), 0.12, 4.6, 6, 0.6), lambda p, n: (0.5, 0.5, 0.48)))
    parts.append(make('radar', box((0, y0 - 0.3, z + 3.4), (2.4, 0.2, 0.14)), lambda p, n: (0.55, 0.55, 0.5)))
    return parts


CONTAINER = [(0.55, 0.14, 0.08), (0.12, 0.25, 0.5), (0.8, 0.45, 0.08), (0.62, 0.62, 0.58), (0.1, 0.38, 0.24), (0.7, 0.1, 0.08),
             (0.2, 0.22, 0.26), (0.78, 0.66, 0.15)]


def container_ship():
    parts = hull_parts((0.04, 0.06, 0.1), (0.3, 0.05, 0.04))
    parts += superstructure(funnel=(0.55, 0.1, 0.06))
    # Stacks of boxes, three wide, in bays along the deck. A few have slumped.
    y = LENGTH / 2 - 18.0
    while y > -LENGTH / 2 + 8:
        hb = half_beam((LENGTH / 2 - y) / LENGTH)
        bay = max(0, int((hb * 2 - 1.0) / 2.5))
        for col in range(bay):
            x = (col - (bay - 1) / 2) * 2.5
            for tier in range(random.choice([2, 3, 3, 4, 4])):
                colour = random.choice(CONTAINER)
                if random.random() < 0.08:
                    continue
                tilt = random.uniform(-0.04, 0.04) if random.random() < 0.2 else 0.0
                at = (x + random.uniform(-0.05, 0.05), y, FREEBOARD + 0.2 + tier * 2.65 + 1.3)
                parts.append(make('cont', box(at, (2.4, 6.0, 2.6), tilt), lambda p, n, c=colour: tuple(
                    v * (0.8 + 0.4 * noise.noise(p * 3.0)) for v in c)))
        y -= 6.4
    # forecastle: a winch house and a crane
    parts.append(make('winch', box((0, -LENGTH / 2 + 3.2, FREEBOARD + 0.9), (2.6, 2.0, 1.4)), lambda p, n: (0.45, 0.4, 0.34)))
    return parts


def tanker():
    parts = hull_parts((0.1, 0.1, 0.09), (0.22, 0.05, 0.04))
    parts += superstructure(white=(0.74, 0.74, 0.7), funnel=(0.1, 0.16, 0.3), tiers=3)
    # a long run of pipework, domes and a walkway over the cargo deck
    for dy in range(0, 8):
        y = LENGTH / 2 - 15.0 - dy * 3.6
        parts.append(make('dome', cylinder((0, y, FREEBOARD + 0.65), 0.7, 1.0, 10, 0.5), lambda p, n: (0.3, 0.3, 0.28)))
        parts.append(make('cross', box((0, y + 1.7, FREEBOARD + 0.45), (BEAM * 0.55, 0.25, 0.25)), lambda p, n: (0.32, 0.12, 0.06)))
    parts.append(make('walk', box((0, 0, FREEBOARD + 1.15), (0.9, LENGTH * 0.6, 0.15)), lambda p, n: (0.4, 0.38, 0.32)))
    parts.append(make('walkr1', box((0, 0, FREEBOARD + 0.8), (0.9, LENGTH * 0.6, 0.06)), lambda p, n: (0.4, 0.38, 0.32)))
    for x in (-3.0, 3.0):
        parts.append(make('pipe', box((x, -2, FREEBOARD + 0.45), (0.35, LENGTH * 0.55, 0.35)), lambda p, n: (0.28, 0.1, 0.05)))
    parts.append(make('manifold', box((0, -6, FREEBOARD + 0.7), (BEAM * 0.7, 1.4, 0.6)), lambda p, n: (0.28, 0.28, 0.26)))
    return parts


def skin_material():
    mat = bpy.data.materials.new('ship')
    mat.use_nodes = True
    shader = next(n for n in mat.node_tree.nodes if n.type == 'BSDF_PRINCIPLED')
    node = mat.node_tree.nodes.new('ShaderNodeVertexColor')
    node.layer_name = 'Col'
    mat.node_tree.links.new(node.outputs['Color'], shader.inputs['Base Color'])
    shader.inputs['Roughness'].default_value = 0.78
    shader.inputs['Metallic'].default_value = 0.25
    return mat


def join(parts, name):
    bpy.ops.object.select_all(action='DESELECT')
    for p in parts:
        p.select_set(True)
    bpy.context.view_layer.objects.active = parts[0]
    bpy.ops.object.join()
    obj = bpy.context.view_layer.objects.active
    obj.name = name
    obj.data.materials.clear()
    obj.data.materials.append(skin_material())
    for poly in obj.data.polygons:
        poly.use_smooth = False
    # flat shading on boxes, smooth on hull would be ideal; flat reads as a crisp low-poly ship
    return obj


def render_sheet(ships):
    scene = bpy.context.scene
    scene.render.engine = 'BLENDER_EEVEE'
    scene.render.resolution_x = 2000
    scene.render.resolution_y = 760
    world = bpy.data.worlds.new('dusk')
    world.use_nodes = True
    world.node_tree.nodes['Background'].inputs['Color'].default_value = (0.2, 0.17, 0.22, 1)
    world.node_tree.nodes['Background'].inputs['Strength'].default_value = 1.0
    scene.world = world
    sea = bpy.data.objects.new('sea', bpy.data.meshes.new('sea'))
    bm = box((0, 0, -0.05), (200, 200, 0.1))
    bm.to_mesh(sea.data)
    bm.free()
    mat = bpy.data.materials.new('sea')
    mat.use_nodes = True
    shader = next(n for n in mat.node_tree.nodes if n.type == 'BSDF_PRINCIPLED')
    shader.inputs['Base Color'].default_value = (0.02, 0.07, 0.1, 1)
    shader.inputs['Roughness'].default_value = 0.15
    sea.data.materials.append(mat)
    bpy.context.collection.objects.link(sea)
    for i, ship in enumerate(ships):
        ship.location = ((i - 0.5) * 66, 0, 0)
        ship.rotation_euler = (0.0, 0.0, 0.9 if i == 0 else -0.8)
    for name, loc, energy, colour in (('key', (-40, -60, 60), 90000, (1, 0.85, 0.7)), ('rim', (60, 50, 40), 40000, (0.6, 0.7, 1.0))):
        light = bpy.data.objects.new(name, bpy.data.lights.new(name, 'AREA'))
        light.data.energy = energy
        light.data.color = colour
        light.data.size = 30
        light.location = loc
        light.rotation_euler = (Vector((0, 0, 3)) - Vector(loc)).to_track_quat('-Z', 'Y').to_euler()
        bpy.context.collection.objects.link(light)
    camera = bpy.data.objects.new('camera', bpy.data.cameras.new('camera'))
    camera.data.lens = 38
    camera.location = (0, -118, 30)
    camera.rotation_euler = (math.radians(75), 0, 0)
    bpy.context.collection.objects.link(camera)
    scene.camera = camera
    scene.render.filepath = os.path.join(HERE, '..', 'preview', 'ships.png')
    bpy.ops.render.render(write_still=True)
    for obj in [sea, camera] + [o for o in bpy.data.objects if o.type == 'LIGHT']:
        bpy.data.objects.remove(obj, do_unlink=True)
    for ship in ships:
        ship.location = (0, 0, 0)
        ship.rotation_euler = (0, 0, 0)


def main():
    reset()
    a = join(container_ship(), 'container')
    b = join(tanker(), 'tanker')
    render_sheet([a, b])
    a.location = (0, 0, 0)
    os.makedirs(OUT, exist_ok=True)
    path = os.path.join(OUT, 'ship.glb')
    bpy.ops.export_scene.gltf(filepath=path, export_format='GLB', export_yup=True, export_apply=False)
    print('EXPORTED ship', os.path.getsize(path))
    with open(path, 'rb') as source:
        data = base64.b64encode(source.read()).decode('ascii')
    with open(os.path.join(os.path.abspath(OUT), 'ship.js'), 'w') as target:
        target.write("// Made by tools/blender/ships.py from ship.glb.\nexport default '%s';\n" % data)


main()
