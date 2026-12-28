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


COLUMNS = 48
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
    steel = rgb('abb5b6')
    aged = rgb('8e6249')
    for i in range(-46, 46):
        path, color = [], []
        # Each vertical wire traces a flattened helix. Its short turns interlock
        # with its neighbour while keeping the two strands separate.
        for row in range(17):
            s = 1 if (i + row) % 2 else -1
            node = knot(i + (s > 0), row)
            oxide = fade(.72, .98, cos(i*1.3-row*.41) * sin(i*.44+row*1.75))
            c = mix(steel, aged, oxide*.69) * (.95 + .13*sin(5*i + row) + .09*sin(7*i - 3*row))
            if row < 2:
                c *= .84
            for k in (-1, 1):
                path.append(node + Vector((s*.0034, k*.0035, -s*k*.0046)))
                color.append(c * (.91 + .065*k*s))
        pipe(mesh, path, [.0024] * len(path), color, 4)
    return mesh


def fence():
    mesh = Mesh('Frame', 'Zinc · cold rolled', .46, .61)
    mineral_texture(mesh, zinc=True)
    steel, pale, dark = map(rgb, ('b1bec3', 'd8e0e1', '676e70'))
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


def pigment_texture(mesh, tex):
    tree = mesh.mat.node_tree
    shader = tree.nodes.get('Principled BSDF')
    mesh.paint.location = -720, -90
    image = tree.nodes.new('ShaderNodeTexImage')
    image.image = tex
    image.location = -760, 250
    multiply = tree.nodes.new('ShaderNodeMix')
    multiply.data_type = 'RGBA'
    multiply.blend_type = 'MULTIPLY'
    multiply.location = -330, 180
    multiply.inputs[0].default_value = 1
    tree.links.new(image.outputs['Color'], multiply.inputs[6])
    tree.links.new(mesh.paint.outputs[0], multiply.inputs[7])
    tree.links.new(multiply.outputs[2], shader.inputs['Base Color'])


def tile_image(name, rgba, raw=False):
    """Pack an in-memory material map without depending on local image files."""
    import numpy as np
    tex = bpy.data.images.new(name, rgba.shape[1], rgba.shape[0], alpha=False)
    if raw:
        tex.colorspace_settings.name = 'Non-Color'
    tex.pixels.foreach_set(np.clip(rgba, 0, 1).astype('f').ravel())
    tex.pack()
    return tex


def gravel_material(mesh):
    """CC0 Poly Haven Coast Sand 04. See coast.md for provenance."""
    import numpy as np
    from subprocess import run
    cache = ROOT / '.cache'
    cache.mkdir(exist_ok=True)
    tree = mesh.mat.node_tree
    shader = tree.nodes.get('Principled BSDF')

    def layer(role, size):
        filename = f'coast_sand_04_{role}_1k.jpg'
        target = cache / filename
        if not target.exists():
            url = 'https://dl.polyhaven.org/file/ph-assets/Textures/jpg/1k/coast_sand_04/' + filename
            run(['curl', '-fsSL', '--retry', '2', url, '-o', str(target)], check=True)
        original = bpy.data.images.load(str(target))
        if role != 'diff':
            original.colorspace_settings.name = 'Non-Color'
        if size < original.size[0]:
            original.scale(size, size)
        data = np.empty(size * size * 4, dtype='f')
        original.pixels.foreach_get(data)
        bpy.data.images.remove(original)
        return data.reshape((size, size, 4))

    # Lift the dry shore's albedo before baking it into the vertex-painted bank.
    albedo = layer('diff', 1024)
    albedo[:, :, :3] *= [2.12, 2.24, 2.38]
    pigment_texture(mesh, tile_image('Coast Sand 04 · dry shells', albedo))
    normal = tree.nodes.new('ShaderNodeTexImage')
    normal.location = (-760, -310)
    normal.image = tile_image('Coast Sand 04 · ripple', layer('nor_gl', 768), True)
    detail = tree.nodes.new('ShaderNodeNormalMap')
    detail.location = (-290, -330)
    detail.inputs['Strength'].default_value = .85
    tree.links.new(normal.outputs[0], detail.inputs['Color'])
    tree.links.new(detail.outputs[0], shader.inputs['Normal'])
    rough = tree.nodes.new('ShaderNodeTexImage')
    rough.location = (-760, -685)
    rough.image = tile_image('Coast Sand 04 · roughness', layer('rough', 384), True)
    tree.links.new(rough.outputs[0], shader.inputs['Roughness'])


