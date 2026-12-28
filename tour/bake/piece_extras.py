"""Normalises each piece, bakes its contact shadow and renders its thumbnail. Run:
blender -b --python-exit-code 1 --factory-startup --python bake/piece_extras.py -- <pieces.json> <cache dir> <out dir> [id ...]

Reads <cache>/made/<id>.glb for pieces made by script and <cache>/models/<asset>/<asset>_1k.gltf for downloaded ones.
Writes to <out>: <id>.glb (metres, front +z, origin at the centre of the base; wall pieces: centre of the back),
<id>-shadow.png for floor pieces (black, alpha = 1 - AO, reaching SHADOW_MARGIN past the footprint; image right is +x,
image top is the back, -z) and <id>.png, a 320 x 240 thumbnail. sizes.json gives every piece's measured w, d, h.
"""
import json
import math
import os
import sys

import bpy
import numpy as np
from mathutils import Matrix, Vector

ARGS = sys.argv[sys.argv.index('--') + 1:]
CATALOG, CACHE, OUT = ARGS[:3]
ONLY = ARGS[3:]
SHADOW_MARGIN = 0.3
SHADOW_PX = 512
BACKDROP = (0.86, 0.85, 0.83)


def load(piece):
    bpy.ops.wm.read_factory_settings(use_empty=True)
    if piece['asset']:
        path = f"{CACHE}/models/{piece['asset']}/{piece['asset']}_1k.gltf"
    else:
        path = f"{CACHE}/made/{piece['id']}.glb"
    bpy.ops.import_scene.gltf(filepath=os.path.abspath(path))
    roots = [o for o in bpy.context.scene.objects if o.parent is None]
    meshes = [o for o in bpy.context.scene.objects if o.type == 'MESH']
    return roots, meshes


def bounds(meshes):
    bpy.context.view_layer.update()
    co = np.concatenate([np.array([o.matrix_world @ v.co for v in o.data.vertices]) for o in meshes])
    return co.min(0), co.max(0)


def normalise(piece, roots, meshes):
    """Turns the piece to face the viewer's +z (Blender -y) and moves its anchor to the origin."""
    turn = Matrix.Rotation(math.radians(piece['frontYaw']), 4, 'Z')
    for o in roots:
        o.matrix_world = turn @ o.matrix_world
    low, high = bounds(meshes)
    middle = (low + high) / 2
    # Blender +y is the viewer's -z, the back
    anchor = (middle[0], high[1], middle[2]) if piece['mount'] == 'wall' else (middle[0], middle[1], low[2])
    for o in roots:
        o.matrix_world = Matrix.Translation(-Vector(anchor)) @ o.matrix_world
    low, high = bounds(meshes)
    return {'w': round(float(high[0] - low[0]), 4), 'd': round(float(high[1] - low[1]), 4), 'h': round(float(high[2] - low[2]), 4)}, low, high


def cycles(samples):
    scene = bpy.context.scene
    scene.render.engine = 'CYCLES'
    scene.cycles.device = 'CPU'
    scene.cycles.samples = samples
    return scene


def contact_shadow(piece, low, high):
    scene = cycles(64)
    scene.world = scene.world or bpy.data.worlds.new('world')
    scene.world.light_settings.distance = 0.35
    w, d = high[0] - low[0] + 2 * SHADOW_MARGIN, high[1] - low[1] + 2 * SHADOW_MARGIN
    bpy.ops.mesh.primitive_plane_add(size=1, location=((low[0] + high[0]) / 2, (low[1] + high[1]) / 2, 0.0005))
    plane = bpy.context.object
    plane.scale = (w, d, 1)
    bpy.ops.object.transform_apply(scale=True)
    material = bpy.data.materials.new('ground')
    material.use_nodes = True
    plane.data.materials.append(material)
    px = SHADOW_PX if w >= d else max(64, round(SHADOW_PX * w / d))
    py = SHADOW_PX if d >= w else max(64, round(SHADOW_PX * d / w))
    target = bpy.data.images.new('shadow', px, py, float_buffer=True)
    node = material.node_tree.nodes.new('ShaderNodeTexImage')
    node.image = target
    material.node_tree.nodes.active = node
    bpy.ops.object.select_all(action='DESELECT')
    plane.select_set(True)
    bpy.context.view_layer.objects.active = plane
    bpy.ops.object.bake(type='AO', margin=0)
    ao = np.empty(px * py * 4, np.float32)
    target.pixels.foreach_get(ao)
    ao = ao.reshape(py, px, 4)[:, :, 0]
    # Fade to nothing at the edge, so the shadow never shows a border
    yy, xx = np.mgrid[0:py, 0:px]
    edge = np.minimum.reduce([xx, px - 1 - xx, yy, py - 1 - yy]) / (0.08 * min(px, py))
    alpha = np.clip(1 - ao, 0, 1) * np.clip(edge, 0, 1)
    out = bpy.data.images.new('shadow-out', px, py, alpha=True)
    out.pixels.foreach_set(np.dstack([np.zeros((py, px, 3)), alpha]).astype(np.float32).ravel())
    out.filepath_raw = os.path.abspath(f"{OUT}/{piece['id']}-shadow.png")
    out.file_format = 'PNG'
    out.save()
    bpy.data.objects.remove(plane)


