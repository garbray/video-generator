"""Models the pieces no free library has. Run:
blender -b --python-exit-code 1 --factory-startup --python bake/make_pieces.py -- <catalog/pieces.json> <textures dir> <out dir> [id ...]

Modelling axes: x is width, the front faces -y, z is up, the origin is on the floor at the centre.
Wall pieces are centred on z = 0 with their back at y = 0. The glTF exporter turns -y into the viewer's +z.
"""
import json
import math
import os
import sys

import bpy
import numpy as np
from mathutils import Euler, Matrix, Vector, noise

ARGS = sys.argv[sys.argv.index('--') + 1:]
CATALOG, TEXTURES, OUT = ARGS[:3]
ONLY = ARGS[3:]
RNG = np.random.default_rng(7)


# --- Materials -----------------------------------------------------------------------------------

def image(path, data=False):
    img = bpy.data.images.load(os.path.abspath(path), check_existing=True)
    img.colorspace_settings.name = 'Non-Color' if data else 'sRGB'
    return img


def material(name, color='#ffffff', roughness=0.8, metallic=0.0, texture=None, normal=1.0, painting=None):
    """`texture` names a downloaded set; `color` tints it. `painting` is an image made here."""
    found = bpy.data.materials.get(name)
    if found:
        return found
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    nodes, links = m.node_tree.nodes, m.node_tree.links
    shader = nodes['Principled BSDF']
    rgb = [int(color[i:i + 2], 16) / 255 for i in (1, 3, 5)]
    linear = [c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4 for c in rgb]
    shader.inputs['Base Color'].default_value = (*linear, 1)
    shader.inputs['Roughness'].default_value = roughness
    shader.inputs['Metallic'].default_value = metallic

    def read(img):
        node = nodes.new('ShaderNodeTexImage')
        node.image = img
        return node
    if texture:
        links.new(read(tinted(texture, linear)).outputs['Color'], shader.inputs['Base Color'])
        bump = nodes.new('ShaderNodeNormalMap')
        bump.inputs['Strength'].default_value = normal
        links.new(read(image(f'{TEXTURES}/{texture}-normal.jpg', True)).outputs['Color'], bump.inputs['Color'])
        links.new(bump.outputs['Normal'], shader.inputs['Normal'])
    if painting:
        links.new(read(painting).outputs['Color'], shader.inputs['Base Color'])
    return m


def to_srgb(v):
    v = np.clip(v, 0, 1)
    return np.where(v <= 0.0031308, v * 12.92, 1.055 * v ** (1 / 2.4) - 0.055)


def new_image(name, pixels):
    """Pixels are sRGB floats, rows top first."""
    h, w, _ = pixels.shape
    img = bpy.data.images.new(name, w, h)
    img.pixels.foreach_set(np.dstack([np.flipud(pixels), np.ones((h, w))]).astype(np.float32).ravel())
    img.pack()
    return img


def tinted(texture, linear):
    """Keeps a texture's grain but moves its average to the wanted colour."""
    name = texture + ''.join(f'{int(c * 255):02x}' for c in linear)
    if bpy.data.images.get(name):
        return bpy.data.images[name]
    src = image(f'{TEXTURES}/{texture}-color.jpg')
    w, h = src.size
    px = np.empty(w * h * 4, np.float32)
    src.pixels.foreach_get(px)
    px = px.reshape(h, w, 4)[:, :, :3]
    lin = np.where(px <= 0.04045, px / 12.92, ((px + 0.055) / 1.055) ** 2.4)
    grey = lin.mean(2, keepdims=True)
    mixed = 0.55 * grey / grey.mean() + 0.45 * lin / lin.mean((0, 1))
    return new_image(name, np.flipud(to_srgb(mixed * np.array(linear))))


# --- Shapes --------------------------------------------------------------------------------------

def mesh(name, verts, faces, mat, repeat=0.5, smooth=True, uvs=None):
    data = bpy.data.meshes.new(name)
    data.from_pydata([tuple(v) for v in verts], [], [tuple(f) for f in faces])
    data.validate()
    data.materials.append(mat)
    data.polygons.foreach_set('use_smooth', [smooth] * len(data.polygons))
    layer = data.uv_layers.new(name='UVMap')
    for poly in data.polygons:
        n = [abs(c) for c in poly.normal]
        for loop in poly.loop_indices:
            co = data.vertices[data.loops[loop].vertex_index].co
            if uvs is not None:
                uv = uvs[data.loops[loop].vertex_index]
            elif n[2] >= n[0] and n[2] >= n[1]:
                uv = (co.x / repeat, co.y / repeat)
            elif n[0] > n[1]:
                uv = (co.y / repeat, co.z / repeat)
            else:
                uv = (co.x / repeat, co.z / repeat)
            layer.data[loop].uv = uv
    o = bpy.data.objects.new(name, data)
    bpy.context.scene.collection.objects.link(o)
    return o


