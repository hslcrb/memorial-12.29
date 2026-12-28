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
        # Sub-millimetre grid suppresses insignificant low bits in the web asset.
        grid = 65536 if self.name in ('Wire','Frame') else 16384
        self.verts.append(tuple(round(v*grid)/grid for v in (x, -z, y)))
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


COLUMNS = 62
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


def tile_image(name, rgba, raw=False, alpha=False):
    """Pack an in-memory material map without depending on local image files."""
    import numpy as np
    tex = bpy.data.images.new(name, rgba.shape[1], rgba.shape[0], alpha=alpha)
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
    albedo[:, :, :3] *= [1.96, 1.97, 1.97]
    pigment_texture(mesh, tile_image('Coast Sand 04 · dry shells', albedo))
    normal = tree.nodes.new('ShaderNodeTexImage')
    normal.location = (-760, -310)
    normal.image = tile_image('Coast Sand 04 · ripple', layer('nor_gl', 768), True)
    detail = tree.nodes.new('ShaderNodeNormalMap')
    detail.location = (-290, -330)
    detail.inputs['Strength'].default_value = .73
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
        grain += .061*large + .024*noise(7) + .024*noise(34)
        oxide = np.clip(noise(9) + .53*noise(40) - 1.54, 0, 1)
        tint = .022 - oxide * .127
        grain -= oxide*.105
    else:
        for freq, contrast in ((6, .035), (17, .04), (39, .036), (105, .04), (227, .06)):
            grain += noise(freq) * contrast
        veins = np.abs(noise(5) + noise(12)*.36 + noise(38)*.15)
        grain += noise(34)*.051 - .28 * np.exp(-veins*15)
        tint = .04 * noise(23) + .06 * noise(181)
    rgba = np.stack((grain-tint, grain, grain+tint, np.ones_like(grain)), axis=2)
    pigment_texture(mesh, tile_image('Spangle' if zinc else 'Shale', rgba))


def wheel_rut(x, z):
    """A strip of trampled earth. Slumping shoulders push sand to the sides."""
    u = x * tau / 6
    drift = .136*sin(u+.8) + .055*cos(3*u-1) + .033*sin(5*u+z*2.3)
    trail = abs(z - 1.77 + drift)
    trench = 1 - fade(.06, .28, abs(trail - .51))
    lip = 1 - fade(0, .21, abs(trail - .84))
    return (.006*lip - .014*trench) * (.75 + .25*sin(u*2+z))


def land(x, z):
    u = x * tau / 6
    dune = fade(3.7, 8.5, z)
    crest = .23 * sin(u) + .09 * cos(3*u+z) + .05*sin(5*u+z)
    verge = 1 - fade(.21, 1.02, z) + fade(2.98, 4.3, z)
    grit = sin(9*u+3.7*z)*sin(3*u-4.4*z) + .65 * cos(13*u-5*z)
    rolls = .014 * sin(2*u+z*2) + .025 * cos(u-z*2.2)
    salt = sin(27*u-8*z)*sin(14*u+21*z) + .5*cos(29*u+15*z)
    return (.004*grit + rolls*.54 - .026 + verge*(.016*grit+.026+rolls)
            + wheel_rut(x,z) + (.0031 + verge*.009)*salt
            + .008*sin(4.5*z) + dune * (2.22+crest) - .083 * fade(-.71, -1.2, z))


def earth_tint(x, z):
    u = x * tau / 6
    drift = .13 * sin(3*u+2*z) + .18*sin(u-z*3) + .075*cos(7*u-z*2)
    grass = 1-fade(.02, 1, z+drift) + fade(2.7, 4.01, z+drift)
    shade = .93 + .18*sin(u+z*3)*cos(3*u-2.7*z) + .07*sin(13*u+7*z)
    grass_tone = mix(rgb('947553'), rgb('827a4c'), .5 + drift)
    sand = mix(rgb('fff9ef'), rgb('dbc8b5'), .5+drift)
    # Local occlusion at the posts and down the vegetated bank.
    base = sqrt((((x+1.5) % 3) - 1.5)**2 + (z+.045)**2)
    shade *= .5 + .5 * fade(.07, .35, base)
    shade *= 1 - .24*fade(-.45, -1.3, z)
    # Two irregular worn paths and soft contact shade below the verge.
    shade *= 1 + 10*wheel_rut(x,z)
    shade *= 1 - .27*fade(.6,.19,abs(z-.07))
    return mix(sand, grass_tone, grass) * shade


