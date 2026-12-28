"""Run: blender -b --python-exit-code 1 --factory-startup --python bake/test_bake.py (after tools/export-shell.ts)."""
import json
import os
import sys
import tempfile

import bpy
import numpy as np

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import bake as b  # noqa: E402

RES, SAMPLES = 256, 16
shell = b.load_shell('.cache/demo/shell-src.glb')
with open('.cache/demo/job.json') as f:
    job = json.load(f)
scene = bpy.context.scene
b.unwrap(shell, 2048)
failures = []


def check(name, ok, detail=''):
    print(('PASS ' if ok else 'FAIL ') + name, detail, flush=True)
    if not ok:
        failures.append(name)


mesh = shell.data
uv = np.empty(len(mesh.loops) * 2, np.float32)
mesh.uv_layers['Lightmap'].data.foreach_get('uv', uv)
uv = uv.reshape(-1, 2)
check('uv inside the image', uv.min() >= 0 and uv.max() <= 1, f'{uv.min():.4f}..{uv.max():.4f}')

# Count coverage on a fine grid by sampling each triangle's inside: a texel claimed by two islands is an overlap.
mesh.calc_loop_triangles()
size = 2048
owner = np.full((size, size), -1, np.int64)
clashes = area = 0
for t in mesh.loop_triangles:
    p = uv[list(t.loops)] * size
    e0, e1 = p[1] - p[0], p[2] - p[0]
    twice = e0[0] * e1[1] - e0[1] * e1[0]
    area += abs(twice) / 2
    if abs(twice) < 1e-9:
        continue
    x0, y0 = np.floor(p.min(0)).astype(int)
    x1, y1 = np.ceil(p.max(0)).astype(int)
    xs, ys = np.meshgrid(np.arange(x0, min(x1 + 1, size)), np.arange(y0, min(y1 + 1, size)))
    d = np.stack([xs + 0.5 - p[0][0], ys + 0.5 - p[0][1]])
    s = (d[0] * e1[1] - d[1] * e1[0]) / twice
    r = (e0[0] * d[1] - e0[1] * d[0]) / twice
    inside = (s > 0.001) & (r > 0.001) & (s + r < 0.999)
    yy, xx = ys[inside], xs[inside]
    clashes += int((owner[yy, xx] >= 0).sum())
    owner[yy, xx] = t.index
check('no overlapping faces', clashes == 0, f'{clashes} texels')
density = {}
names = [m.name for m in mesh.materials]
for t in mesh.loop_triangles:
    kind = names[t.material_index].split(':')[0]
    p = uv[list(t.loops)]
    e0, e1 = p[1] - p[0], p[2] - p[0]
    world, flat = density.setdefault(kind, [0.0, 0.0]), abs(e0[0] * e1[1] - e0[1] * e1[0]) / 2
    world[0] += t.area
    world[1] += flat
ratio = (density['trim'][1] / density['trim'][0]) / (density['wall'][1] / density['wall'][0])
check('narrow trim gets more light texels per area than walls', ratio > 2, f'{ratio:.2f}x')
check('atlas is well used', area / size**2 > 0.45, f'{area / size**2:.2f}')


def texels(part, test=lambda c: True):
    """Image positions of a part's triangle centres that pass a test on world position (viewer axes)."""
    found = []
    names = [m.name for m in mesh.materials]
    for t in mesh.loop_triangles:
        if not names[t.material_index].startswith(part + '|'):
            continue
        corners = [mesh.vertices[v].co for v in t.vertices]
        for i in range(400):
            r1, r2 = (i * 0.754877) % 1, (i * 0.569840) % 1
            if r1 + r2 > 1:
                r1, r2 = 1 - r1, 1 - r2
            w = (1 - r1 - r2, r1, r2)
            c = sum((k * v for k, v in zip(w, corners)), corners[0] * 0)
            if test((c.x, c.z, -c.y)):
                found.append(sum(k * uv[l] for k, l in zip(w, t.loops)))
    return (np.array(found) * RES).astype(int).clip(0, RES - 1)