def cube_grid(nx, ny, nz):
    """A cube of points in [-1, 1] with shared edges, and its quads."""
    index, verts, faces = {}, [], []

    def vert(i, j, k):
        key = (i, j, k)
        if key not in index:
            index[key] = len(verts)
            verts.append((2 * i / nx - 1, 2 * j / ny - 1, 2 * k / nz - 1))
        return index[key]
    for k, flip in ((0, True), (nz, False)):
        for i in range(nx):
            for j in range(ny):
                q = [vert(i, j, k), vert(i + 1, j, k), vert(i + 1, j + 1, k), vert(i, j + 1, k)]
                faces.append(q[::-1] if flip else q)
    for j, flip in ((0, False), (ny, True)):
        for i in range(nx):
            for k in range(nz):
                q = [vert(i, j, k), vert(i + 1, j, k), vert(i + 1, j, k + 1), vert(i, j, k + 1)]
                faces.append(q[::-1] if flip else q)
    for i, flip in ((0, True), (nx, False)):
        for j in range(ny):
            for k in range(nz):
                q = [vert(i, j, k), vert(i, j + 1, k), vert(i, j + 1, k + 1), vert(i, j, k + 1)]
                faces.append(q[::-1] if flip else q)
    return np.array(verts), faces


def block(name, size, at, mat, radius=0.01, crown=0.0, wrinkle=0.0, detail=0.04, sag=0.0, repeat=0.5, seed=0, rot=(0, 0, 0)):
    """A rounded box. `crown` swells its broad faces like a filled cushion; `wrinkle` adds soft creases."""
    size = np.array(size, float)
    n = [int(np.clip(round(s / detail), 2, 48)) for s in size]
    unit, faces = cube_grid(*n)
    half = size / 2
    r = min(radius, *(half * 0.98))
    # Crowd the grid toward the edges, where the curve is
    inner = half - r
    p = np.sign(unit) * np.minimum(np.abs(unit) * (half + r * 0.6), half)
    core = np.clip(p, -inner, inner)
    away = p - core
    length = np.linalg.norm(away, axis=1, keepdims=True)
    face = np.where(length > 1e-9, away / np.maximum(length, 1e-9), 0)
    p = core + face * r
    if crown:
        thin = int(np.argmin(size))
        a, b = [i for i in range(3) if i != thin]
        u, v = p[:, a] / half[a], p[:, b] / half[b]
        swell = np.clip(1 - u ** 2, 0, 1) ** 0.6 * np.clip(1 - v ** 2, 0, 1) ** 0.6
        p[:, thin] += np.sign(p[:, thin]) * crown * swell * np.minimum(1, np.abs(p[:, thin]) / half[thin])
    if wrinkle:
        for i, q in enumerate(p):
            s = Vector(q) * 5.5 + Vector((seed * 3.1, seed * 1.7, seed))
            p[i] += (np.array(noise.noise_vector(s)) + 0.5 * np.array(noise.noise_vector(s * 2.3))) * wrinkle
    if sag:
        p[:, 2] -= sag * np.clip(1 - (p[:, 0] / half[0]) ** 2, 0, 1) * (p[:, 2] > 0)
    turn = Euler([math.radians(a) for a in rot]).to_matrix()
    p = p @ np.array(turn).T + np.array(at)
    return mesh(name, p, faces, mat, repeat)


def pillow(name, w, h, t, at, mat, rot, seed=0):
    """A scatter cushion: thick in the middle, pinched at the seams."""
    unit, faces = cube_grid(22, 22, 2)
    u, v = unit[:, 0], unit[:, 1]
    # Sides bow inward between the corners
    x = u * w / 2 * (1 - 0.07 * (1 - v ** 2) * np.abs(u))
    y = v * h / 2 * (1 - 0.07 * (1 - u ** 2) * np.abs(v))
    z = unit[:, 2] * (0.006 + t / 2 * (np.clip(1 - u ** 4, 0, 1) * np.clip(1 - v ** 4, 0, 1)) ** 0.5)
    p = np.stack([x, y, z], 1)
    for i, q in enumerate(p):
        p[i, 2] += noise.noise(Vector(q) * 9 + Vector((seed, 0, 0))) * 0.007 * (abs(u[i]) < 0.98 and abs(v[i]) < 0.98)
    p = p @ np.array(Euler([math.radians(a) for a in rot]).to_matrix()).T + np.array(at)
    return mesh(name, p, faces, mat, 0.35)


