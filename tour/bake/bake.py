"""Bakes one flat's light. Run: blender -b --factory-startup --python bake/bake.py -- <shell.glb> <job.json> <out> [--res N] [--samples N]

Writes into <out>: shell.glb (with a second UV set), lightmap-<condition>.f32 (linear RGB rows, top first),
env-<condition>-<room>.hdr and sky-<condition>.hdr.

Job coordinates are the viewer's (y up); Blender is z up: (x, y, z) -> (x, -z, y).
"""
import argparse
import json
import math
import os
import sys
import time

import bmesh
import bpy
import numpy as np
from mathutils import Vector


def to_blender(v):
    return Vector((v[0], -v[2], v[1]))


def load_shell(path):
    bpy.ops.wm.read_factory_settings(use_empty=True)
    scene = bpy.context.scene
    scene.render.engine = 'CYCLES'
    scene.cycles.device = 'CPU'
    scene.cycles.max_bounces = 12
    scene.cycles.diffuse_bounces = 8
    scene.view_settings.view_transform = 'Raw'
    bpy.ops.import_scene.gltf(filepath=path)
    parts = [o for o in scene.objects if o.type == 'MESH']
    bpy.ops.object.select_all(action='DESELECT')
    for o in parts:
        o.select_set(True)
    bpy.context.view_layer.objects.active = parts[0]
    bpy.ops.object.parent_clear(type='CLEAR_KEEP_TRANSFORM')
    bpy.ops.object.join()
    shell = bpy.context.view_layer.objects.active
    bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)
    for o in list(scene.objects):
        if o != shell:
            bpy.data.objects.remove(o)
    shell.name = 'shell'
    return shell


def enlarge_narrow_islands(mesh, width=0.25, most=2):
    """
    Gives strips narrower than `width` metres (skirting, casings, door reveals) up to `most` times the texels,
    so a strip a few centimetres wide is still several texels across and its light stays smooth.
    """
    bm = bmesh.new()
    bm.from_mesh(mesh)
    layer = bm.loops.layers.uv['Lightmap']
    bm.faces.ensure_lookup_table()
    root = list(range(len(bm.faces)))

    def find(i):
        while root[i] != i:
            root[i] = root[root[i]]
            i = root[i]
        return i

    def uv_at(face, vert):
        return next(l[layer].uv for l in face.loops if l.vert == vert)

    for edge in bm.edges:
        faces = edge.link_faces
        if len(faces) == 2 and all((uv_at(faces[0], v) - uv_at(faces[1], v)).length < 1e-6 for v in edge.verts):
            root[find(faces[0].index)] = find(faces[1].index)
    islands = {}
    for face in bm.faces:
        islands.setdefault(find(face.index), []).append(face)
    for faces in islands.values():
        area = sum(f.calc_area() for f in faces)
        longest = max(e.calc_length() for f in faces for e in f.edges)
        factor = min(most, max(1, width / max(area / longest, 1e-6)))
        if factor == 1:
            continue
        loops = [l for f in faces for l in f.loops]
        centre = sum((l[layer].uv for l in loops), Vector((0, 0))) / len(loops)
        for l in loops:
            l[layer].uv = centre + (l[layer].uv - centre) * factor
    bm.to_mesh(mesh)
    bm.free()


