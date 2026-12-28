"""Rebuild with Blender 4.3. Coordinates in mesh helpers are metres, Y up."""
import bpy
from math import sin, cos, pi, exp, sqrt
from pathlib import Path
import subprocess

ROOT = Path(__file__).resolve().parents[1]
out = ROOT / 'public'
cache = ROOT / '.cache'
cache.mkdir(exist_ok=True)
bpy.ops.wm.read_factory_settings(use_empty=True)
s = bpy.context.scene
s.render.engine = 'CYCLES'
s.cycles.samples = 8
s.render.image_settings.file_format = 'JPEG'
s.render.image_settings.quality = 94
s.view_settings.view_transform = 'AgX'
s.view_settings.look = 'AgX - Medium High Contrast'

# Develop and pack self-contained environment plates. HDR originals are CC0.
for name, source, res, ev in [('evening','industrial_sunset_02',4,-.78),
                             ('cloud','kloofendal_overcast',2,-1.7),
                             ('blue','kloofendal_38d_partly_cloudy',2,.12)]:
    target = cache / (source+'.hdr')
    if not target.is_file():
        url = f'https://dl.polyhaven.org/file/ph-assets/HDRIs/hdr/{res}k/{source}_puresky_{res}k.hdr'
        subprocess.run(['curl','-fsSL','--retry','2',url,'-o',str(target)], check=True)
    plate = bpy.data.images.load(str(target))
    s.view_settings.exposure = ev
    path = str(out / (name+'.jpg'))
    plate.save_render(path, scene=s)
    bpy.data.images.remove(plate)
    world = bpy.data.worlds.new(name)
    world.use_nodes = True
    tree = world.node_tree
    env = tree.nodes.new('ShaderNodeTexEnvironment')
    env.image = bpy.data.images.load(path)
    env.image.pack()
    env.location=(-610,300)
    tree.links.new(env.outputs[0],tree.nodes['Background'].inputs[0])
    world.use_fake_user = True
s.world=bpy.data.worlds['evening']
s.view_settings.exposure = 0

def material(name, rgb, rough, metal=0):
    m = bpy.data.materials.new(name)
    m.diffuse_color = (*rgb,1)
    m.roughness, m.metallic = rough, metal
    m.use_nodes=True
    bsdf = m.node_tree.nodes['Principled BSDF']
    bsdf.inputs['Base Color'].default_value=m.diffuse_color
    bsdf.inputs['Roughness'].default_value=rough
    bsdf.inputs['Metallic'].default_value=metal
    return m

cloth=material('Sky blue satin',(.226,.61,.89),.36)
cloth.node_tree.nodes['Principled BSDF'].inputs['Sheen Weight'].default_value=.45
sea=material('Shoal',(.018,.18,.29),.19,.32)
sky=material('Atmosphere',(.37,.6,.88),1)

def grid(nx,ny,f, v0=0,v1=1):
    offset=len(verts)
    for j in range(ny+1):
        v=j/ny
        for i in range(nx+1):
            u=i/nx
            x,y,z=f(u,v)
            verts.append((x,-z,y))
            tex.append((u,1-(v0+(v1-v0)*v)))
            if i and j:
                a=offset+j*(nx+1)+i
                faces.append((a-nx-2,a-1,a,a-nx-1))

def save(name,mat):
    m=bpy.data.meshes.new(name)
    m.from_pydata(verts,[],faces)
    uv=m.uv_layers.new()
    for li,loop in enumerate(m.loops):
        uv.data[li].uv=tex[loop.vertex_index]
    for face in m.polygons:
        face.use_smooth=True
    obj=bpy.data.objects.new(name,m)
    s.collection.objects.link(obj)
    m.materials.append(mat)
    m.update()
    verts.clear()
    tex.clear()
    faces.clear()
    return obj

verts,tex,faces=[],[],[]
# Two continuous fabric strips, gathered at a rolled hitch over the wire.
def tail(u,t,side):
    second=side<0
    a=u*2-1
    width=.016+.043*(1-exp(-t*13))
    twist=.43*sin(9*t+side)+side*.26+t*.5
    r=a*width
    pleats=(.004*sin(3*pi*a+12*t)+.006*cos(a*pi-4*t))*(1-t*.6)
    x=side*(.012+.092*sin(t*2.3)) + .036*t + cos(twist)*r
    z=.051+.045*sin(t*pi)+.027*sin(10*t-1)*t+.19*t*t+side*.019+sin(twist)*r+pleats
    y=-.054-t*(.78 if second else .93) + (.034*(1-abs(a))+.012*a*side)*t**9
    return x,y,z
grid(8,26,lambda u,t:tail(u,t,1),.09,1)
grid(8,23,lambda u,t:tail(u,t,-1),0,.07)
def loop(u,v):
    a=v*2*pi
    return ((u-.5)*.064+.009*sin(a),.044*cos(a)-.008,.045*sin(a)+.018)
grid(6,16,loop,0,.07)
def knot(u,v):
    a=u*2*pi
    r=.042+.006*sin(v*3*pi)+.004*cos(3*a+2*v)
    return (r*cos(a),-.016-v*.053+.012*cos(a),.046+.8*r*sin(a))
grid(18,8,knot,0,.06)
ribbon=save('Ribbon',cloth)

def dome(u,v):
    p=u*2*pi
    a=(v-.5)*pi
    return (200*cos(a)*sin(p),200*sin(a),-200*cos(a)*cos(p))
grid(64,32,dome)
atmosphere=save('Sky',sky)

# Spectral components of the low swell. Finer capillary ripples run on the GPU.
def ocean(u,v):
    q=2*u-1
    x=42*q+450*q**11
    z=6-52*v**1.7-475*v**10
    h=.12*sin(.38*x+1.21*z)+.064*sin(-.7*x+1.86*z)+.042*sin(1.32*x+2.73*z)
    return (x,h,z)
grid(180,112,ocean)
water=save('Ocean',sea)
water.location.z=-2.7
for ob in [water,atmosphere,ribbon]:
    ob.select_set(True)
bpy.ops.export_scene.gltf(filepath=str(out/'air.glb'),export_format='GLB',
                         use_selection=True,export_animations=False,export_yup=True)
# Viewable master scene. Key the long wave phase in the source as well.
water.shape_key_add(name='Basis')
key=water.shape_key_add(name='Swell')
for i,pt in enumerate(key.data):
    pt.co.z *= -1
for frame,value in [(1,0),(42,1),(83,0)]:
    key.value=value
    key.keyframe_insert(data_path='value',frame=frame)
s.frame_end=82
atmosphere.hide_render=True
atmosphere.display_type='WIRE'
bpy.ops.object.camera_add(location=(.24,-1.7,.13))
from mathutils import Vector
camera=bpy.context.object
camera.rotation_euler=(Vector((0,0,-.31))-camera.location).to_track_quat('-Z','Y').to_euler()
s.camera=camera
bpy.ops.wm.save_as_mainfile(filepath=str(ROOT/'art/air.blend'),compress=True)