def leg(name, top, foot, r0, r1, mat, sides=14):
    """A tapered round leg from `top` to `foot`."""
    top, foot = Vector(top), Vector(foot)
    verts, faces = [], []
    for centre, r in ((top, r0), (foot, r1)):
        for i in range(sides):
            a = 2 * math.pi * i / sides
            verts.append(centre + Vector((math.cos(a) * r, math.sin(a) * r, 0)))
    for i in range(sides):
        j = (i + 1) % sides
        faces.append((i, i + sides, j + sides, j))
    faces += [tuple(range(sides)), tuple(range(2 * sides - 1, sides - 1, -1))]
    o = mesh(name, verts, faces, mat, 0.6)
    for f in o.data.polygons:
        f.use_smooth = len(f.vertices) == 4
    return o


def lathe(name, profile, mat, sides=64, repeat=0.6):
    verts = [(r * math.cos(2 * math.pi * i / sides), r * math.sin(2 * math.pi * i / sides), z) for r, z in profile for i in range(sides)]
    faces = [(k * sides + i, k * sides + (i + 1) % sides, (k + 1) * sides + (i + 1) % sides, (k + 1) * sides + i)
             for k in range(len(profile) - 1) for i in range(sides)]
    faces += [tuple(range(sides - 1, -1, -1)), tuple((len(profile) - 1) * sides + i for i in range(sides))]
    return mesh(name, verts, faces, mat, repeat)


def shell_surface(name, fn, nu, nv, thickness, mat, repeat=0.5):
    """A curved panel: fn(u, v) with u, v in [-1, 1] gives its mid-surface."""
    grid = np.array([[fn(2 * i / nu - 1, 2 * j / nv - 1) for i in range(nu + 1)] for j in range(nv + 1)], float)
    du, dv = np.gradient(grid, axis=1), np.gradient(grid, axis=0)
    n = np.cross(du, dv)
    n /= np.linalg.norm(n, axis=2, keepdims=True)
    u = np.linspace(-1, 1, nu + 1)[None, :]
    v = np.linspace(-1, 1, nv + 1)[:, None]
    edge = (np.clip(1 - np.abs(u) ** 12, 0, 1) * np.clip(1 - np.abs(v) ** 12, 0, 1)) ** 0.5
    offset = n * (thickness / 2 * edge)[:, :, None]
    verts = np.concatenate([(grid + offset).reshape(-1, 3), (grid - offset).reshape(-1, 3)])
    w, back = nu + 1, (nu + 1) * (nv + 1)
    faces = []
    for j in range(nv):
        for i in range(nu):
            a = j * w + i
            faces.append((a, a + 1, a + w + 1, a + w))
            faces.append((back + a, back + a + w, back + a + w + 1, back + a + 1))
    o = mesh(name, verts, faces, mat, repeat)
    weld(o)
    return o


def weld(o):
    bpy.context.view_layer.objects.active = o
    bpy.ops.object.select_all(action='DESELECT')
    o.select_set(True)
    bpy.ops.object.mode_set(mode='EDIT')
    bpy.ops.mesh.select_all(action='SELECT')
    bpy.ops.mesh.remove_doubles(threshold=1e-5)
    bpy.ops.mesh.normals_make_consistent(inside=False)
    bpy.ops.object.mode_set(mode='OBJECT')


# --- Pieces --------------------------------------------------------------------------------------

def walnut():
    return material('walnut', '#6d4a30', 0.45, texture='wood', normal=0.6)