def sample(image, where):
    return image[where[:, 1], where[:, 0]].mean(1)


lights = b.setup_lights(scene, job)
normals = b.surface_normals(shell, RES)
floor_normal = normals[tuple(texels('floor:living').T[::-1])].mean(0)
check('floors are known to face up', floor_normal[2] > 0.95, f'{floor_normal.round(2)}')
day = job['conditions'][0]
b.set_light(lights, day, job['skies'], sky=True, sun=False)
lamplit = sample(b.bake(shell, RES, SAMPLES, {'DIRECT', 'INDIRECT'}), texels('floor:hall')).mean()
for lamp in lights['lamps']:
    lamp.hide_render = True
sky = b.bake(shell, RES, SAMPLES, {'DIRECT', 'INDIRECT'})
near = sample(sky, texels('floor:living', lambda p: 1.5 < p[0] < 3.7 and 0.4 < p[2] < 1.2)).mean()
hall = sample(sky, texels('floor:hall')).mean()
check('light falls off away from the windows', near > 2 * hall > 0, f'{near:.3f} vs {hall:.3f}')
check('the ceiling lamp lights the hall', lamplit > 1.25 * hall, f'{lamplit:.3f} vs {hall:.3f}')

b.set_light(lights, day, job['skies'], sky=False, sun=True)
floor = texels('floor:living')
bounce = sample(b.bake(shell, RES, SAMPLES, {'INDIRECT'}), floor)
whole = sample(b.bake(shell, RES, SAMPLES, {'DIRECT', 'INDIRECT'}), floor)
lit = whole > 0.6
check('direct sun reaches the floor in the reference', lit.sum() > 20, f'{lit.sum()} samples')
check('direct sun is left out of the bake', whole[lit].mean() > 5 * bounce[lit].mean() > 0, f'{whole[lit].mean():.3f} vs {bounce[lit].mean():.3f}')

with tempfile.TemporaryDirectory() as work:
    noisy = np.random.default_rng(1).random((RES, RES, 3)).astype(np.float32) * 0.2
    noisy[: RES // 2] += 1
    flat = np.zeros_like(noisy)
    flat[..., 2] = 1
    clean = b.denoise(noisy, flat, work)
    check('denoiser leaves dim surfaces smooth', clean[-64:].std() < noisy[-64:].std() / 10, f'{noisy[-64:].std():.4f} -> {clean[-64:].std():.4f}')
    check('denoiser keeps orientation and level', clean[:64].mean() > 1 and clean[-64:].mean() < 0.2 and abs(clean.mean() - noisy.mean()) < 0.03,
          f'{clean[:64].mean():.2f} {clean[-64:].mean():.2f}')

    # A red wall on the +x side only must land in the middle column, and one on +z (viewer) to its right.
    shell.hide_render = True
    for name, at, colour in (('x', (3, 0, 0), (1, 0, 0, 1)), ('z', (0, 0, 3), (0, 1, 0, 1))):
        bpy.ops.mesh.primitive_cube_add(size=1, location=b.to_blender(at))
        material = bpy.data.materials.new(name)
        material.use_nodes = True
        emit = material.node_tree.nodes.new('ShaderNodeEmission')
        emit.inputs['Color'].default_value = colour
        material.node_tree.links.new(emit.outputs[0], material.node_tree.nodes['Material Output'].inputs[0])
        bpy.context.object.data.materials.append(material)
    b.set_light(lights, day, job['skies'], sky=False, sun=False)
    b.camera(scene).location = (0, 0, 0)
    path = os.path.join(work, 'pano.hdr')
    b.render(scene, path, 128, 64, 4)
    pano = b.pixels(bpy.data.images.load(path))
    check('panorama centre looks along +x', pano[32, 64, 0] > 0.5 > pano[32, 64, 1])
    check('panorama +z is a quarter turn right', pano[32, 96, 1] > 0.5 > pano[32, 96, 0])

if failures:
    raise SystemExit('FAILED: ' + ', '.join(failures))
print('ALL PASS')