def contact_shade(data, mesh):
    """Bake contact between vegetation, stones and soil into a second UV set."""
    import numpy as np
    width, height = 640, 1024
    ao = np.ones((height,width), dtype='f')
    density = width / 6

    def dab(x, z, a, b, strength):
        # The horizontal wrap also paints shadows across the seam.
        px, py = (x+3)*density, (z+1.4)*density
        rx, ry = a*density, b*density
        xx = np.arange(int(px-2*rx), int(px+2*rx)+1)
        yy = np.arange(max(0,int(py-2*ry)), min(height,int(py+2*ry)+1))
        weight = ((xx+.5-px)/rx)**2 + ((yy[:,None]+.5-py)/ry)**2
        window = yy[:,None], xx % width
        ao[window] = np.minimum(ao[window], 1 - strength*np.exp(-1.2*weight))

    for x, z, a, b, strength in mesh.contacts:
        dab(x, z, a, b, strength)
    for x in (-3,0):
        dab(x, -.045, .22, .22, .81)
    # Faint toe and heel depressions survive in two short strips of compacted sand.
    rng = Random(91)
    for x0,z0,n in ((-2.43,1.77,4),(1.03,1.31,3)):
        for j in range(n):
            foot = (-1)**j
            x, z = x0+.58*j+rng.uniform(-.07,.07), z0+.09*foot-.044*j
            dab(x, z, .102, .055, rng.uniform(.11,.28))
            dab(x-.13, z-.027*foot, .053, .045, rng.uniform(.09,.21))
    channel = data.uv_layers.new(name='Contact')
    for loop in data.loops:
        x, y, z = data.vertices[loop.vertex_index].co
        channel.data[loop.index].uv = ((x+3)/6, max(.004, (1.4-y)/9.6))
    data.uv_layers.active_index = 0
    tree = mesh.mat.node_tree
    uv = tree.nodes.new('ShaderNodeUVMap')
    uv.uv_map = channel.name
    uv.location = (-1010,-1020)
    shade = tree.nodes.new('ShaderNodeTexImage')
    shade.location = (-760,-1020)
    rgba = np.stack((ao,ao,ao,np.ones_like(ao)), axis=2)
    shade.image = tile_image('Verge · ambient occlusion', rgba, True)
    tree.links.new(uv.outputs[0], shade.inputs['Vector'])
    output = tree.nodes.new('ShaderNodeGroup')
    output.location = (-335,-1020)
    output.node_tree = bpy.data.node_groups.new('glTF Material Output', 'ShaderNodeTree')
    output.node_tree.interface.new_socket(name='Occlusion', in_out='INPUT',
                                          socket_type='NodeSocketFloat')
    tree.links.new(shade.outputs['Color'], output.inputs['Occlusion'])


def ground():
    from mathutils.bvhtree import BVHTree
    mesh = Mesh('Ground', 'Shore · sand & shell', .94)
    gravel_material(mesh)
    # Rows progress from the submerged foot of the cliff to the dune crest.
    coast = (-4.28, -3.18, -2.71, -2.51, -2.06, -1.88, -1.28, -.96, -.47, -.25)
    inland = (-1.17, -.94, -.61, -.29, -.13, .02, .17, .33, .49, .61, .73, .86,
              1.0, 1.14, 1.29, 1.43, 1.57, 1.72, 1.86, 2.01, 2.15, 2.31, 2.46, 2.61,
              2.78, 2.97, 3.12, 3.29, 3.47, 3.64, 3.83, 4.23, 4.7, 5.17, 5.7,
              6.3, 6.86, 7.44, 8.15)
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
            row.append(mesh.point((x, y, z), color, ((x+3)/2 + .015*sin(2*u + z*1.1), (z+y*.91)/2 + .022*cos(u*2))))
            if i and prev:
                mesh.tri(prev[i-1], row[i-1], row[i])
                mesh.tri(prev[i-1], row[i], prev[i])
        prev = row
    surface = BVHTree.FromPolygons(mesh.verts, mesh.tris, all_triangles=True)
    def height(x,z):
        point = surface.ray_cast(Vector(((x+3)%6-3,-z,4)),Vector((0,0,-1)))[0]
        return point.z if point else land(x,z)
    mesh.height = height
    mesh.contacts = []
    return mesh