def sofa_mid():
    fabric = material('rust', '#a4502f', 0.95, texture='linen')
    wood = walnut()
    w, d = 2.1, 0.88
    for x in (-0.94, 0.94):
        for y, lean in ((-0.34, -0.03), (0.32, 0.04)):
            leg('leg', (x, y, 0.2), (x + math.copysign(0.03, x), y + lean, 0), 0.022, 0.013, wood)
    block('rail', (2.04, 0.8, 0.055), (0, 0, 0.215), wood, 0.012)
    block('deck', (1.94, 0.74, 0.08), (0, -0.01, 0.28), fabric, 0.02)
    for s in (-1, 1):
        block('seat', (0.925, 0.69, 0.15), (s * 0.466, -0.075, 0.385), fabric, 0.045, 0.02, 0.006, seed=s + 2)
        block('back', (0.93, 0.17, 0.43), (s * 0.466, 0.27, 0.575), fabric, 0.06, 0.03, 0.007, seed=s + 5, rot=(-11, 0, 0))
        block('arm', (0.075, 0.8, 0.3), (s * 0.985, 0, 0.395), fabric, 0.03, 0.006, 0.002)
        block('armrest', (0.09, 0.84, 0.028), (s * 0.99, -0.01, 0.555), wood, 0.012)
    block('spine', (1.9, 0.05, 0.42), (0, 0.4, 0.5), fabric, 0.02, rot=(-9, 0, 0))
    mustard = material('mustard', '#c08a2e', 0.95, texture='linen')
    pillow('cushion', 0.44, 0.44, 0.15, (-0.73, 0.1, 0.66), mustard, (68, 0, 14), 3)
    pillow('cushion', 0.5, 0.3, 0.13, (0.7, 0.06, 0.6), material('cream', '#e6dcc8', 0.95, texture='linen'), (64, 0, -12), 8)


def sofa_min():
    boucle = material('boucle', '#ded8cc', 1.0, texture='boucle')
    block('foot', (2.14, 0.8, 0.05), (0, 0, 0.025), material('shadow', '#3a3733', 0.8), 0.005)
    block('base', (2.3, 0.95, 0.2), (0, 0, 0.15), boucle, 0.06, 0.004, 0.002, repeat=0.4)
    for i in (-1, 0, 1):
        block('seat', (0.655, 0.72, 0.18), (i * 0.655, -0.11, 0.335), boucle, 0.07, 0.018, 0.005, repeat=0.4, seed=i + 4)
        block('back', (0.655, 0.2, 0.36), (i * 0.655, 0.3, 0.535), boucle, 0.085, 0.02, 0.006, repeat=0.4, seed=i + 9, rot=(-7, 0, 0))
    for s in (-1, 1):
        block('arm', (0.165, 0.95, 0.36), (s * 1.0675, 0, 0.36), boucle, 0.075, 0.004, 0.003, repeat=0.4, seed=s)
    sand = material('sand', '#b9a78e', 0.95, texture='linen')
    pillow('cushion', 0.46, 0.46, 0.16, (-0.76, 0.1, 0.6), sand, (66, 0, 10), 1)
    pillow('cushion', 0.42, 0.42, 0.15, (-0.5, 0.02, 0.58), material('white', '#efece4', 0.95, texture='linen'), (60, 0, -6), 6)


def bedding(w, length, top, sheet, duvet, throw, depth=0.3):
    """Mattress, a duvet that falls over both sides and the foot, two pillows and a folded throw."""
    y0 = -length / 2
    block('mattress', (w, length, 0.22), (0, 0, top - 0.11), sheet, 0.05, 0.006, detail=0.06)
    nx, ny = 70, 64
    cover = length * 0.7
    verts, faces = [], []
    edge, foot = w / 2 + 0.012, y0 - 0.012
    for j in range(ny + 1):
        for i in range(nx + 1):
            # Distance along the cloth; past the mattress edge it turns down
            s = (2 * i / nx - 1) * (edge + depth)
            t = cover - j / ny * (cover + depth)
            x, z, y = s, top + 0.045, foot + t
            over_x = max(0, abs(s) - edge)
            over_y = max(0, -t)
            r = 0.05
            drop = 0
            if over_x:
                a = min(over_x / r, math.pi / 2)
                x = math.copysign(edge + r * math.sin(a), s)
                drop = r * (1 - math.cos(a)) + max(0, over_x - r * math.pi / 2)
            if over_y:
                a = min(over_y / r, math.pi / 2)
                y = foot - r * math.sin(a)
                drop = max(drop, r * (1 - math.cos(a)) + max(0, over_y - r * math.pi / 2))
            p = Vector((x * 2.2, (y if not over_y else foot - over_y) * 1.6, z * 2))
            fold = noise.noise(p) * 0.020 + noise.noise(p * 2.7) * 0.009
            hang = min(1, drop / 0.2)
            wave = math.sin((y if over_x else x) * 19 + noise.noise(p) * 2.5) * 0.012 * hang
            z = z - drop + fold * (1 - hang)
            x += math.copysign(wave + 0.012 * hang, s) if over_x else 0
            y -= wave + 0.012 * hang if over_y else 0
            # The turned-back top edge is thicker
            z += 0.03 * max(0, 1 - abs(t - cover + 0.09) / 0.09) * (1 - hang)
            verts.append((x, y, max(z, top - depth + 0.02)))
    for j in range(ny):
        for i in range(nx):
            a = j * (nx + 1) + i
            faces.append((a, a + nx + 1, a + nx + 2, a + 1))
    cloth = mesh('duvet', verts, faces, duvet, 0.5)
    thick = cloth.modifiers.new('thick', 'SOLIDIFY')
    thick.thickness, thick.offset = 0.02, -1
    for s in (-1, 1):
        block('pillow', (w * 0.43, 0.4, 0.12), (s * w * 0.235, length / 2 - 0.27, top + 0.075), sheet, 0.058, 0.022, 0.009, detail=0.025, seed=s + 3, rot=(16, 0, s * 2))
    block('throw', (w + 0.1, 0.42, 0.014), (0, y0 + 0.42, top + 0.075), throw, 0.006, 0, 0.005, detail=0.03, seed=12)


