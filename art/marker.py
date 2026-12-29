"""Build a single outdoor memorial marker, not part of the repeating coast.
Blender 4.3.2, metres. The visitor faces Blender +Y. The enamel face tips
back seven degrees, giving the top edge a little shelter from the weather.
"""
from math import radians, pi
from pathlib import Path

import bpy
import bmesh
from mathutils import Matrix, Vector

ROOT = Path(__file__).resolve().parents[1]
bpy.ops.wm.read_factory_settings(use_empty=True)
scene = bpy.context.scene
scene.unit_settings.system = 'METRIC'


def rgb(value):
    return tuple((int(value[i:i+2], 16)/255)**2.2 for i in (0, 2, 4))


def finish(name, roughness, metal, color=None):
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    m.use_backface_culling = True
    tree = m.node_tree
    bsdf = tree.nodes.get('Principled BSDF')
    bsdf.inputs['Metallic'].default_value = metal
    bsdf.inputs['Roughness'].default_value = roughness
    if color is not None:
        bsdf.inputs['Base Color'].default_value = (*rgb(color), 1)
    else:
        dye = tree.nodes.new('ShaderNodeVertexColor')
        dye.layer_name = 'Finish'
        dye.location = (-240, 220)
        tree.links.new(dye.outputs[0], bsdf.inputs['Base Color'])
    return m


class Parts:
    def __init__(self, name, roughness, metal):
        self.name = name
        self.verts, self.faces, self.colors = [], [], []
        self.mat = finish(name, roughness, metal)

    def add(self, shape, matrix, tint, shade=0):
        start = len(self.verts)
        shape.verts.index_update()
        for vert in shape.verts:
            p = matrix @ vert.co
            self.verts.append(p)
            k = 1 - shade * min(1, max(0, 1 - p.z/.23))
            self.colors.append(tuple(c*k for c in rgb(tint)))
        for face in shape.faces:
            self.faces.append(tuple(start+v.index for v in face.verts))
        shape.free()

    def box(self, size, center, tint, bevel=.002, frame=Matrix.Identity(4), shade=0):
        shape = bmesh.new()
        bmesh.ops.create_cube(shape, size=1)
        bmesh.ops.scale(shape, vec=Vector(size), verts=shape.verts[:])
        if bevel:
            bmesh.ops.bevel(shape, geom=shape.edges[:], offset=bevel,
                             segments=1, affect='EDGES', clamp_overlap=True)
        self.add(shape, frame @ Matrix.Translation(center), tint, shade)

    def stud(self, center, tint, frame):
        shape = bmesh.new()
        bmesh.ops.create_cone(shape, cap_ends=True, segments=12,
                              radius1=.012, radius2=.009, depth=.004)
        self.add(shape, frame @ Matrix.Translation(center)
                 @ Matrix.Rotation(pi/2, 4, 'X'), tint)

    def assemble(self):
        geo = bpy.data.meshes.new(self.name)
        geo.from_pydata(self.verts, [], self.faces)
        assert not geo.validate(), self.name
        colors = geo.color_attributes.new(name='Finish', type='BYTE_COLOR', domain='POINT')
        for entry, tint in zip(colors.data, self.colors):
            entry.color = (*tint, 1)
        geo.materials.append(self.mat)
        geo.update()
        scene.collection.objects.link(bpy.data.objects.new(self.name, geo))
        print(self.name, len(geo.loop_triangles), 'triangles')


stone = Parts('Footing', .91, .0)
steel = Parts('Bronze', .52, .49)

# The lower slab goes into the ground. A recessed expansion joint and a bolted
# base plate break the long, low silhouette against grass at the foot of the hill.
stone.box((1.135, .568, .235), (0, .021, .0075), '908579', .014, shade=.75)
stone.box((1.078, .507, .020), (0, .021, .124), 'c1b49c', .007, shade=.41)
steel.box((1.01, .434, .019), (0, .024, .144), '423833', .005)
steel.box((.936, .246, .448), (0, -.006, .375), '80715f', .009, shade=.52)
steel.box((.946, .253, .026), (0, -.006, .177), '493c33', .004)
steel.box((.944, .248, .011), (0, -.006, .203), 'a49276', .002)
steel.box((.943, .249, .005), (0, -.006, .513), '493c33', .001)
steel.box((.944, .252, .014), (0, -.006, .523), 'af997d', .003)
for x in (-.407, .407):
    for y in (-.157, .178):
        steel.stud((0, 0, 0), '9c886c', Matrix.Translation((x, y, .155))
                   @ Matrix.Rotation(-pi/2, 4, 'X'))

# Work in the coordinates of the inclined panel. Its front is Y=0.
panel = Matrix.Translation((0, 0, 1.205)) @ Matrix.Rotation(-radians(7), 4, 'X')
steel.box((1.010, .126, 1.253), (0, .074, 0), '695749', .009, panel)
steel.box((.984, .016, 1.219), (0, .010, 0), '292725', .005, panel)
steel.box((1.043, .176, .040), (0, .067, .630), 'b09c83', .004, panel)
steel.box((1.023, .157, .008), (0, .068, .604), '443831', .001, panel)
steel.box((1.027, .159, .026), (0, .068, -.615), '806c56', .004, panel)
for x in (-.478, .478):
    steel.box((.014, .013, 1.197), (x, -.004, 0), 'af997b', .002, panel)
for z in (-.594, .594):
    steel.box((.944, .013, .011), (0, -.004, z), 'ab9677', .002, panel)
for x in (-.438, .438):
    for z in (-.555, .555):
        steel.stud((x, -.002, z), '94826b', panel)
        steel.box((.011, .001, .00125), (x, -.0041, z), '30251e', 0, panel)
stone.assemble()
steel.assemble()

# A separate full-bleed face receives the readable, localised texture in the web
# renderer. Keep the original Blender file free of any external photo dependency.
face = bpy.data.meshes.new('Inscription')
uv = [(0,0), (1,0), (1,1), (0,1)]
face.from_pydata([panel @ Vector(((s-.5)*.94, 0, (t-.5)*1.175)) for s,t in uv],
                 [], [(0,1,2,3)])
plane = face.uv_layers.new(name='Panel')
for loop in face.loops:
    plane.data[loop.index].uv = uv[loop.vertex_index]
face.materials.append(finish('Enamel', .76, .04, '403831'))
face.update()
scene.collection.objects.link(bpy.data.objects.new('Inscription', face))

bpy.ops.export_scene.gltf(filepath=str(ROOT/'public/marker.glb'), export_format='GLB',
                          export_yup=True, export_animations=False)
bpy.ops.wm.save_as_mainfile(filepath=str(ROOT/'art/marker.blend'), compress=True)