def stones(bank):
    mesh = Mesh('Rocks', 'Shale & cast concrete', .88)
    mineral_texture(mesh)
    rng = Random(101)
    r, pick = rng.uniform, rng.choice
    shale = [rgb(s) for s in ('766854', '827767', '565656', '706c61', 'a08d6f', '5c5754')]
    chalk = [rgb(s) for s in ('b9ae98', 'b2a690', 'f3e6c7', '918579')]

    def crag(x, y, z, w, h, d, color, n=6, detail=True):
        if z > -1.2:
            bank.contacts.append((x,z,w*1.5,d*1.5,.81))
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
    # Runoff sorts the gravel. A scattered fan of small splinters settles
    # around a larger parent stone, with fewer pieces on the walking line.
    for i in range(73):
        x, z = r(-3,3), r(-.89,5.32)
        path = .87 < z < 3.12
        w = r(.009,.035) if path else r(.028,.112)
        palette = pick((shale,shale,chalk))
        for j in range(rng.randint(1,4 if path else 8)):
            px, pz = x, z
            span = w
            if j:
                px, pz = x+r(-.24,.24), z+r(-.13,.13)
                span = min(.038, w*r(.16,.68))
            crag(px,bank.height(px,pz)-.081*span,pz,span,span*r(.36,.93),
                 span*r(.44,.9),pick(palette),n=4 if j else 6,detail=False)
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


def panicle_material(mesh):
    """Draw seed branches in a cutout atlas. The first quarter holds a culm."""
    import numpy as np
    rng = Random(419)
    r = rng.uniform
    size, width = 512, 128
    ink = np.zeros((size, size), dtype='f')
    pigment = np.ones_like(ink)
    ink[:, :width] = 1
    x = np.arange(width)/width
    pigment[:, :width] = (.81 + .09*np.sin(x*126) + .19*np.cos(x*8)
                           + .19*np.exp(-((x-.5)*18)**2))

    def mark(x, y, dx, dy, radius, shine, curl=0):
        # A tapered fibre with a small parabolic bow, independent of resolution.
        y0, y1 = max(0,int(y)), min(size,int(y+dy))
        ys = np.arange(y0, y1)
        if not len(ys):
            return
        t = np.clip((ys+.5-y)/dy, 0, 1)
        mid = x + t*dx + curl*t*(1-t)
        xs = np.arange(max(0,int(mid.min()-radius-1)),
                       min(size,int(mid.max()+radius+2)))
        weight = np.clip(radius*(1-.79*t[:,None]) + .55 -
                         np.abs(xs[None,:]+.5-mid[:,None]), 0, 1)
        rect = (ys[:,None], xs)
        ink[rect] = np.maximum(ink[rect], weight)
        pigment[rect] = mix(pigment[rect], shine, weight)

    for strip in (1, 2, 3):
        center = width*(strip+.5)
        mark(center, 0, 0, 473, 3.6, .49)
        for i in range(48):
            direction = (-1)**i
            y = i*r(5,6) + 12
            dx = direction * r(10,31)
            dy = r(49,106) + .42*i
            mark(center, y, dx, dy, 2.5, r(.55,.9))
            for j in range(6):
                t = r(.14,.84)
                reach = direction * r(-7,24)
                mark(center+t*dx, y+t*dy, reach, r(43,116),
                     r(.44,1.84), r(.65,1.2), r(-8,12))
    atlas = np.stack([pigment,pigment,pigment,ink], axis=2)
    tex = tile_image('Glumes and awns', atlas, alpha=True)
    pigment_texture(mesh, tex)
    tree = mesh.mat.node_tree
    threshold = tree.nodes.new('ShaderNodeMath')
    threshold.operation = 'GREATER_THAN'
    threshold.inputs[1].default_value = .32
    threshold.location = (-320,-140)
    image = next(n for n in tree.nodes if n.type == 'TEX_IMAGE')
    tree.links.new(image.outputs['Alpha'],threshold.inputs[0])
    tree.links.new(threshold.outputs[0],tree.nodes.get('Principled BSDF').inputs['Alpha'])


