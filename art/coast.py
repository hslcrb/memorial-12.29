"""Build the six metre tile. Run from the project root with Blender 4.3.2.

    blender -b -t 3 --factory-startup --python-exit-code 1 -P art/coast.py

Dimensions are metres. Author geometry in a right-handed Y-up space, with the
visitor at positive Z. Rotate coordinates into Blender at mesh creation time.
"""
from math import cos, sin, pi, tau, sqrt
from pathlib import Path
from random import Random

import bpy
from mathutils import Vector

ROOT = Path(__file__).resolve().parents[1]
UP, SIDE, FRONT = (Vector(v) for v in ((0, 1, 0), (1, 0, 0), (0, 0, 1)))


def mix(a, b, t):
    return a * (1 - t) + b * t


def fade(lo, hi, x):
    t = min(1, max(0, (x - lo) / (hi - lo)))
    return t * t * (3 - 2 * t)


def rgb(hex_code):
    return Vector(tuple((int(hex_code[i:i + 2], 16) / 255) ** 2.2 for i in (0, 2, 4)))


class Mesh:
    def __init__(self, name, finish, roughness, metal=0, double=False):
        self.name = name
        self.verts, self.colors, self.tris, self.uv = [], [], [], []
        self.flat = set()
        self.mat = bpy.data.materials.new(finish)
        self.mat.use_nodes = True
        self.mat.use_backface_culling = not double
        nodes = self.mat.node_tree.nodes
        shader = nodes.get('Principled BSDF')
        shader.inputs['Roughness'].default_value = roughness
        shader.inputs['Metallic'].default_value = metal
        self.paint = nodes.new('ShaderNodeVertexColor')
        self.paint.layer_name = 'Pigment'
        self.paint.location = -410, 210
        self.mat.node_tree.links.new(self.paint.outputs[0], shader.inputs['Base Color'])

    def point(self, p, color, uv=None):
        x, y, z = p
        self.verts.append((x, -z, y))
        self.colors.append((*color, 1))
        if uv is not None:
            self.uv.append(uv)
        return len(self.verts) - 1

    def tri(self, a, b, c, flat=False):
        if flat:
            self.flat.add(len(self.tris))
        self.tris.append((a, b, c))

    def bridge(self, a, b, flat=False):
        for j in range(len(a)):
            self.tri(a[j - 1], a[j], b[j], flat)
            self.tri(a[j - 1], b[j], b[j - 1], flat)

    def finish(self):
        data = bpy.data.meshes.new(self.name)
        data.from_pydata(self.verts, [], self.tris)
        assert not data.validate(), self.name
        if self.uv:
            assert len(self.uv) == len(self.verts)
            layer = data.uv_layers.new(name='Shore')
            for loop in data.loops:
                layer.data[loop.index].uv = self.uv[loop.vertex_index]
        for poly in data.polygons:
            poly.use_smooth = poly.index not in self.flat
        colors = data.color_attributes.new(name='Pigment', type='BYTE_COLOR', domain='POINT')
        for c, rgba in zip(colors.data, self.colors):
            c.color = rgba
        data.materials.append(self.mat)
        obj = bpy.data.objects.new(self.name, data)
        bpy.context.collection.objects.link(obj)
        print(f'{self.name:8} {len(self.tris):5} triangles  {len(data.vertices):5} points')
        return obj


def pipe(mesh, centers, radii, colors, count=10, caps=False, flat=False, axis=None):
    """Sweep rings around a polyline with parallel transport of their phase."""
    pts = [Vector(p) for p in centers]
    dirs = [(b - a).normalized() for a, b in zip(pts, pts[1:])]
    prev = None
    if axis is None:
        axis = FRONT if abs(dirs[0].dot(FRONT)) < .92 else SIDE
    for i, p in enumerate(pts):
        tangent = (dirs[max(i - 1, 0)] + dirs[min(i, len(dirs) - 1)]).normalized()
        across = tangent.cross(axis).normalized()
        axis = across.cross(tangent).normalized()
        ring = []
        for j in range(count):
            a = j * tau / count
            v = p + radii[i] * (axis * cos(a) + across * sin(a))
            ring.append(mesh.point(v, colors[i]))
        if prev:
            mesh.bridge(prev, ring, flat)
        if caps and (i == 0 or i == len(pts) - 1):
            end = mesh.point(p, colors[i])
            for j in range(count):
                if i:
                    mesh.tri(ring[j - 1], ring[j], end, True)
                else:
                    mesh.tri(ring[j], ring[j - 1], end, True)
        prev = ring


