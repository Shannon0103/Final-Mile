"""The redesigned undead: one gaunt, hunched body with four clothing palettes and bolt-on gear,
plus the lean, long-armed latcher.  Also renders tools/preview/zombies.png, a concept sheet.

Run:  blender -b --factory-startup --python tools/blender/zombies.py -- models

Gear is exported as separate, named meshes so the game can show or hide it per zombie
(hood, mask, bag, helmet, pauldrons, plate) and knock it off as an armoured zombie is shot.
The body carries four colour sets (Col, Col1, Col2, Col3); the game picks one per zombie.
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
# Reuse the helpers (flesh, cone, ball, weigh, ...) from the creature script without running its builds.
_source = open(os.path.join(HERE, 'creatures.py'), encoding='utf-8').read().split('\ndef trex')[0]
exec(compile(_source, 'creatures_helpers', 'exec'))
random.seed(11)

PALETTES = {
    # name: (skin, top, bottom, long sleeves, stripes)
    'hoodie': ((0.24, 0.25, 0.22), (0.05, 0.055, 0.07), (0.03, 0.04, 0.065), True, False),
    'tee':    ((0.31, 0.28, 0.23), (0.17, 0.125, 0.09), (0.055, 0.04, 0.03), False, False),
    'hivis':  ((0.2, 0.25, 0.2), (0.52, 0.17, 0.02), (0.04, 0.05, 0.04), False, True),
    'burnt':  ((0.045, 0.035, 0.03), (0.035, 0.028, 0.022), (0.02, 0.02, 0.02), False, False),
}
GORE = (0.09, 0.006, 0.003)


def face_mark(p, lean=False):
    """Sunken eye sockets and a gaping mouth on the head, or None."""
    cy, cz = (-0.44, 1.635) if lean else (-0.33, 1.68)
    if p.y < cy - 0.07:
        for sx in (-1, 1):
            if (p.x - sx * 0.05) ** 2 / 0.0011 + (p.z - (cz + 0.025)) ** 2 / 0.0007 < 1:
                return (0.008, 0.004, 0.003)
        if abs(p.x) < 0.045 and abs(p.z - (cz - 0.075)) < 0.022:
            return (0.04, 0.003, 0.003)
    return None


def clothes_colour(palette, p):
    skin, top, bottom, long_sleeves, stripes = PALETTES[palette]
    hem = 0.98 + noise.noise(Vector((p.x * 9, p.y * 9, 3))) * 0.05
    sleeve_end = 1.1 if long_sleeves else 1.3
    if p.z > 1.6:
        colour = skin
        if face_mark(p):
            return face_mark(p)
    elif p.z > hem:
        arm = abs(p.x) > 0.27
        colour = (skin if p.z < sleeve_end else top) if arm else top
        if long_sleeves and arm and p.z < 1.12 and p.y < -0.5:
            colour = skin
        if stripes and not arm and (abs(p.z - 1.2) < 0.022 or abs(p.z - 1.34) < 0.022):
            colour = (0.62, 0.62, 0.5)
        if not arm and noise.noise(p * 4.0 + Vector((5, 5, 5))) > 0.4:
            colour = skin  # torn open
    else:
        colour = skin if p.z < 0.2 or (p.z < 0.62 and noise.noise(p * 5.0) > 0.35) else bottom
    if noise.noise(p * 7.0) > 0.4 and palette != 'burnt':
        colour = GORE
    k = 1.0 + noise.noise(p * 11.0) * 0.4
    if palette == 'burnt' and noise.noise(p * 6.0 + Vector((1, 2, 3))) > 0.45:
        return (0.5 * k, 0.11 * k, 0.01 * k)  # glowing cracks
    return tuple(c * k for c in colour)


def paint_layer(obj, name, colour):
    mesh = obj.data
    mesh.update()
    layer = mesh.color_attributes.new(name, 'FLOAT_COLOR', 'POINT')
    for i, v in enumerate(mesh.vertices):
        c = colour(v.co, v.normal)
        layer.data[i].color = (c[0], c[1], c[2], 1.0)


def flat_material(name, colour, metal=0.0, rough=0.7, emit=None, strength=0.0):
    mat = bpy.data.materials.new(name)
    mat.use_nodes = True
    shader = next(n for n in mat.node_tree.nodes if n.type == 'BSDF_PRINCIPLED')
    shader.inputs['Base Color'].default_value = (*colour, 1.0)
    shader.inputs['Metallic'].default_value = metal
    shader.inputs['Roughness'].default_value = rough
    if emit:
        shader.inputs['Emission Color'].default_value = (*emit, 1.0)
        shader.inputs['Emission Strength'].default_value = strength
    return mat


def skin_material(layer):
    mat = bpy.data.materials.new('skin_' + layer)
    mat.use_nodes = True
    shader = next(n for n in mat.node_tree.nodes if n.type == 'BSDF_PRINCIPLED')
    node = mat.node_tree.nodes.new('ShaderNodeVertexColor')
    node.layer_name = layer
    mat.node_tree.links.new(node.outputs['Color'], shader.inputs['Base Color'])
    shader.inputs['Roughness'].default_value = 0.85
    return mat


def solid(name, bm, material, bone_name=None):
    obj = new_object(name, bm)
    obj.data.materials.append(material)
    for poly in obj.data.polygons:
        poly.use_smooth = True
    return obj


def sphere_bm(at, radius, scale=(1, 1, 1), subdiv=2):
    bm = bmesh.new()
    bmesh.ops.create_icosphere(bm, subdivisions=subdiv, radius=radius,
                               matrix=Matrix.Translation(Vector(at)) @ Matrix.Diagonal((*scale, 1)))
    return bm


def box_bm(at, size, rot=(0, 0, 0)):
    bm = bmesh.new()
    bmesh.ops.create_cube(bm, size=1.0, matrix=Matrix.Translation(Vector(at)) @ Matrix.Rotation(rot[0], 4, 'X')
                          @ Matrix.Rotation(rot[1], 4, 'Y') @ Matrix.Rotation(rot[2], 4, 'Z') @ Matrix.Diagonal((*size, 1)))
    return bm


def cyl_bm(at, radius, depth, axis='Z', segments=10, taper=1.0):
    bm = bmesh.new()
    rot = {'Z': Matrix.Identity(4), 'X': Matrix.Rotation(math.pi / 2, 4, 'Y'), 'Y': Matrix.Rotation(math.pi / 2, 4, 'X')}[axis]
    bmesh.ops.create_cone(bm, cap_ends=True, segments=segments, radius1=radius, radius2=radius * taper, depth=depth,
                          matrix=Matrix.Translation(Vector(at)) @ rot)
    return bm


def merge(*bms):
    out = bmesh.new()
    for bm in bms:
        mesh = bpy.data.meshes.new('tmp')
        bm.to_mesh(mesh)
        out.from_mesh(mesh)
        bpy.data.meshes.remove(mesh)
        bm.free()
    return out


HEAD = Vector((0, -0.33, 1.68))


def gear(mats):
    """Every bolt-on piece, in body space, keyed by name -> (object, bone)."""
    out = {}
    # Hood: a cowl over the back and top of the head with the face left open.
    bm = sphere_bm(HEAD + Vector((0, 0.045, 0.03)), 0.165, (1.0, 1.05, 1.0))
    bmesh.ops.delete(bm, geom=[f for f in bm.faces if f.calc_center_median().y < HEAD.y - 0.06 and
                               f.calc_center_median().z < HEAD.z + 0.12], context='FACES')
    bmesh.ops.create_cone(bm, cap_ends=True, segments=8, radius1=0.12, radius2=0.01, depth=0.15,
                          matrix=Matrix.Translation(HEAD + Vector((0, 0.17, -0.1))) @ Matrix.Rotation(-1.9, 4, 'X'))
    # shoulders draped under the head
    bm = merge(bm, sphere_bm((0, -0.2, 1.49), 0.17, (1.5, 1.0, 0.45)))
    out['hood'] = (solid('hood', bm, mats['hood']), 'head')

    # Gas mask: a snout, two round lenses and a strap.
    bm = merge(cyl_bm((0, -0.5, 1.64), 0.05, 0.11, 'Y', 10, 0.75),
               sphere_bm((0, -0.46, 1.67), 0.075, (1.05, 0.7, 1.0)),
               cyl_bm((0, -0.33, 1.71), 0.128, 0.04, 'Z', 12))
    out['mask'] = (solid('mask', bm, mats['rubber']), 'head')
    lenses = merge(sphere_bm((-0.055, -0.495, 1.715), 0.034, (1, 0.5, 1), 1),
                   sphere_bm((0.055, -0.495, 1.715), 0.034, (1, 0.5, 1), 1))
    out['lenses'] = (solid('lenses', lenses, mats['lens']), 'head')

    # Brick bag on the back, with a strap over each shoulder.
    bm = merge(box_bm((0, 0.07, 1.24), (0.3, 0.17, 0.32)), box_bm((0, 0.09, 1.07), (0.26, 0.14, 0.12), (0, 0, 0.0)),
               box_bm((-0.11, -0.07, 1.36), (0.045, 0.3, 0.025), (0.5, 0, 0)), box_bm((0.11, -0.07, 1.36), (0.045, 0.3, 0.025), (0.5, 0, 0)))
    out['bag'] = (solid('bag', bm, mats['canvas']), 'chest')

    # Riot helmet: a dome with a brow bar and a glowing visor slit.
    bm = sphere_bm(HEAD + Vector((0, 0.01, 0.035)), 0.158, (1.0, 1.05, 0.95))
    bmesh.ops.delete(bm, geom=[f for f in bm.faces if f.calc_center_median().z < HEAD.z - 0.02], context='FACES')
    bm = merge(bm, box_bm(HEAD + Vector((0, -0.16, 0.02)), (0.27, 0.03, 0.04)),
               box_bm(HEAD + Vector((0, 0.0, 0.2)), (0.04, 0.22, 0.03)))
    out['helmet'] = (solid('helmet', bm, mats['steel']), 'head')
    visor = box_bm(HEAD + Vector((0, -0.155, -0.005)), (0.19, 0.02, 0.02))
    out['visor'] = (solid('visor', visor, mats['glow_red']), 'head')

    # Pauldrons: car-door shoulder plates, one a tyre strip.
    for s, side in ((-1, 'L'), (1, 'R')):
        bm = merge(sphere_bm((s * 0.26, -0.13, 1.43), 0.115, (1.15, 1.0, 0.55)),
                   cyl_bm((s * 0.27, -0.13, 1.5), 0.012, 0.11, 'Z', 5, 0.2))
        out['pauld' + side] = (solid('pauld' + side, bm, mats['steel']), 'arm' + side)

    # Chest plate: a bent sheet with a rust-coloured tyre strap crossing it.
    bm = merge(box_bm((0, -0.3, 1.3), (0.34, 0.05, 0.36), (-0.35, 0, 0)), box_bm((0, -0.06, 1.1), (0.3, 0.06, 0.1)))
    out['plate'] = (solid('plate', bm, mats['steel']), 'chest')
    strap = box_bm((0, -0.315, 1.3), (0.05, 0.055, 0.5), (-0.35, 0, 0.7))
    out['strap'] = (solid('strap', strap, mats['rubber']), 'chest')
    return out


def make_mats():
    return {
        'hood': flat_material('hood', (0.04, 0.045, 0.05), rough=0.95),
        'rubber': flat_material('rubber', (0.025, 0.027, 0.025), rough=0.6),
        'lens': flat_material('lens', (0.05, 0.03, 0.01), rough=0.2, emit=(1.0, 0.45, 0.08), strength=1.8),
        'canvas': flat_material('canvas', (0.16, 0.13, 0.07), rough=0.9),
        'steel': flat_material('steel', (0.2, 0.21, 0.22), metal=0.85, rough=0.45),
        'glow_red': flat_material('glow_red', (0.5, 0.02, 0.01), emit=(1.0, 0.1, 0.03), strength=3.0),
        'eyes': flat_material('eyes', (0.6, 0.2, 0.02), emit=(1.0, 0.28, 0.02), strength=2.6),
    }


def body_chains(lean=False):
    if lean:
        # The latcher: starved and stretched, leaning into a leap, arms thrown up and out.
        spine = [((0, 0.03, 0.9), 0.12), ((0, -0.06, 1.14), 0.1), ((0, -0.2, 1.36), 0.15), ((0, -0.32, 1.47), 0.06)]
        head = [((0, -0.4, 1.56), 0.07), ((0, -0.44, 1.63), 0.105), ((0, -0.46, 1.59), 0.08)]
        chains = [spine, head]
        for s in (-1, 1):
            chains.append([((s * 0.1, 0.03, 0.9), 0.09), ((s * 0.15, -0.12, 0.55), 0.06), ((s * 0.16, 0.05, 0.12), 0.045),
                           ((s * 0.16, -0.12, 0.05), 0.045)])
            chains.append([((s * 0.17, -0.2, 1.38), 0.07), ((s * 0.36, -0.3, 1.62), 0.045), ((s * 0.42, -0.5, 1.95), 0.034),
                           ((s * 0.44, -0.58, 2.1), 0.03)])
        return chains
    spine = [((0, 0.0, 0.92), 0.15), ((0, -0.06, 1.16), 0.125), ((0, -0.15, 1.38), 0.19), ((0, -0.24, 1.5), 0.07)]
    head = [((0, -0.3, 1.6), 0.08), ((0, -0.33, 1.68), 0.125), ((0, -0.35, 1.63), 0.095)]
    chains = [spine, head]
    for s in (-1, 1):
        chains.append([((s * 0.1, 0, 0.92), 0.105), ((s * 0.15, -0.05, 0.52), 0.07), ((s * 0.16, 0.02, 0.1), 0.05),
                       ((s * 0.16, -0.15, 0.05), 0.05)])
        chains.append([((s * 0.19, -0.13, 1.4), 0.085), ((s * 0.34, -0.2, 1.14), 0.055), ((s * 0.33, -0.55, 1.08), 0.04),
                       ((s * 0.33, -0.66, 1.07), 0.045)])
    return chains


def bone_table(lean=False):
    if lean:
        bones = {'root': (None, None, None, 1.0),
                 'hips': ('root', (0, 0.03, 0.9), (0, -0.06, 1.14), 0.14),
                 'chest': ('hips', (0, -0.06, 1.14), (0, -0.32, 1.47), 0.17),
                 'head': ('chest', (0, -0.34, 1.5), (0, -0.46, 1.7), 0.12)}
        for s, side in ((-1, 'L'), (1, 'R')):
            bones['arm' + side] = ('chest', (s * 0.17, -0.2, 1.38), (s * 0.36, -0.3, 1.62), 0.075)
            bones['fore' + side] = ('arm' + side, (s * 0.36, -0.3, 1.62), (s * 0.44, -0.58, 2.1), 0.05)
            bones['thigh' + side] = ('hips', (s * 0.1, 0.03, 0.9), (s * 0.15, -0.12, 0.55), 0.09)
            bones['shin' + side] = ('thigh' + side, (s * 0.15, -0.12, 0.55), (s * 0.16, -0.12, 0.06), 0.065)
        return bones
    bones = {'root': (None, None, None, 1.0),
             'hips': ('root', (0, 0, 0.92), (0, -0.06, 1.16), 0.15),
             'chest': ('hips', (0, -0.06, 1.16), (0, -0.24, 1.5), 0.2),
             'head': ('chest', (0, -0.26, 1.54), (0, -0.35, 1.78), 0.13)}
    for s, side in ((-1, 'L'), (1, 'R')):
        bones['arm' + side] = ('chest', (s * 0.19, -0.13, 1.4), (s * 0.34, -0.2, 1.14), 0.085)
        bones['fore' + side] = ('arm' + side, (s * 0.34, -0.2, 1.14), (s * 0.33, -0.66, 1.07), 0.06)
        bones['thigh' + side] = ('hips', (s * 0.1, 0, 0.92), (s * 0.15, -0.05, 0.52), 0.1)
        bones['shin' + side] = ('thigh' + side, (s * 0.15, -0.05, 0.52), (s * 0.16, -0.1, 0.06), 0.07)
    return bones


def eyes_for(mats, at, spread=0.05, radius=0.021):
    return solid('eyes', merge(sphere_bm((-spread + at[0], at[1], at[2]), radius, (1, 0.7, 0.8), 1),
                               sphere_bm((spread + at[0], at[1], at[2]), radius, (1, 0.7, 0.8), 1)), mats['eyes'])


def build_armature(name, bones):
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
    return rig_obj


def export(name, rig_obj, objects):
    bpy.ops.object.select_all(action='DESELECT')
    for obj in objects:
        obj.parent = rig_obj
        modifier = obj.modifiers.new('armature', 'ARMATURE')
        modifier.object = rig_obj
    os.makedirs(OUT, exist_ok=True)
    path = os.path.join(OUT, name + '.glb')
    bpy.ops.export_scene.gltf(filepath=path, export_format='GLB', export_yup=True, export_apply=False,
                              export_skins=True, export_animations=False, export_all_vertex_colors=True,
                              export_active_vertex_color_when_no_material=False)
    print('EXPORTED', name, os.path.getsize(path), 'bytes')


def build_body(lean=False):
    chains = body_chains(lean)
    body = flesh('body', chains, voxel=0.024, triangles=2600, rough=0.005)
    return body


# ---- the concept sheet -------------------------------------------------------------------------------------

def render_sheet(body_proto, lean_proto, mats, gear_proto, lean_gear):
    """Every zombie type in a row, lit like the game's evening streets."""
    scene = bpy.context.scene
    try:
        scene.render.engine = 'BLENDER_EEVEE'
    except TypeError:
        scene.render.engine = 'BLENDER_WORKBENCH'
    scene.render.resolution_x = 2200
    scene.render.resolution_y = 700
    world = bpy.data.worlds.new('dusk')
    world.use_nodes = True
    world.node_tree.nodes['Background'].inputs['Color'].default_value = (0.07, 0.065, 0.06, 1)
    world.node_tree.nodes['Background'].inputs['Strength'].default_value = 0.8
    scene.world = world

    lineup = [
        ('WALKER · hoodie', 'hoodie', ['hood'], False),
        ('WALKER · tee', 'tee', [], False),
        ('WALKER · hi-vis', 'hivis', [], False),
        ('WALKER · burnt', 'burnt', [], False),
        ('THROWER', 'hivis', ['mask', 'lenses', 'bag'], False),
        ('ARMOURED', 'tee', ['helmet', 'visor', 'pauldL', 'pauldR', 'plate', 'strap'], False),
        ('LATCHER', None, [], True),
    ]
    made = []
    for original in [body_proto, lean_proto] + [g[0] for g in gear_proto.values()] + [g[0] for g in lean_gear.values()]:
        original.hide_render = True
        original.hide_viewport = True
    for i, (label, palette, pieces, lean) in enumerate(lineup):
        x = (i - (len(lineup) - 1) / 2) * 1.05
        proto = lean_proto if lean else body_proto
        copy = proto.copy()
        copy.data = proto.data.copy()
        copy.location = (x, 0, 0)
        turn = (-0.35, 0.0, 0.3, -0.2, 0.35, -0.1, 0.25)[i]
        copy.rotation_euler = (0, 0, turn)
        bpy.context.collection.objects.link(copy)
        copy.hide_render = False
        copy.hide_viewport = False
        layer = 'Col' if lean else None
        if lean:
            copy.data.materials.clear()
            copy.data.materials.append(skin_material('Col'))
        else:
            copy.data.materials.clear()
            name = 'sheet_' + palette
            paint_layer(copy, name, lambda p, n, pal=palette: clothes_colour(pal, p))
            copy.data.materials.append(skin_material(name))
        made.append(copy)
        for piece in pieces:
            src = (lean_gear if lean else gear_proto)[piece][0]
            g = src.copy()
            g.data = src.data.copy()
            g.location = (x, 0, 0)
            g.rotation_euler = (0, 0, turn)
            bpy.context.collection.objects.link(g)
            g.hide_render = False
            g.hide_viewport = False
            made.append(g)
        eyes = eyes_for(mats, (0, -0.435, 1.705) if not lean else (0, -0.53, 1.635), 0.05 if not lean else 0.045)
        eyes.location = (x, 0, 0)
        eyes.rotation_euler = (0, 0, turn)
        made.append(eyes)
    # Floor, key light from the upper left, a cold rim light and an ember fill.
    bm = box_bm((0, 0, -0.01), (12, 4, 0.02))
    floor = solid('floor', bm, flat_material('floor', (0.05, 0.048, 0.045), rough=0.95))
    for name, loc, energy, colour, kind in (('key', (-3, -4, 4.5), 420, (1, 0.85, 0.7), 'AREA'),
                                            ('rim', (3, 3, 3.5), 350, (0.55, 0.7, 1.0), 'AREA'),
                                            ('ember', (0, -3, 0.4), 60, (1.0, 0.45, 0.15), 'AREA')):
        light = bpy.data.objects.new(name, bpy.data.lights.new(name, kind))
        light.data.energy = energy
        light.data.color = colour
        light.data.size = 3
        light.location = loc
        light.rotation_euler = (Vector((0, 0, 1)) - Vector(loc)).to_track_quat('-Z', 'Y').to_euler()
        light.rotation_euler = (Vector((0, 0, 1)) - Vector(loc)).to_track_quat('-Z', 'Y').to_euler()
        bpy.context.collection.objects.link(light)
    camera = bpy.data.objects.new('camera', bpy.data.cameras.new('camera'))
    camera.data.lens = 40
    camera.location = (0, -11.8, 1.2)
    camera.rotation_euler = (math.radians(88), 0, 0)
    bpy.context.collection.objects.link(camera)
    scene.camera = camera
    scene.render.filepath = os.path.join(HERE, '..', 'preview', 'zombies.png')
    bpy.ops.render.render(write_still=True)
    # tidy
    for original in [body_proto, lean_proto] + [g[0] for g in gear_proto.values()] + [g[0] for g in lean_gear.values()]:
        original.hide_render = False
        original.hide_viewport = False
    for obj in made + [floor]:
        bpy.data.objects.remove(obj, do_unlink=True)
    for obj in list(bpy.data.objects):
        if obj.type == 'LIGHT' or obj.type == 'CAMERA':
            bpy.data.objects.remove(obj, do_unlink=True)