def meadow(bank):
    """Late winter Miscanthus, bent leaves and opening silver panicles."""
    grass = Mesh('Grass', 'Straw · winter growth', .86, double=True)
    reeds = Mesh('Reeds', 'Winter reeds · seed heads', .94, double=True)
    panicle_material(reeds)
    reeds.culms = reeds.sprays = 0
    rng = Random(732)
    r, pick = rng.uniform, rng.choice
    gold = [rgb(s) for s in ('826539', '8d834e', 'b4935e', '95764e', '727044', '765f41', '64563e')]
    straw = [rgb(s) for s in ('b28e58', 'c8ac7e', 'aa8a51', 'd6b787', 'af8554', '997c58')]
    silver = [rgb(s) for s in ('fdeed2', 'e1c395', 'f3e8d4', 'c3a47c', 'e0cab0', 'b1926a')]
    for m in (grass, reeds):
        m.bend, m.shoot = [], []
        m.phase = 0

    def sheet(mesh, samples, across, before, after, strip=0):
        """(position, width, colour, compliance) along a blade or rachis."""
        last = None
        for point, width, color, t in samples:
            def corner(p, u):
                uv = ((strip+u)*.25, t) if mesh is reeds else None
                mesh.shoot.append(mesh.phase)
                return mesh.point(p, color, uv)
            right = across * width * .5
            left = corner(point - right, .042 if width else .5)
            mesh.bend.append(mix(before, after, t))
            if last:
                mesh.tri(last[0], last[1], left)
            if width > 0:
                tip = corner(point + right, .958)
                mesh.bend.append(mix(before, after, t))
                if last:
                    mesh.tri(last[1], tip, left)
                last = left, tip

    def tuft(origin, height, blades):
        grass.phase = r(0,1)
        palette = pick(gold)
        radius = .085+.2*height
        bank.contacts.append((origin.x, origin.z, radius, radius*.79, .62))
        for blade in range(blades):
            a = r(0, tau)
            tilt = SIDE*cos(a) + FRONT*sin(a)
            across = FRONT*cos(a) - SIDE*sin(a)
            base = origin + tilt * height * r(0,.27)
            base.y = bank.height(base.x,base.z) - .032
            h = height*r(.52,1.29)
            w = min(.016,h*r(.024,.063)) + .0016
            lean = r(.12,1.19)
            gust = r(.05,.39)
            color = mix(palette, pick(straw), r(.04,.87)) * r(.66, 1.16)
            parts = []
            for t, width, lum in ((0,.85,.24),(.39,1,.77),(.72,.55,1.13),(1,0,1.42)):
                sweep = (gust*SIDE+lean*tilt) * (t**1.72)
                arch = t - (lean*t)**2 * .64
                parts.append((base+h*(sweep+arch*UP), width*w, color*lum, t))
            if blade % 2:
                del parts[1]
            sheet(grass, parts, across, 0, min(.62,height))

    def plume(base, h):
        # A gently arced culm, with leaves swept past the centre of the clump.
        reeds.phase = r(0,1)
        reeds.culms += 1
        wind = SIDE*r(-.16,.39) + FRONT*r(-.23,.21)
        stem = pick(straw)
        def axis(t):
            return base + h * (UP*t + wind*t*t)
        def side(a):
            return FRONT*cos(a) + SIDE*sin(a)
        centers = [(axis(t), (.008+h*.002)*(1-t*.63), stem*lum, t)
                   for t, lum in ((0,.23),(.36,.78),(.64,1.15),(.85,1.3),(1,1.48))]
        stem_angle = r(.22,1.46)
        sheet(reeds, centers, side(stem_angle), 0, h)
        # A reed seen edge-on used to lose its stem against the bright sky.
        # Give its exposed section a perpendicular face with identical wind.
        sheet(reeds, centers[2:], side(stem_angle+pi*.5), 0, h)
        for i in range(rng.randint(3,5)):
            angle = r(.13,2.86) + pi*i
            start = r(.07,.17) + i*.139
            length = h*r(.31,.53)*(1-start*.45)
            tilt = side(angle)*r(.46,.93) + SIDE*.32
            parts = []
            droop, width = r(.7,1.49), r(.009,.021)
            for t, w, lum in ((0,.4,.62),(.24,1,1),(.51,.71,1.1),(.78,.33,1.17),(1,0,1.22)):
                leaf = axis(start)+length*(tilt*t + UP*(t-droop*t*t))
                parts.append((leaf,width*w,stem*lum,t))
            sheet(reeds, parts, side(angle+1.1), start*h, start*h+length*.88)
        # Bent panicles carry loose branchlets. Sparse, spent culms keep
        # their stem and leaves after losing the white seeds.
        if r(0,1) < .085:
            return
        reeds.sprays += 1
        pale = pick(silver)
        reach = r(.117,.243) * h**.41
        sweep = SIDE*r(.12,.66) + FRONT*r(-.19,.23)
        sag = r(.22,.72)
        count = rng.randint(10, 16)
        for j in range(count):
            a = j * 2.4 + r(-.23,.23)
            k = j/count
            start = 1 - (.15 - k*.15) / max(.82,h)
            root = axis(start)
            length = reach * r(.56,1.08)
            wing = side(a) * (.51 - k*.35)
            spine = UP*(1.12-k*.22) + 2*wind
            width = r(.023,.052) * (1-.15*k)
            silk = pale*r(.78,1.12)
            parts = []
            for t, w, c in ((0,.27,stem*.88),(.39,1,silk*.84),(.71,.76,silk),(1,.14,silk*1.04)):
                branch = (spine + wing)*t + (sweep - sag*UP)*t*t
                parts.append((root + length*branch, width*w, c, t))
            sheet(reeds, parts, side(a+1.4), start*h, start*h+length, rng.randint(1,3))

    # Bent stems rise in small families. The tallest sprays are on the seaward
    # side. The path has sparser, shorter ones below the hanging ribbons.
    stands = [
        (-2.52,.37,.61,4), (-1.72,.29,.83,5), (-.79,.42,.71,3),
        (.38,.23,.62,3), (1.17,.36,.67,4), (1.93,.445,.88,7), (2.52,.28,.59,2),
        (-2.77,-.54,1.21,5), (-1.83,-.82,1.38,5), (-.62,-.62,.96,5),
        (.41,-.56,1.08,5), (1.27,-.78,1.22,4), (2.11,-.53,1.41,6),
        (2.8,-.83,.98,3),
    ]
    for j in range(11):
        stands.append((r(-3,3), r(3.86,5.31), r(.78,1.42), rng.randint(3,5)))
    for j in range(5):
        stands.append((r(-3,3),r(5.4,7.8),r(.71,1.07),rng.randint(2,3)))
    for x,z,h,n in stands:
        tuft(Vector((x,0,z)),h*.64,14)
        for j in range(n):
            px, pz = x+r(-.15,.15),z+r(-.077,.077)
            base = Vector((px,bank.height(px,pz)-.035,pz))
            plume(base,h*r(.76,1.17))

    for count, z0, z1, low, high in (
        (55, -1.05, -.25, .21, .54),
        (44, .13, .45, .16, .42),
        (81, 3.76, 7.96, .47, .99),
    ):
        for i in range(count):
            x, z = r(-3,3), r(z0,z1)
            u = x * tau / 6
            patch = .5+.26*sin(3*u+z)+.24*cos(5*u-z*2.7)
            height = mix(low, high, patch) * r(.69,1.13)
            tuft(Vector((x,0,z)), height, rng.randint(8,15))
    # Short, single-triangle shoots fill gaps under the longer leaves.
    for i in range(279):
        z = r(3.97,7.97) if i < 196 else r(-1.0,-.19)
        x = r(-3,3)
        grass.phase = r(0,1)
        height = r(.18,.51) if i < 196 else r(.09,.31)
        clump = Vector((x,0,z))
        for j in range(10):
            a = r(0,tau)
            side = FRONT*cos(a) - SIDE*sin(a)
            offset = SIDE*cos(a) + FRONT*sin(a)
            base = clump + offset*r(0,.15)
            base.y = bank.height(base.x,base.z) - .032
            tip = base + (UP*r(.72,1.41) + offset*r(.11,.72) + SIDE*.4)*height
            sheet(grass, [(base,r(.012,.029),pick(gold)*.35,0),
                          (tip,0,pick(straw)*1.21,1)], side, 0, height)
    # Short bent shoots blur the edge of the road. Some lie flat after being
    # stepped on, and the densest swath follows a hollow instead of the rail.
    for j in range(72):
        x = r(-3,3)
        hollow = .5 + .24*sin(x*tau/3) - .26*cos(x*tau/2)
        z = r(.32, .53 + .37*hollow) if j < 42 else r(3.47-.48*hollow, 4.12)
        height = r(.055,.23) * (.61+.64*hollow)
        tuft(Vector((x,0,z)), height, rng.randint(6,11))

    # Broken straw collects in sheltered pockets. Sample the actual triangulated
    # surface at both ends of each piece instead of floating above a mean plane.
    grass.phase = 0
    litter = 0
    fallen = [rgb(s) for s in ('9b6c42', '705534', '625344', '866f52', 'd3b67e', 'baa178')]
    for j in range(51):
        x = r(-3,3)
        if j < 24:
            z = r(.32,.89)
        elif j < 44:
            z = r(2.84,3.96)
        else:
            z = r(.97,2.78)
        for i in range(rng.randint(4,12)):
            litter += 1
            angle = r(-.96,.96) if i % 3 else r(0,tau)
            tilt = SIDE*cos(angle) + FRONT*sin(angle)
            across = FRONT*cos(angle) - SIDE*sin(angle)
            length = r(.043,.31)
            thickness = r(.003,.011) if i % 5 else r(.014,.031)
            start = Vector((x+r(-.26,.26),0,z+r(-.19,.19)))
            color = pick(fallen)
            bend, arch = r(-.18,.18)*length, r(.002,.02)
            steps = []
            for t, w, light in ((0,.64,.54),(.34,1,1.04),(.69,.78,.8),(1,0,.72)):
                point = start + tilt*(length*t) + across*(bend*4*t*(1-t))
                point.y = bank.height(point.x,point.z)+.002+arch*4*t*(1-t)
                steps.append((point, thickness*w, color*light, t))
                if 0 < t < 1:
                    bank.contacts.append((point.x,point.z,.036,.019,.42))
            sheet(grass, steps, across, 0, 0)

    print(f'{reeds.culms} culms, {reeds.sprays} panicles, {litter} fragments')
    return grass, reeds