def mineral_texture(mesh, zinc=False):
    """White zinc crystals over steel, or thin dark veins on stone."""
    import numpy as np
    n = 256 if zinc else 384
    rng = np.random.default_rng(1229)
    grain = rng.normal(.85, .047, (n, n))

    def noise(freq):
        cell = np.arange(n) * freq / n
        v = (cell % 1)[None, :]
        v = v*v*(3 - 2*v)
        a = np.floor(cell).astype(int)
        b = (a + 1) % freq
        field = rng.normal(size=(freq, freq))
        row = mix(field[:, a], field[:, b], v)
        return mix(row[a, :], row[b, :], v.T)

    if zinc:
        # Nearest crystal centre supplies each spangle's tint.
        y, x = np.mgrid[0:n, 0:n] * 32/n
        nx, ny = x.astype(int), y.astype(int)
        cells = rng.normal(size=(32,32))
        centers = rng.uniform(.05, .95, size=(32,32,2))
        best = 10
        large = 0
        for i in (-1,0,1):
            for j in (-1,0,1):
                a, b = (nx+i)%32, (ny+j)%32
                dist = (nx+i-x+centers[a,b,0])**2 + (ny+j-y+centers[a,b,1])**2
                large = np.where(dist < best, cells[a,b], large)
                best = np.minimum(best, dist)
        grain += .111*large + .044*noise(7) + .035*noise(34)
        oxide = np.clip(noise(9) + .53*noise(40) - 1.54, 0, 1)
        tint = .023 - oxide * .20
        grain -= oxide*.18
    else:
        for freq, contrast in ((6, .035), (17, .04), (39, .036), (105, .04), (227, .06)):
            grain += noise(freq) * contrast
        veins = np.abs(noise(5) + noise(12)*.36 + noise(38)*.15)
        grain += noise(34)*.051 - .28 * np.exp(-veins*15)
        tint = .04 * noise(23) + .06 * noise(181)
    rgba = np.stack((grain-tint, grain, grain+tint, np.ones_like(grain)), axis=2)
    pigment_texture(mesh, tile_image('Spangle' if zinc else 'Shale', rgba))


def land(x, z):
    u = x * tau / 6
    dune = fade(3.7, 8.5, z)
    crest = .23 * sin(u) + .09 * cos(3*u+z) + .05*sin(5*u+z)
    verge = 1 - fade(.21, 1.02, z) + fade(2.98, 4.3, z)
    grit = sin(9*u+3.7*z)*sin(3*u-4.4*z) + .65 * cos(13*u-5*z)
    rolls = .014 * sin(2*u+z*2) + .025 * cos(u-z*2.2)
    return (.003*grit + rolls*.62 - .026 + verge*(.018*grit+.026+rolls)
            + .021*sin(4.5*z) + dune * (2.22+crest) - .083 * fade(-.71, -1.2, z))


def earth_tint(x, z):
    u = x * tau / 6
    drift = .13 * sin(3*u+2*z) + .18*sin(u-z*3) + .075*cos(7*u-z*2)
    grass = 1-fade(.02, 1, z+drift) + fade(2.7, 4.01, z+drift)
    shade = .93 + .18*sin(u+z*3)*cos(3*u-2.7*z) + .07*sin(13*u+7*z)
    grass_tone = mix(rgb('ac875b'), rgb('8e804e'), .5 + drift)
    sand = mix(rgb('fff9ef'), rgb('dbc8b5'), .5+drift)
    # Local occlusion at the posts and down the vegetated bank.
    base = sqrt((((x+1.5) % 3) - 1.5)**2 + (z+.045)**2)
    shade *= .5 + .5 * fade(.07, .35, base)
    shade *= 1 - .24*fade(-.45, -1.3, z)
    # Two irregular worn paths and soft contact shade below the verge.
    track = z + .17*sin(2*u) + .1*cos(3*u)
    shade *= 1 - .14*fade(.45,.02,abs(track-1.15)) - .09*fade(.35,.02,abs(track-2.65))
    shade *= 1 - .27*fade(.6,.19,abs(z-.07))
    return mix(sand, grass_tone, grass) * shade