def thumbnail(piece, low, high):
    scene = cycles(48)
    scene.cycles.use_denoising = True
    scene.render.resolution_x, scene.render.resolution_y = 320, 240
    scene.render.film_transparent = False
    scene.view_settings.view_transform = 'AgX'
    world = scene.world or bpy.data.worlds.new('world')
    scene.world = world
    world.use_nodes = True
    world.node_tree.nodes['Background'].inputs['Color'].default_value = (*BACKDROP, 1)
    world.node_tree.nodes['Background'].inputs['Strength'].default_value = 0.9
    floor = piece['mount'] != 'wall'
    if floor:
        bpy.ops.mesh.primitive_plane_add(size=40)
        ground = bpy.context.object
        m = bpy.data.materials.new('backdrop')
        m.use_nodes = True
        m.node_tree.nodes['Principled BSDF'].inputs['Base Color'].default_value = (*BACKDROP, 1)
        ground.data.materials.append(m)
    light = bpy.data.lights.new('key', 'AREA')
    light.size, light.energy = 3, 400
    key = bpy.data.objects.new('key', light)
    key.location = (-2.5, -3, 4)
    key.rotation_euler = (math.radians(50), 0, math.radians(-40))
    scene.collection.objects.link(key)
    centre = Vector(((low[0] + high[0]) / 2, (low[1] + high[1]) / 2, (low[2] + high[2]) / 2))
    radius = max((Vector(high) - Vector(low)).length / 2, 0.2)
    camera = bpy.data.objects.new('camera', bpy.data.cameras.new('camera'))
    camera.data.lens = 50
    scene.collection.objects.link(camera)
    scene.camera = camera
    # Front three-quarter view, from a little above; rugs from higher up, art straight on
    pitch = 0.0 if piece['mount'] == 'wall' else 1.0 if piece['mount'] == 'rug' else 0.32
    yaw = 0.0 if piece['mount'] == 'wall' else 0.55
    direction = Vector((math.sin(yaw) * math.cos(pitch), -math.cos(yaw) * math.cos(pitch), math.sin(pitch)))
    # Far enough that the bounding sphere fits the 50 mm lens's 30 degree vertical view
    camera.location = centre + direction * radius * 3.9
    camera.rotation_euler = (-direction).to_track_quat('-Z', 'Y').to_euler()
    scene.render.filepath = os.path.abspath(f"{OUT}/{piece['id']}.png")
    bpy.ops.render.render(write_still=True)


os.makedirs(OUT, exist_ok=True)
with open(CATALOG) as f:
    pieces = [p for p in json.load(f) if not ONLY or p['id'] in ONLY]
sizes_path = os.path.join(OUT, 'sizes.json')
sizes = json.load(open(sizes_path)) if os.path.exists(sizes_path) else {}
for piece in pieces:
    roots, meshes = load(piece)
    size, low, high = normalise(piece, roots, meshes)
    sizes[piece['id']] = size
    bpy.ops.object.select_all(action='SELECT')
    bpy.ops.export_scene.gltf(filepath=os.path.abspath(f"{OUT}/{piece['id']}.glb"), export_format='GLB', export_yup=True,
                              export_animations=False, use_selection=True, export_image_format='WEBP')
    if piece['mount'] == 'floor':
        contact_shadow(piece, low, high)
    thumbnail(piece, low, high)
    print('DONE', piece['id'], size, flush=True)
with open(sizes_path, 'w') as f:
    json.dump(sizes, f, indent=1)