def build():
    bpy.ops.wm.read_factory_settings(use_empty=True)
    bpy.context.preferences.filepaths.save_version = 0
    bank = ground()
    meshes = (weave(), fence(), bank, stones(bank), *meadow(bank))
    for m in meshes:
        obj = m.finish()
        data = obj.data
        if hasattr(m, 'bend'):
            assert len(m.bend) == len(m.verts)
            weight = data.attributes.new('_bend', 'FLOAT', 'POINT')
            weight.data.foreach_set('value', [round(v*4096)/4096 for v in m.bend])
            assert len(m.shoot) == len(m.verts)
            phases = [round(v*65536)/65536 for v in m.shoot]
            if m.name == 'Reeds':
                assert len(set(phases)) == m.culms
            # A facet crossing two phases would tear in a gust.
            assert all(phases[a] == phases[b] == phases[c] for a,b,c in m.tris)
            shoot = data.attributes.new('_shoot', 'FLOAT', 'POINT')
            shoot.data.foreach_set('value', phases)
        if m.name == 'Frame':
            layer = data.uv_layers.new(name='Hot-dip zinc')
            for poly in data.polygons:
                axis = max(range(3), key=lambda i: abs(poly.normal[i]))
                for i in poly.loop_indices:
                    x, y, z = data.vertices[data.loops[i].vertex_index].co
                    u, v = ((y,z),(x,z),(x,y))[axis]
                    layer.data[i].uv = 3.74*u + 1.46*v, 3.74*v - 1.46*u
        if m.name == 'Rocks':
            weathered_normals(data, m.footing_faces)
        if m.name == 'Ground':
            contact_shade(data,m)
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
    assert total <= 68_000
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