def ground():
    mesh = Mesh('Ground', 'Shore · sand & shell', .94)
    gravel_material(mesh)
    # Rows progress from the submerged foot of the cliff to the dune crest.
    coast = (-4.28, -3.18, -2.71, -2.51, -2.06, -1.88, -1.28, -.96, -.47, -.25)
    inland = (-1.17, -.94, -.61, -.29, -.13, .02, .17, .33, .52, .78, 1.1, 1.57,
              2.15, 2.72, 3.12, 3.47, 3.83, 4.23, 4.7, 5.17, 5.7, 6.3, 6.86, 7.44, 8.15)
    prev = []
    count = COLUMNS
    # Local variation is periodic in x, including the road's outer columns.
    for j in range(len(coast) + len(inland)):
        row = []
        for i in range(count+1):
            u, x = (i % count)*tau/count, (i-count/2)*6/count
            x += .026 * sin(u*11) * cos(j*5)
            irregular = .072*cos(u*4) + .056*sin(u*9) + .035*cos(u*19)
            if j < len(coast):
                depth = coast[j]
                y = depth + (.065*sin(3*u+depth) + .033*cos(7*u-j)) * fade(-2.7, -1.4, depth)
                shelf = .07*sin(2*u-depth*1.3) + .064*cos(u*14+j*2)
                z = -1.29 + .197 * depth + irregular + shelf
                color = mix(rgb('454646'), rgb('8b7c6a'), fade(-2.72, -2.18, depth))
                color *= .96 + .22*sin(7*u+j) + .18*cos(u*17) + shelf
            else:
                z0 = inland[j-len(coast)]
                z = z0 + irregular * fade(-.55, -1.18, z0) + .024*cos(u*9+j*3)
                y, color = land(x, z), earth_tint(x, z)
            row.append(mesh.point((x, y, z), color, ((x+3)/3 + .045*sin(2*u + z*1.1), (z+y*.91)/3 + .06*cos(u*2))))
            if i and prev:
                mesh.tri(prev[i-1], row[i-1], row[i])
                mesh.tri(prev[i-1], row[i], prev[i])
        prev = row
    return mesh