def unwrap(shell, res):
    """Adds the lightmap UV set: every face once, no overlaps, gaps wide enough for filtering."""
    shell.data.uv_layers.new(name='Lightmap')
    uv = shell.data.uv_layers['Lightmap']
    shell.data.uv_layers.active = uv
    bpy.ops.object.mode_set(mode='EDIT')
    bpy.ops.mesh.select_all(action='SELECT')
    bpy.ops.uv.select_all(action='SELECT')
    bpy.ops.uv.smart_project(angle_limit=math.radians(60), island_margin=0, area_weight=0, correct_aspect=True)
    bpy.ops.uv.average_islands_scale()
    bpy.ops.object.mode_set(mode='OBJECT')
    enlarge_narrow_islands(shell.data)
    uv = shell.data.uv_layers['Lightmap']
    # The outside of the building is only glimpsed past a window frame: give it a tenth of the detail.
    for polygon in shell.data.polygons:
        if shell.data.materials[polygon.material_index].name.startswith('wall:exterior|'):
            for loop in polygon.loop_indices:
                uv.data[loop].uv *= 0.1
    bpy.ops.object.mode_set(mode='EDIT')
    bpy.ops.uv.select_all(action='SELECT')
    bpy.ops.uv.pack_islands(margin_method='FRACTION', margin=3 / res, rotate=True, shape_method='CONCAVE')
    bpy.ops.object.mode_set(mode='OBJECT')


def setup_lights(scene, job):
    world = bpy.data.worlds.new('sky')
    scene.world = world
    world.use_nodes = True
    nodes, links = world.node_tree.nodes, world.node_tree.links
    image = nodes.new('ShaderNodeTexEnvironment')
    mapping = nodes.new('ShaderNodeMapping')
    coords = nodes.new('ShaderNodeTexCoord')
    links.new(coords.outputs['Generated'], mapping.inputs['Vector'])
    links.new(mapping.outputs['Vector'], image.inputs['Vector'])
    tint = nodes.new('ShaderNodeVectorMath')
    tint.operation = 'MULTIPLY'
    links.new(image.outputs['Color'], tint.inputs[0])
    links.new(tint.outputs['Vector'], nodes['Background'].inputs['Color'])
    lamps = []
    world.cycles.sampling_method = 'MANUAL'
    world.cycles.sample_map_resolution = 2048

    sun = bpy.data.objects.new('sun', bpy.data.lights.new('sun', 'SUN'))
    sun.data.angle = math.radians(0.53)
    scene.collection.objects.link(sun)

    for p in job['portals']:
        light = bpy.data.lights.new(p['id'], 'AREA')
        light.shape = 'RECTANGLE'
        light.size, light.size_y = p['width'], p['height']
        light.cycles.is_portal = True
        o = bpy.data.objects.new(p['id'], light)
        normal = to_blender(p['normal'])
        o.location = to_blender(p['centre']) - normal * (p['inset'] + 0.01)
        o.rotation_euler = normal.to_track_quat('-Z', 'Y').to_euler()
        scene.collection.objects.link(o)
    for p in job['lamps']:
        light = bpy.data.lights.new('lamp', 'AREA')
        light.shape, light.size = 'DISK', 2 * p['radius']
        light.energy, light.color = p['watts'], p['linear']
        o = bpy.data.objects.new('lamp:' + p['room'], light)
        o.location = to_blender(p['position'])
        scene.collection.objects.link(o)
        lamps.append(o)
    return {'world': world, 'lamps': lamps, 'tint': tint, 'image': image, 'mapping': mapping, 'sun': sun}


def set_light(lights, condition, skies, sky=True, sun=True):
    """Ceiling lamps belong with the sky: both are baked whole, while the sun is baked as bounce only."""
    for lamp in lights['lamps']:
        lamp.hide_render = not sky
    lights['tint'].inputs[1].default_value = condition['skyTint']
    image = bpy.data.images.load(os.path.abspath(skies[condition['id']]), check_existing=True)
    lights['image'].image = image
    lights['mapping'].inputs['Rotation'].default_value[2] = math.radians(condition['skyTurn'])
    background = lights['world'].node_tree.nodes['Background']
    background.inputs['Strength'].default_value = condition['skyStrength'] if sky else 0
    data = condition['sun']
    lights['sun'].hide_render = not (sun and data)
    if data:
        # A Blender sun of strength S and a three.js directional light of intensity S give the same irradiance.
        lights['sun'].data.energy = data['intensity']
        lights['sun'].data.color = data['linear']
        lights['sun'].rotation_euler = to_blender(data['direction']).to_track_quat('Z', 'Y').to_euler()