def main():
    reset()
    mats = make_mats()
    body = build_body(False)
    lean = build_body(True)
    gear_objs = gear(mats)
    lean_gear = {}
    for s, side in ((-1, 'L'), (1, 'R')):
        claws = merge(*[cyl_bm((s * 0.44 + dx, -0.6, 2.15), 0.008, 0.08, 'Z', 4, 0.1) for dx in (-0.03, 0, 0.03)])
        lean_gear['claws' + side] = (solid('claws' + side, claws, mats['steel']), 'fore' + side)
    rag = merge(box_bm((0, 0.0, 0.93), (0.3, 0.16, 0.09)), box_bm((-0.1, -0.02, 0.86), (0.08, 0.05, 0.13)),
                box_bm((0.1, 0.0, 0.85), (0.08, 0.05, 0.15)))
    lean_gear['rag'] = (solid('rag', rag, flat_material('rag', (0.07, 0.05, 0.035), rough=0.95)), 'hips')

    # Colour sets: the four palettes on the body; the latcher is scorched red-brown with raw patches.
    for i, name in enumerate(PALETTES):
        paint_layer(body, 'Col' if i == 0 else 'Col%d' % i, lambda p, n, pal=name: clothes_colour(pal, p))

    def raw(p, n):
        k = 1.0 + noise.noise(p * 9.0) * 0.45
        c = (0.33, 0.1, 0.06) if noise.noise(p * 5.0 + Vector((2, 2, 2))) > -0.1 else (0.12, 0.05, 0.035)
        if noise.noise(p * 7.0 + Vector((8, 1, 1))) > 0.42:
            c = (0.5, 0.025, 0.01)
        if p.z < 0.9 and p.z > 0.82 and abs(noise.noise(p * 12.0)) > 0.2:
            c = (0.07, 0.05, 0.035)
        return face_mark(p, True) or tuple(x * k for x in c)
    paint_layer(lean, 'Col', raw)

    # Concept sheet first (copies only), then the rigged exports.
    # The sheet paints its own layers on copies, so it never changes the bodies.
    render_sheet(body, lean, mats, gear_objs, lean_gear)

    # The latcher copies were only for the sheet; keep them out of the zombie file.
    for obj in [lean] + [o for o, _ in lean_gear.values()]:
        bpy.data.objects.remove(obj, do_unlink=True)

    # ---- zombie.glb
    bones = bone_table(False)
    weigh(body, bones)
    body.data.materials.clear()
    body.data.materials.append(skin_material('Col'))
    for poly in body.data.polygons:
        poly.use_smooth = True
    eyes = eyes_for(mats, (0, -0.435, 1.705), 0.05)
    weigh(eyes, bones, only='head')
    parts = [body, eyes]
    for key, (obj, bone) in gear_objs.items():
        weigh(obj, bones, only=bone)
        parts.append(obj)
    rig_obj = build_armature('zombie', bones)
    export('zombie', rig_obj, parts)

    # ---- latcher.glb
    reset()
    mats = make_mats()
    lean = build_body(True)
    paint_layer(lean, 'Col', raw)
    lean.data.materials.append(skin_material('Col'))
    for poly in lean.data.polygons:
        poly.use_smooth = True
    claw_objs = []
    for s, side in ((-1, 'L'), (1, 'R')):
        claws = merge(*[cyl_bm((s * 0.44 + dx, -0.6, 2.15), 0.008, 0.08, 'Z', 4, 0.1) for dx in (-0.03, 0, 0.03)])
        claw_objs.append((solid('claws' + side, claws, mats['steel']), 'fore' + side))
    rag = merge(box_bm((0, 0.0, 0.93), (0.3, 0.16, 0.09)), box_bm((-0.1, -0.02, 0.86), (0.08, 0.05, 0.13)),
                box_bm((0.1, 0.0, 0.85), (0.08, 0.05, 0.15)))
    rag_obj = solid('rag', rag, flat_material('rag', (0.07, 0.05, 0.035), rough=0.95))
    eyes = eyes_for(mats, (0, -0.53, 1.635), 0.045, 0.022)
    bones = bone_table(True)
    weigh(lean, bones)
    weigh(eyes, bones, only='head')
    for obj, bone in claw_objs:
        weigh(obj, bones, only=bone)
    weigh(rag_obj, bones, only='hips')
    rig_obj = build_armature('latcher', bones)
    export('latcher', rig_obj, [lean, eyes, rag_obj] + [o for o, _ in claw_objs])

    folder = os.path.abspath(OUT)
    for name in ('zombie', 'latcher'):
        with open(os.path.join(folder, name + '.glb'), 'rb') as source:
            data = base64.b64encode(source.read()).decode('ascii')
        with open(os.path.join(folder, name + '.js'), 'w') as target:
            target.write("// Made by tools/blender/zombies.py from %s.glb.\nexport default '%s';\n" % (name, data))


main()