def stones():
    mesh = Mesh('Rocks', 'Shale & cast concrete', .88)
    mineral_texture(mesh)
    rng = Random(101)
    r, pick = rng.uniform, rng.choice
    shale = [rgb(s) for s in ('766854', '827767', '565656', '706c61', 'a08d6f', '5c5754')]
    chalk = [rgb(s) for s in ('b9ae98', 'b2a690', 'f3e6c7', '918579')]

    def crag(x, y, z, w, h, d, color, n=6, detail=True):
        theta = r(0, tau)
        bend_x, bend_z = r(-.33, .33), r(-.2, .2)
        pts = []
        for j in range(n):
            a = -tau * (j + r(-.14,.14)) / n
            pts.append((r(.72, 1.15)*cos(a), r(.72, 1.15)*sin(a)))
        rings = ((-.52, .8), (.39, 1), (.87, .62)) if detail else ((-.43, 1), (.74, .48))
        prev = []
        for t, radius in rings:
            ring = []
            for u, v in pts:
                dx = w*(u*radius + bend_x*t + r(-.065, .065))
                dz = d*(v*radius + bend_z*t + r(-.065, .065))
                top = y+h*(t-.21*u+.17*v+r(-.17, .17))
                lum = (.48+.52*fade(-.23,.9,t))*r(.82,1.2)
                lum *= .52+.48*fade(-2.72,-2.32,top)
                ring.append(mesh.point((x+cos(theta)*dx-sin(theta)*dz, top,
                                        z+sin(theta)*dx+cos(theta)*dz), color*lum*1.27))
            if prev:
                mesh.bridge(prev, ring, True)
            prev = ring
        for j in range(2,n):
            mesh.tri(ring[0], ring[j-1], ring[j], True)

    # Chipped concrete footings. The bevel catches the sun just above grade.
    silhouette = ((-.1,-.12),(-.12,-.094),(-.12,.097),(-.092,.12),
                  (.1,.12),(.12,.095),(.12,-.086),(.09,-.12))
    for x in (-3,0):
        prev = []
        for y, scale, tint in ((-.14, 1, '6e675d'), (.075, 1, 'adac9d'), (.085, .915, 'cdcabc')):
            ring = [mesh.point((x+u*scale, y, -.045+v*scale), rgb(tint)*r(.9,1.08))
                    for u, v in silhouette]
            if prev:
                mesh.bridge(prev, ring, True)
            prev = ring
        center = mesh.point((x,.085,-.045),rgb('767568'))
        for j in range(len(ring)):
            mesh.tri(center,ring[j-1],ring[j], True)
    mesh.footing_faces = len(mesh.tris)
    # Outcrops and loose rock are concentrated in faults near the cliff.
    for i in range(7):
        x, z = r(-3,3), r(-3.4,-1.32)
        height = r(.29, 1.29)
        for j in range(4):
            w = r(.2,.81)
            crag(x+r(-.47,.47), -2.89, z+r(-.54,.47), w, height*r(.52,1.35),
                 w*r(.53,1.64), pick(shale), 7)
    for i in range(22):
        x, z = r(-3,3), r(-1.13,-.63)
        w = r(.067,.38)
        crag(x,land(x,z)-.14,z,w,w*r(.51,1.13)+.11,w*r(.6,1.2),pick(shale))
    for i in range(130):
        x, z = r(-3,3), r(-.89,5.32)
        path = .48 < z < 3.67
        w = r(.008,.036) if path else r(.029,.147)
        crag(x,land(x,z)-.004,z,w,w*r(.36,.87),w*r(.46,1),
             pick(pick((shale,chalk))), n=5, detail=False)
    return mesh


def weathered_normals(data, footing_faces):
    # Blend corner and face normals to soften only the weathered rock edges.
    # For a given face, project grit along the dominant normal axis.
    uv = data.uv_layers.new(name='Mineral grain')
    normals = []
    for poly in data.polygons:
        face = poly.normal.copy()
        axis = max(range(3), key=lambda i: abs(face[i]))
        smooth = 0 if poly.index < footing_faces else .64
        poly.use_smooth = True
        for i in poly.loop_indices:
            vert = data.vertices[data.loops[i].vertex_index]
            uv.data[i].uv = (vert.co[(axis+1) % 3]*1.2, vert.co[(axis+2) % 3]*1.2)
            normals.append(mix(face, vert.normal, smooth).normalized())
    data.normals_split_custom_set(normals)