def pixels(image):
    values = np.empty(len(image.pixels), np.float32)
    image.pixels.foreach_get(values)
    return values.reshape(image.size[1], image.size[0], -1)[:, :, :3]


def bake(shell, res, samples, passes):
    """Diffuse light arriving at each texel, divided by pi and without the surface's own colour."""
    scene = bpy.context.scene
    target = bpy.data.images.new('bake', res, res, float_buffer=True, alpha=False)
    target.colorspace_settings.name = 'Non-Color'
    added = []
    for material in shell.data.materials:
        node = material.node_tree.nodes.new('ShaderNodeTexImage')
        node.image = target
        material.node_tree.nodes.active = node
        added.append((material, node))
    scene.cycles.samples = samples
    scene.render.bake.margin = 8
    scene.render.bake.margin_type = 'EXTEND'
    bpy.ops.object.select_all(action='DESELECT')
    shell.select_set(True)
    bpy.context.view_layer.objects.active = shell
    bpy.ops.object.bake(type='DIFFUSE', pass_filter=passes, margin=8, use_clear=True)
    values = pixels(target).copy()
    for material, node in added:
        material.node_tree.nodes.remove(node)
    bpy.data.images.remove(target)
    return values


def camera(scene):
    if not scene.camera:
        data = bpy.data.cameras.new('probe')
        data.type = 'PANO'
        data.panorama_type = 'EQUIRECTANGULAR'
        scene.camera = bpy.data.objects.new('probe', data)
        # Look along +x, which three.js expects at the centre of an equirectangular image.
        scene.camera.rotation_euler = (math.pi / 2, 0, -math.pi / 2)
        scene.collection.objects.link(scene.camera)
    return scene.camera


def render(scene, path, width, height, samples, fmt='HDR'):
    scene.render.resolution_x, scene.render.resolution_y = width, height
    scene.render.resolution_percentage = 100
    scene.render.image_settings.file_format = fmt
    scene.render.filepath = os.path.abspath(path)
    scene.cycles.samples = samples
    bpy.ops.render.render(write_still=True)


def surface_normals(shell, res):
    """Which way each texel's surface faces, from -1 to 1; zero where there is no surface."""
    scene = bpy.context.scene
    target = bpy.data.images.new('normals', res, res, float_buffer=True, alpha=False)
    target.colorspace_settings.name = 'Non-Color'
    added = []
    for material in shell.data.materials:
        node = material.node_tree.nodes.new('ShaderNodeTexImage')
        node.image = target
        material.node_tree.nodes.active = node
        added.append((material, node))
    bpy.ops.object.select_all(action='DESELECT')
    shell.select_set(True)
    bpy.context.view_layer.objects.active = shell
    scene.cycles.samples = 1
    bpy.ops.object.bake(type='NORMAL', normal_space='OBJECT', margin=8, use_clear=True)
    values = pixels(target).copy()
    for material, node in added:
        material.node_tree.nodes.remove(node)
    bpy.data.images.remove(target)
    return np.where(values.any(2, keepdims=True), values * 2 - 1, 0)


def write_exr(values, path):
    res = values.shape[0]
    source = bpy.data.images.new('exr', res, res, float_buffer=True, alpha=False)
    source.colorspace_settings.name = 'Non-Color'
    source.pixels.foreach_set(np.dstack([values, np.ones((res, res), np.float32)]).astype(np.float32).ravel())
    source.update()
    source.filepath_raw = path
    source.file_format = 'OPEN_EXR'
    source.save()
    bpy.data.images.remove(source)