def bed_mid():
    wood = walnut()
    w, d = 1.66, 2.1
    block('headboard', (w, 0.045, 0.62), (0, d / 2 - 0.0225, 0.69), wood, 0.015)
    for s in (-1, 1):
        block('side', (0.035, 2.0, 0.14), (s * (w / 2 - 0.03), -0.04, 0.27), wood, 0.01)
        leg('leg', (s * 0.7, -0.92, 0.22), (s * 0.73, -0.97, 0), 0.024, 0.014, wood)
        leg('leg', (s * 0.78, d / 2 - 0.03, 0.42), (s * 0.78, d / 2 - 0.03, 0), 0.022, 0.016, wood)
    block('foot', (w - 0.06, 0.035, 0.14), (0, -d / 2 + 0.06, 0.27), wood, 0.01)
    with shifted(0, -0.005, 0):
        bedding(1.52, 1.92, 0.5, material('sheet', '#efeae0', 0.9, texture='linen'), material('duvet-mid', '#e2d8c6', 0.95, texture='linen'),
                material('throw-mid', '#b5652f', 1.0, texture='boucle'), 0.16)


def bed_min():
    linen = material('headboard-min', '#cbc3b5', 0.95, texture='linen')
    w, d = 1.7, 2.1
    block('headboard', (w, 0.11, 0.85), (0, d / 2 - 0.055, 0.425), linen, 0.045, 0.006)
    block('frame', (w - 0.02, 1.97, 0.2), (0, -0.055, 0.2), linen, 0.035, 0.003)
    block('foot', (w - 0.3, 1.7, 0.1), (0, -0.05, 0.05), material('shadow', '#3a3733', 0.8), 0.005)
    with shifted(0, -0.055, 0):
        bedding(1.56, 1.86, 0.5, material('sheet-min', '#f3f0ea', 0.9, texture='linen'), material('duvet-min', '#ebe6dc', 0.95, texture='linen'),
                material('throw-min', '#a89c8a', 1.0, texture='boucle'), 0.16)


class shifted:
    """Moves everything made inside the block."""

    def __init__(self, x, y, z):
        self.by = Vector((x, y, z))

    def __enter__(self):
        self.before = set(bpy.context.scene.objects)

    def __exit__(self, *_):
        for o in bpy.context.scene.objects:
            if o not in self.before:
                o.data.transform(Matrix.Translation(self.by))


def chair_mid():
    wood = walnut()
    fabric = material('olive', '#6f6c45', 0.95, texture='linen')
    for s in (-1, 1):
        leg('front', (s * 0.19, -0.2, 0.44), (s * 0.215, -0.235, 0), 0.018, 0.011, wood)
        leg('back', (s * 0.185, 0.19, 0.62), (s * 0.21, 0.245, 0), 0.017, 0.011, wood)
        leg('post', (s * 0.2, 0.235, 0.76), (s * 0.187, 0.192, 0.6), 0.013, 0.017, wood)
        block('rail', (0.022, 0.4, 0.045), (s * 0.188, -0.005, 0.405), wood, 0.006)
    for y in (-0.195, 0.185):
        block('rail', (0.37, 0.022, 0.045), (0, y, 0.405), wood, 0.006)
    block('seat', (0.45, 0.43, 0.06), (0, -0.015, 0.45), fabric, 0.028, 0.012, 0.002, detail=0.025)
    shell_surface('backrest', lambda u, v: (u * 0.228, 0.232 - 0.04 * u * u + 0.02 * v, 0.715 + 0.085 * v * (1 - 0.18 * u * u)), 26, 10, 0.022, wood, 0.6)