def line(mesh, a, b, radius, color, count=10, caps=False, flat=False):
    pipe(mesh, [a, b], [radius] * 2, [color] * 2, count, caps, flat)


DX = 3 / 46


def knot(i, row):
    # Flex in each span. Neighbouring helices use exactly the same knuckle.
    x = (i % 92) * DX
    u = x * tau / 6
    y = .09 + .08 * row
    w = sin(u * 2) ** 2
    return Vector((
        i * DX + .0016 * sin(9*u + y*10) * w,
        y + .0013 * sin(13*u + y*4) - .007 * w,
        .002 * sin(11*u + y*14) + .012 * sin(3*u + y*2) * w,
    ))


def weave():
    mesh = Mesh('Wire', 'Zinc · drawn wire', .50, .56)
    steel = rgb('949995')
    for i in range(-46, 46):
        path, color = [], []
        # Each vertical wire traces a flattened helix. Its short turns interlock
        # with the neighbouring wire with 0.8 mm clearance at the narrowest point.
        for row in range(17):
            s = 1 if (i + row) % 2 else -1
            node = knot(i + (s > 0), row)
            c = steel * (.94 + .075 * sin(5*i + row) + .06 * sin(7*i - 3*row))
            if row < 2:
                c *= .84
            for k in (-1, 1):
                path.append(node + Vector((s*.0034, k*.0035, -s*k*.0046)))
                color.append(c * (.91 + .065*k*s))
        pipe(mesh, path, [.0024] * len(path), color, 4)
    return mesh


def fence():
    mesh = Mesh('Frame', 'Zinc · cold rolled', .46, .61)
    steel, pale, dark = map(rgb, ('959d9e', 'b8bdbb', '606762'))
    # Continuous rails start and end under the cap collars.
    line(mesh, (-3, 1.42, -.021), (3, 1.42, -.021), .021, steel, 20)
    line(mesh, (-3, .089, -.009), (3, .089, -.009), .0033, dark, 6)
    for x in (-3, 0):
        def post(profile, count=14):
            pipe(mesh, [(x, y, -.045) for y, r, c in profile],
                 [r for y, r, c in profile], [c for y, r, c in profile], count, True)
        post([
            (-.052, .037, dark * .48), (.102, .037, dark),
            (.145, .037, steel * .85), (.56, .037, steel * .96),
            (1.305, .037, steel), (1.383, .037, dark),
        ], 20)
        post([
            (1.373, .039, dark), (1.38, .044, pale), (1.442, .044, steel),
            (1.446, .047, dark), (1.453, .047, pale), (1.464, .035, steel),
            (1.471, .015, pale),
        ], 20)
        # Pressed sleeve over the end of each top rail.
        pipe(mesh, [(x + a, 1.42, -.021) for a in (-.066, -.062, .062, .066)],
             [.022, .025, .025, .022], [dark, pale, steel, dark], 14)
        for y in (.17, .73, 1.29):
            post([(y-.016, .038, dark), (y-.013, .041, steel),
                  (y+.013, .041, pale), (y+.016, .038, dark)])
            line(mesh, (x, y, -.016), (x, y, .007), .0145, dark, 10, True)
            line(mesh, (x, y, .007), (x, y, .012), .009, pale, 6, True, True)
            line(mesh, (x, y, .012), (x, y, .015), .004, steel, 8, True)
    # Narrow saddles hold the top diamonds against the continuous rail.
    for i in range(-44, 46, 4):
        x, y, z = knot(i, 16)
        path = [(x-.006, y-.009, z-.008), (x-.005, y, z+.007),
                (x, 1.426, .002), (x, 1.444, -.017), (x, 1.435, -.039),
                (x+.004, y+.003, z-.01)]
        pipe(mesh, path, [.0019]*6, [dark, steel, pale, pale, steel, dark], 4)
    return mesh