def denoise(values, normals, work):
    """
    Runs the compositor's denoiser over a lightmap; size and orientation stay the same. It is told which way
    each texel faces and that every surface is plain, so it cannot mistake noise for a pattern on the wall.
    """
    scene = bpy.context.scene
    res = values.shape[0]
    plain = np.repeat(normals.any(2, keepdims=True), 3, axis=2).astype(np.float32)
    read = {}
    tree = bpy.data.node_groups.new('denoise', 'CompositorNodeTree')
    tree.interface.new_socket(name='Image', in_out='OUTPUT', socket_type='NodeSocketColor')
    clean = tree.nodes.new('CompositorNodeDenoise')
    for socket, layer in (('Image', values), ('Albedo', plain), ('Normal', normals)):
        path = os.path.join(work, socket.lower() + '.exr')
        write_exr(layer, path)
        read[socket] = tree.nodes.new('CompositorNodeImage')
        read[socket].image = bpy.data.images.load(path, check_existing=False)
        read[socket].image.colorspace_settings.name = 'Non-Color'
        tree.links.new(read[socket].outputs[0], clean.inputs[socket])
    out = tree.nodes.new('NodeGroupOutput')
    tree.links.new(clean.outputs[0], out.inputs[0])
    camera(scene)
    scene.compositing_node_group = tree
    path = os.path.join(work, 'clean.exr')
    render(scene, path, res, res, 1, 'OPEN_EXR')
    scene.compositing_node_group = None
    result = bpy.data.images.load(path, check_existing=False)
    result.colorspace_settings.name = 'Non-Color'
    cleaned = pixels(result).copy()
    for image in [node.image for node in read.values()] + [result]:
        bpy.data.images.remove(image)
    bpy.data.node_groups.remove(tree)
    return np.maximum(cleaned, 0)


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('shell')
    parser.add_argument('job')
    parser.add_argument('out')
    parser.add_argument('--res', type=int, default=2048)
    parser.add_argument('--samples', type=int, default=128)
    parser.add_argument('--draft', action='store_true', help='reuse the last sky pictures and take coarse panoramas')
    args = parser.parse_args(sys.argv[sys.argv.index('--') + 1:])
    os.makedirs(args.out, exist_ok=True)
    with open(args.job) as f:
        job = json.load(f)
    started = time.time()

    def log(text):
        print(f'[{time.time() - started:6.0f}s] {text}', flush=True)

    shell = load_shell(args.shell)
    scene = bpy.context.scene
    unwrap(shell, args.res)
    log(f'unwrapped {len(shell.data.polygons)} faces')
    bpy.ops.export_scene.gltf(
        filepath=os.path.abspath(os.path.join(args.out, 'shell.glb')), export_format='GLB', use_selection=False,
        export_texcoords=True, export_normals=True, export_yup=True, export_animations=False)
    lights = setup_lights(scene, job)
    normals = surface_normals(shell, args.res)

    for condition in job['conditions']:
        name = condition['id']
        set_light(lights, condition, job['skies'], sky=True, sun=False)
        light = bake(shell, args.res, args.samples, {'DIRECT', 'INDIRECT'})
        log(f'{name}: sky')
        if condition['sun']:
            set_light(lights, condition, job['skies'], sky=False, sun=True)
            light = light + bake(shell, args.res, args.samples, {'INDIRECT'})
            log(f'{name}: sun bounce')
        np.flipud(denoise(light, normals, args.out)).astype('<f4').tofile(os.path.join(args.out, f'lightmap-{name}.f32'))
        log(f'{name}: denoised')

        set_light(lights, condition, job['skies'])
        scene.cycles.use_denoising = True
        probe = camera(scene)
        for p in job['probes']:
            probe.location = to_blender(p['position'])
            render(scene, os.path.join(args.out, f"env-{name}-{p['room']}.hdr"), 512, 256, 24 if args.draft else 192)
        scene.cycles.use_denoising = False
        shell.hide_render = True
        for lamp in lights['lamps']:
            lamp.hide_render = True
        scene.render.filter_size = 0.6
        view = os.path.join(args.out, f'sky-{name}.hdr')
        if not (args.draft and os.path.exists(view)):
            render(scene, view, 6144, 3072, 8)
        scene.render.filter_size = 1.5
        shell.hide_render = False
        log(f'{name}: panoramas')


if __name__ == '__main__':
    main()