def chair_min():
    plastic = material('shell', '#e7e2d8', 0.55)
    steel = material('steel', '#2b2b2c', 0.45, 0.9)

    def shape(u, v):
        # v runs from the seat's front edge, round the bend, to the top of the back
        t = (v + 1) / 2
        if t < 0.5:
            s = t / 0.5
            y, z = -0.235 + 0.36 * s, 0.452 - 0.012 * math.sin(math.pi * s) - 0.02 * (1 - s) ** 3
        else:
            s = (t - 0.5) / 0.5
            a = min(1, s / 0.35)
            y = 0.125 + 0.075 * math.sin(a * math.pi / 2) + 0.05 * max(0, s - 0.35) / 0.65
            z = 0.452 + 0.075 * (1 - math.cos(a * math.pi / 2)) + 0.265 * max(0, s - 0.35) / 0.65
        width = 0.235 * (1 - 0.1 * max(0, t - 0.6) / 0.4 - 0.05 * (1 - t))
        lift = 0.035 * abs(u) ** 3 * math.sin(math.pi * min(1, t * 1.05))
        wrap = 0.05 * u * u * max(0, t - 0.5) / 0.5
        return (u * width, y - wrap, z + lift * (t < 0.75))
    shell_surface('shell', shape, 28, 40, 0.014, plastic)
    for sx in (-1, 1):
        for sy in (-1, 1):
            leg('leg', (sx * 0.12, sy * 0.11 - 0.03, 0.445), (sx * 0.215, sy * 0.225 - 0.01, 0), 0.0095, 0.0075, steel)
    block('mount', (0.27, 0.25, 0.012), (0, -0.03, 0.434), steel, 0.004)


def side_min():
    r, h, b = 0.21, 0.5, 0.02
    curve = [(r - b + b * math.sin(a), b - b * math.cos(a)) for a in np.linspace(0, math.pi / 2, 7)]
    top = [(r - b + b * math.cos(a), h - b + b * math.sin(a)) for a in np.linspace(0, math.pi / 2, 7)]
    lathe('drum', curve + top, material('plaster', '#dcd6cb', 0.9, texture='plaster', normal=0.8))


def rug(name, painting, texture):
    w, d, h = 2.6, 1.8, 0.012
    block_ = block(name, (w, d, h), (0, 0, h / 2), material(name, painting=painting, roughness=1.0), 0.005, detail=0.06)
    layer = block_.data.uv_layers[0]
    for loop in block_.data.loops:
        co = block_.data.vertices[loop.vertex_index].co
        layer.data[loop.index].uv = (co.x / w + 0.5, co.y / d + 0.5)


# --- Pictures: drawn here, in a frame of width x height metres with y down ------------------------

def hexa(color):
    return np.array([int(color[i:i + 2], 16) / 255 for i in (1, 3, 5)])