def meadow():
    """Late winter Miscanthus, bent leaves and opening silver panicles."""
    grass = Mesh('Grass', 'Straw · winter growth', .86, double=True)
    reeds = Mesh('Reeds', 'Miscanthus · seed heads', .76, double=True)
    rng = Random(732)
    r, pick = rng.uniform, rng.choice
    gold = [rgb(s) for s in ('977444', 'a3975c', 'b69659', 'ae935e', '847e4e', '917345')]
    straw = [rgb(s) for s in ('c4a05b', 'caa86f', 'b79556', 'd1af72', 'bf9459')]
    silver = [rgb(s) for s in ('f2dfbd', 'f0d6a5', 'fff1cd', 'eac989')]
    for m in (grass, reeds):
        m.bend = []

    def sheet(mesh, samples, across, before, after):
        """(position, width, colour, compliance) along a blade or rachis."""
        last = None
        for j, (point, width, color, t) in enumerate(samples):
            right = across * width * .5
            left = mesh.point(point - right, color)
            mesh.bend.append(mix(before, after, t))
            if last:
                mesh.tri(last[0], last[1], left)
            if width > 0:
                tip = mesh.point(point + right, color)
                mesh.bend.append(mix(before, after, t))
                if last:
                    mesh.tri(last[1], tip, left)
                last = left, tip

    def tuft(origin, height, blades):
        palette = pick(gold)
        for blade in range(blades):
            a = r(0, tau)
            tilt = SIDE*cos(a) + FRONT*sin(a)
            across = FRONT*cos(a) - SIDE*sin(a)
            base = origin + tilt * height * r(0,.27)
            base.y = land(base.x,base.z) - .05
            h = height*r(.52,1.29)
            w = min(.032,h*r(.045,.096)) + .002
            lean = r(.18,.91)
            gust = r(.16,.46)
            color = mix(palette, pick(straw), r(.04,.87)) * r(.66, 1.16)
            parts = []
            for t, width, lum in ((0,.85,.24),(.39,1,.77),(.72,.55,1.13),(1,0,1.42)):
                sweep = (gust*SIDE+lean*tilt) * (t**1.72)
                arch = t - (lean*t)**2 * .78
                parts.append((base+h*(sweep+arch*UP), width*w, color*lum, t))
            if blade % 2:
                del parts[1]
            sheet(grass, parts, across, 0, min(.62,height))

    def plume(origin, height):
        h = r(.68,1.25) * height
        wind = SIDE*r(.16,.44) + FRONT*r(-.23,.21)
        base = origin + SIDE*r(-.052,.052)
        stem_color = pick(straw)
        def axis(t):
            return base + (UP*t + wind*t*t)*h
        def side_vector(a):
            return FRONT*cos(a) + SIDE*sin(a)
        # Each three-segment culm tapers beneath the fan of seed-bearing branches.
        axis_width = .0064 + h*.0031
        centers = [(axis(t), axis_width*(1-t*.61), stem_color*lum, t)
                   for t, lum in ((0,.33),(.37,.82),(.69,1.12),(1,1.28))]
        sheet(reeds, centers, side_vector(r(.7,2.1)), 0, h)
        for i in range(3):
            angle = r(.8,2.1) + pi*i
            start = r(.06,.19) + i*.146
            length = h*r(.31,.61)*(1-start*.7)
            tilt = side_vector(angle)*r(.59,.98) + SIDE*.23
            parts = []
            for t, w, lum in ((0,.56,.67),(.34,1,.97),(.71,.52,1.08),(1,0,1.39)):
                leaf = axis(start)+length*(tilt*t + UP*(t-.91*t*t))
                parts.append((leaf,.029*w,stem_color*lum,t))
            sheet(reeds, parts, side_vector(angle+1.13), start*h, start*h+length*.92)
        # Individual side branches splay around the axis, then trail downwind.
        pale = pick(silver)
        reach = h*r(.18,.28)
        for j in range(16):
            azimuth = j * 2.4 + r(-.24,.24)
            k = j/16
            start = .862 + k*.14
            root = axis(start)
            length = reach * r(.63,1.1)
            wing = side_vector(azimuth) * (.55 - k*.46)
            spine = UP*(.9-k*.26) + 2*wind
            width = r(.008,.021)
            silk = pale*r(.74, 1.03)
            parts = []
            for t, w, c in ((0,.23,stem_color),(.35,1,silk*.86),(.72,.66,silk),(1,0,silk*1.2)):
                branch = spine*t + wing*t + SIDE*t*t*.3 - UP*t*t*(.45-k*.23)
                parts.append((root + length*branch, width*w, c, t))
            sheet(reeds, parts, side_vector(azimuth+1.4), start*h, start*h+length)

    # Keep the path walkable, and the water visible between clusters.
    for count, z0, z1, low, high, stems, tall in (
        (63, -1.05, -.31, .16, .48, 22, .75),
        (48, .13, .45, .12, .31, 6, .55),
        (106, 3.83, 7.91, .39, .98, 42, 1.03),
    ):
        for i in range(count):
            x, z = r(-3,3), r(z0,z1)
            u = x * tau / 6
            patch = .5+.26*sin(3*u+z)+.24*cos(5*u-z*2.7)
            height = mix(low, high, patch) * r(.69,1.13)
            base = Vector((x,land(x,z)-.042,z))
            tuft(base, height, rng.randint(8,15))
            if i < stems:
                plume(base, tall * (.63+.45*patch))
    # Short, single-triangle shoots fill gaps under the longer leaves.
    for i in range(334):
        z = r(3.97,7.97) if i < 249 else r(-1.0,-.19)
        x = r(-3,3)
        height = r(.18,.51) if i < 249 else r(.09,.31)
        clump = Vector((x,0,z))
        for j in range(10):
            a = r(0,tau)
            side = FRONT*cos(a) - SIDE*sin(a)
            offset = SIDE*cos(a) + FRONT*sin(a)
            base = clump + offset*r(0,.15)
            base.y = land(base.x,base.z) - .052
            tip = base + (UP*r(.72,1.41) + offset*r(.11,.72) + SIDE*.4)*height
            sheet(grass, [(base,r(.012,.029),pick(gold)*.35,0),
                          (tip,0,pick(straw)*1.21,1)], side, 0, height)
    return grass, reeds


