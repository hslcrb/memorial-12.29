"""Rebuild with Blender 4.3. Coordinates in mesh helpers are metres, Y up."""
import bpy
from math import sin, cos, pi, exp, tanh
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
# Each end has its own centre line. A width vector travels along it, so even
# the returned fold of a narrow strip has both a front and a back silhouette.
from mathutils import Vector
from random import Random

ribbons = []
for style in range(16):
    rng = Random(122900 + style)
    phase = rng.random()*2*pi
    full = rng.uniform(.036,.057)
    hitch = style % 4
    lean = rng.uniform(-.58,.58)
    pinch = (.009,.015,.012,.018)[hitch]
    drop = (.011,.023,.016,.027)[hitch]
    sign = -1 if style in (1,2,4,7,10,14) else 1

    def slant(x,y,z):
        return (x*cos(lean)-y*sin(lean), y*cos(lean)+x*sin(lean), z)

    # A bight of varying slack passes behind the wire and returns to the front.
    # The two ridged edges are compressed separately under the overhand turn.
    def loop(u,v):
        a = -.55*pi + v*1.99*pi
        s = 2*u-1
        r = pinch + .0015*sin(3*pi*s+phase+v*6)
        w = (.007+.013*(1-v)**2+.003*hitch) * s
        x = w*cos(a*.35)+.004*sin(a+phase)
        y = (r+drop)*cos(a) - drop + .004*s*sin(a)
        z = .009+(r+.009)*sin(a)+.006*s*cos(a)
        return slant(x,y,z)
    grid(6,14,loop,.001,.005)
    def wrap(u,v,offset):
        a = sign*(v*2.32*pi-.57*pi)
        r = .011 + .002*hitch + .0021*cos(u*10+v*6+phase)
        h = (u-.5)*(.013+.008*sin(pi*v)) + offset
        if hitch==2:
            return slant(h+.011*(v-.5), -.016+r*sin(a), .021+r*cos(a))
        return slant(r*sin(a), -.015+h+sign*.012*(v-.5)+.005*sin(a+phase), .02+r*cos(a))
    grid(6,14,lambda u,v:wrap(u,v,0),.005,.009)
    if hitch==3:
        grid(4,12,lambda u,v:wrap(u,v,-.012),.005,.009)

    # The grid widths / row counts and UV bands are also read by src/cloth.js.
    for end, rows in enumerate((24,18)):
        side = sign if not end else -sign
        phase += 1.63
        length = rng.uniform(.43,.65) if not end else rng.uniform(.19,.48)
        yaw = rng.uniform(-.32,.32)
        twist = rng.uniform(-1.1,1.25)
        turn = rng.choice([0,0,.5,1.,1.,-1.,-1.5]) * pi
        centre = rng.uniform(.27,.76)
        sharp = rng.uniform(5.,17.)
        flare = rng.uniform(.05,.34)
        # Crumpled, flat, or turned back toward the adjacent diamond.
        start = Vector(slant(.005*side, -.017-.002*hitch, .022+.006*side))
        path = [start]
        for j in range(1,rows+1):
            t = (j-.5)/rows
            angle = side*flare*(1.7-t) + yaw*t + .16*sin(phase+7*t)
            angle += .12*sin(2*phase+15*t)*t + .27*exp(-90*(t-centre)**2)*side
            if end and style in (2,6,10,15):
                angle += side*1.66*exp(-6*t*t)
            if style in (3,5,11,13) and end:
                angle -= side*1.72*exp(-22*(t-.81)**2)
            incline = .11 + .17*sin(t*10+phase)+.10*sin(21*t)*t+.19*exp(-t*7)
            step = Vector((sin(angle)*cos(incline),-cos(angle)*cos(incline),sin(incline)))
            path.append(path[-1]+step*(length/rows))

        def tail(u,t):
            j=round(t*rows)
            d=(path[min(rows,j+1)]-path[max(0,j-1)]).normalized()
            across = Vector((-d.y,d.x,0)).normalized()
            forward = d.cross(across)
            phi=twist*sin(5*t+phase)*t+.26*sin(phase+12*t)+.22*side
            phi+=turn*(1+tanh(sharp*(t-centre)))*.5
            width = across*cos(phi)+forward*sin(phi)
            face = forward*cos(phi)-across*sin(phi)
            a=u*2-1
            crown=.0032*sin(3*pi*a+side*.4+t*27)*exp(-12*t)
            crown+=.0025*cos(a*3+t*9+phase)+.0006*sin(8*a+11*t)
            for k in (0,1):
                line=t-.22-.39*k-.09*cos(phase+2*k)-.033*a*sin(k+phase)
                crown+=.0036*exp(-1700*line*line)
            b = path[j]+width*(a*.5*full*(1-.67*exp(-17*t)))+face*crown
            b+=d*((.003*sin(5*t+phase)+.006*t**20*cos(phase))*a+.0009*sin(21*a)*t**22)
            return b
        if end: grid(4,rows,tail,.02,.08)
        else: grid(6,rows,tail,.1,1.)
    ribbon=save('Ribbon' if style==0 else 'Ribbon'+str(style),cloth)
    ribbon.location.x=(style%8-3.5)*.31
    ribbon.location.z=(style//8)*.84
    ribbons.append(ribbon)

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
for ob in [water,atmosphere,*ribbons]:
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
bpy.ops.object.camera_add(location=(.36,-3.65,.26))
from mathutils import Vector
camera=bpy.context.object
camera.rotation_euler=(Vector((0,0,.08))-camera.location).to_track_quat('-Z','Y').to_euler()
s.camera=camera
bpy.ops.wm.save_as_mainfile(filepath=str(ROOT/'art/air.blend'),compress=True)