class Canvas:
    """Antialiased flat shapes, painted from signed distances."""

    def __init__(self, w, h, px, ground):
        self.w, self.h = w, h
        self.step = w / px
        xs = (np.arange(px) + 0.5) * self.step
        ys = (np.arange(round(px * h / w)) + 0.5) * self.step
        self.x, self.y = np.meshgrid(xs, ys)
        self.px = np.ones((*self.x.shape, 3)) * hexa(ground)

    def fill(self, distance, color, alpha=1.0):
        cover = np.clip(0.5 - distance / self.step, 0, 1)[..., None] * alpha
        self.px = self.px * (1 - cover) + hexa(color) * cover

    def circle(self, cx, cy, r):
        return np.hypot(self.x - cx, self.y - cy) - r

    def grain(self, amount, size=1):
        shape = self.x.shape
        n = RNG.normal(0, amount, (shape[0] // size + 1, shape[1] // size + 1))
        self.px = np.clip(self.px + np.kron(n, np.ones((size, size)))[:shape[0], :shape[1], None], 0, 1)

    def image(self, name):
        return new_image(name, self.px)


def rug_mid():
    c = Canvas(2.6, 1.8, 1300, '#d9c7a4')
    colors = ['#b4552d', '#d9c7a4', '#c98f35', '#d9c7a4', '#56603f']
    # Quarter arcs in a grid, turned tile by tile
    n, m = 4, 3
    tw, th = 2.6 / n, 1.8 / m
    for i in range(n):
        for j in range(m):
            corner = ((i + (i + j) % 2) * tw, (j + (i // 2 + j) % 2) * th)
            inside = np.maximum(np.abs(c.x - (i + 0.5) * tw) - tw / 2, np.abs(c.y - (j + 0.5) * th) - th / 2)
            for k, color in enumerate(colors):
                c.fill(np.maximum(c.circle(*corner, 0.56 - k * 0.1), inside), color)
    weave(c)
    rug('rug-mid', c.image('rug-mid'), 'linen')


def rug_min():
    c = Canvas(2.6, 1.8, 1300, '#dcd5c8')
    edge = np.minimum(np.minimum(c.x, 2.6 - c.x), np.minimum(c.y, 1.8 - c.y))
    c.fill(np.abs(edge - 0.13) - 0.014, '#8d8171')
    weave(c)
    rug('rug-min', c.image('rug-min'), 'boucle')


def weave(c):
    """Rows of yarn plus broad, faint wear."""
    rows = 0.965 + 0.035 * np.sin(c.y * 2 * math.pi / 0.0085) * np.sin(c.x * 2 * math.pi / 0.011)
    c.px = np.clip(c.px * rows[..., None], 0, 1)
    c.grain(0.022)
    c.grain(0.014, 5)


def framed(name, c, wood):
    w, h, d, t = 0.9, 0.7, 0.03, 0.018
    frame = material('frame-' + wood, wood, 0.5)
    for s in (-1, 1):
        block('frame', (t, d, h), (s * (w - t) / 2, -d / 2, 0), frame, 0.002)
        block('frame', (w - 2 * t, d, t), (0, -d / 2, s * (h - t) / 2), frame, 0.002)
    x, z, y = w / 2 - t, h / 2 - t, -d + 0.01
    mesh(name, [(-x, y, -z), (x, y, -z), (x, y, z), (-x, y, z)], [(0, 1, 2, 3)],
         material(name, roughness=0.85, painting=c.image(name)), smooth=False, uvs=[(0, 0), (1, 0), (1, 1), (0, 1)])
    mesh('backing', [(-x, -0.002, -z), (-x, -0.002, z), (x, -0.002, z), (x, -0.002, -z)], [(0, 1, 2, 3)], frame, smooth=False)


def art_canvas(ground):
    return Canvas(0.864, 0.664, 1000, ground)


def art_1():
    c = art_canvas('#efe4cf')
    c.fill(c.circle(0.56, 0.25, 0.135), '#c9582c')
    for base, height, phase, color in ((0.40, 0.07, 0.3, '#d8a24a'), (0.48, 0.06, 2.1, '#7c8159'), (0.57, 0.045, 4.0, '#2f4a4d')):
        c.fill(base + height * np.sin(c.x * 6.2 + phase) - c.y, color)
    c.grain(0.018)
    framed('art-1', c, '#5a3d28')


def art_2():
    c = art_canvas('#f1ebe0')
    box = lambda x, y, w, h, r: np.hypot(np.maximum(np.abs(c.x - x) - w + r, 0), np.maximum(np.abs(c.y - y) - h + r, 0)) + np.minimum(np.maximum(np.abs(c.x - x) - w, np.abs(c.y - y) - h) + r, 0) - r
    c.fill(box(0.43, 0.53, 0.21, 0.06, 0.06), '#33474f')
    c.fill(box(0.40, 0.40, 0.11, 0.07, 0.03), '#c98f35')
    c.fill(np.maximum(c.circle(0.47, 0.33, 0.13), c.y - 0.33), '#b4552d')
    c.fill(c.circle(0.36, 0.145, 0.05), '#7c8159')
    c.grain(0.016)
    framed('art-2', c, '#26231f')


def art_3():
    c = art_canvas('#e8e2d7')
    tones = ['#cfc3b1', '#b7a58c', '#d9cfc0', '#9aa39b', '#e3dbcd']
    for k, color in enumerate(tones):
        top = 0.14 + k * 0.085
        ripple = 0.006 * np.sin(c.x * 9 + k * 1.7) + 0.003 * np.sin(c.x * 31 + k)
        c.fill(np.maximum(np.maximum(top + ripple - c.y, c.y - top - 0.072 - ripple), np.abs(c.x - 0.432) - 0.3), color, 0.92)
    c.grain(0.02)
    framed('art-3', c, '#b89a74')


def art_4():
    c = art_canvas('#f4f1ea')
    t = np.linspace(0, 1, 900)
    x = 0.432 + 0.24 * np.sin(2 * math.pi * t) * (0.55 + 0.45 * np.cos(2 * math.pi * t * 2))
    y = 0.33 + 0.2 * np.sin(2 * math.pi * t * 2 + 0.6) * (0.7 + 0.3 * np.cos(2 * math.pi * t))
    d = np.full(c.x.shape, 9.0)
    for px, py in zip(x, y):
        d = np.minimum(d, np.hypot(c.x - px, c.y - py))
    c.fill(d - 0.0035, '#2c2a28')
    c.fill(c.circle(0.62, 0.48, 0.045), '#c2a27c', 0.85)
    c.grain(0.012)
    framed('art-4', c, '#26231f')


def side_mid():
    """A round walnut table on three splayed, tapered legs, with a shelf below."""
    wood = walnut()
    r, h, t, e = 0.23, 0.55, 0.026, 0.008
    edge = [(r - e + e * math.sin(a), h - t + e - e * math.cos(a)) for a in np.linspace(0, math.pi / 2, 5)]
    edge += [(r - e + e * math.cos(a), h - e + e * math.sin(a)) for a in np.linspace(0, math.pi / 2, 5)]
    lathe('top', [(r - 0.012, h - t)] + edge, wood)
    lathe('shelf', [(0.175, 0.2), (0.18, 0.205), (0.18, 0.217), (0.175, 0.222)], wood)
    for i in range(3):
        a = math.pi / 2 + 2 * math.pi * i / 3
        leg('leg', (math.cos(a) * 0.13, math.sin(a) * 0.13, h - t), (math.cos(a) * 0.205, math.sin(a) * 0.205, 0), 0.017, 0.009, wood)


MAKERS = {
    'sofa-mid': sofa_mid, 'sofa-min': sofa_min, 'bed-mid': bed_mid, 'bed-min': bed_min, 'chair-mid': chair_mid, 'chair-min': chair_min,
    'side-min': side_min, 'side-mid': side_mid, 'rug-mid': rug_mid, 'rug-min': rug_min, 'art-1': art_1, 'art-2': art_2, 'art-3': art_3, 'art-4': art_4,
}


def finish(piece):
    """Joins the parts and fits them to the catalogue's size; more than 12% off is a modelling mistake."""
    parts = [o for o in bpy.context.scene.objects if o.type == 'MESH']
    bpy.ops.object.select_all(action='DESELECT')
    for o in parts:
        bpy.context.view_layer.objects.active = o
        for m in list(o.modifiers):
            bpy.ops.object.modifier_apply(modifier=m.name)
        o.select_set(True)
    bpy.ops.object.join()
    o = bpy.context.view_layer.objects.active
    o.name = piece['id']
    co = np.array([v.co for v in o.data.vertices])
    low, high = co.min(0), co.max(0)
    want = np.array([piece['size'][k] for k in 'wdh'])
    scale = want / (high - low)
    print(piece['id'], 'modelled', np.round(high - low, 3), 'scale', np.round(scale, 3), 'faces', len(o.data.polygons), flush=True)
    if np.abs(scale - 1).max() > 0.12:
        raise SystemExit(f"{piece['id']}: size is off by more than 12%")
    middle = (low + high) / 2
    anchor = (middle[0], high[1], middle[2]) if piece['mount'] == 'wall' else (middle[0], middle[1], low[2])
    o.data.transform(Matrix.Diagonal((*scale, 1)) @ Matrix.Translation(-Vector(anchor)))


os.makedirs(OUT, exist_ok=True)
with open(CATALOG) as f:
    pieces = [p for p in json.load(f) if not p['asset'] and (not ONLY or p['id'] in ONLY)]
for piece in pieces:
    bpy.ops.wm.read_factory_settings(use_empty=True)
    MAKERS[piece['id']]()
    finish(piece)
    bpy.ops.export_scene.gltf(filepath=os.path.abspath(f"{OUT}/{piece['id']}.glb"), export_format='GLB', export_yup=True, export_animations=False)
print('MADE', len(pieces))