def build():
    bpy.ops.wm.read_factory_settings(use_empty=True)
    bpy.context.preferences.filepaths.save_version = 0
    meshes = (weave(), fence(), ground(), stones(), *meadow())
    for m in meshes:
        obj = m.finish()
        data = obj.data
        if hasattr(m, 'bend'):
            assert len(m.bend) == len(m.verts)
            weight = data.attributes.new('_bend', 'FLOAT', 'POINT')
            weight.data.foreach_set('value', m.bend)
        if m.name == 'Frame':
            layer = data.uv_layers.new(name='Hot-dip zinc')
            for poly in data.polygons:
                axis = max(range(3), key=lambda i: abs(poly.normal[i]))
                for i in poly.loop_indices:
                    x, y, z = data.vertices[data.loops[i].vertex_index].co
                    layer.data[i].uv = ((y,z),(x,z),(x,y))[axis][0]*3.5, ((y,z),(x,z),(x,y))[axis][1]*3.5
        if m.name == 'Rocks':
            weathered_normals(data, m.footing_faces)
        if m.name == 'Ground':
            # Equal normals on both copies of a tile boundary prevent a light seam.
            normals = [v.normal.copy() for v in data.vertices]
            for i in range(0, len(normals), COLUMNS + 1):
                end = i + COLUMNS
                a, b = data.vertices[i].co, data.vertices[end].co
                assert (b - a - SIDE*6).length < 1e-6
                assert (Vector(m.colors[i]) - Vector(m.colors[end])).length < 1e-6
                normals[i] = normals[end] = (normals[i] + normals[end]).normalized()
            data.normals_split_custom_set_from_vertices(normals)
        assert min(p.area for p in data.polygons) > 1e-10, m.name
    total = sum(len(m.tris) for m in meshes)
    assert total <= 55_000
    # Opening the .blend shows a visitor-side view of the painted meshes.
    for area in bpy.context.screen.areas:
        if area.type == 'VIEW_3D':
            space = area.spaces.active
            space.shading.color_type = 'VERTEX'
            space.overlay.show_overlays = False
            space.region_3d.view_location = (0, 0, .72)
            space.region_3d.view_rotation = Vector((.45, 1, -.39)).to_track_quat('-Z', 'Y')
            space.region_3d.view_distance = 4.4
    print(f'{total} triangles per 6 m')
    bpy.ops.wm.save_as_mainfile(filepath=str(ROOT / 'art' / 'coast.blend'), compress=True)
    bpy.ops.export_scene.gltf(
        filepath=str(ROOT / 'public' / 'coast.glb'), export_format='GLB',
        export_yup=True, export_animations=False, export_attributes=True,
        export_image_format='JPEG', export_jpeg_quality=80,
    )


if __name__ == '__main__':
    build()
