"""Build the unresolved Milky Way for the sky dome, entirely offline.

blender -b -t 2 --python-exit-code 1 -P art/milky.py

Galactic longitude increases to the right, latitude towards the top.
The star catalogue is a separate draw. This layer contains only faint
unresolved light, stylised dust and nebulae, not an observational survey.
"""
from pathlib import Path

import bpy
import numpy as np

W, H = 2048, 1024
# The disc fades completely before the poles. Work in a smaller latitude strip.
rows = 640
rng = np.random.default_rng(12292024)
y, x = np.indices((rows, W), dtype=np.float32)
lon = (x + .5) * 360 / W - 180
lat = (y + .5) * 360 / W - 180 * rows / W
fx = np.fft.rfftfreq(W).astype('f')
fy = np.fft.fftfreq(rows).astype('f')[:, None]


def noise(sx, sy, roughness=.63):
    """Anisotropic, periodic cloud with a soft power-law spectrum."""
    field = rng.standard_normal(x.shape, dtype=np.float32)
    radius = (fx * sx)**2 + (fy * sy)**2
    spectrum = np.fft.rfft2(field) * (1 + radius)**(-.5 * (1 + roughness))
    field = np.fft.irfft2(spectrum).astype('f')
    return (field - field.mean()) / field.std()


def warped(field, u, v):
    i, j = np.floor(u).astype('i'), np.floor(v).astype('i')
    a, b = u - i.astype('f'), v - j.astype('f')

    def row(k):
        return field[k % rows, i % W] * (1 - a) + field[k % rows, (i + 1) % W] * a
    return row(j) * (1 - b) + row(j + 1) * b


def bell(offset):
    return np.exp(-.5 * offset**2)


def patch(l, b, sx, sy, tilt=0):
    dl = (lon - l + 180) % 360 - 180
    return bell(dl / sx) * bell((lat - b - tilt * dl) / sy)


# Warp the scale heights by a common displacement. This keeps large dust
# lanes and the smaller wisps on their edges in the same frame of reference.
u = x + 8 * noise(195, 115, 1.35) + 2 * noise(40, 27)
v = y + 6 * noise(151, 93, 1.3) + 1.7 * noise(32, 28)
b = (v - rows / 2 + .5) * 360 / W
bulge = bell(lon / 30)
spiral = (.97 + .16 * np.cos(np.radians(4 * lon + 40))
          + .12 * np.cos(np.radians(7 * lon - 15)))
cloud = warped(noise(153, 72), u, v)
lace = warped(noise(28, 22, .35), u, v)
gas = warped(noise(104, 83, .46), u, v)
haze = bell(b / 12.7) * (.063 + .047 * bulge)
disc = bell(b / 5.9) * (.169 + .095 * bulge) * spiral
arms = bell(b / 2.8) * (.115 + .082 * bulge)
core = patch(-1, -.8, 19, 8, -.06) * .61 + patch(0, -.15, 7, 3.4) * .47

# Partly overlapping absorbing filaments split and rejoin at irregular intervals.
ridge = 1.15 * np.sin(np.radians(5 * lon + 20)) + .9 * noise(250, 140)
fork = ridge + 3.8 * np.sin(np.radians(3 * lon - 49)) + .76 * gas
dust = (1.47 * bell((b - ridge) / 1.42) + .94 * bell((b - fork) / 1.34)
        + .36 * bell((b + 1.5 * gas) / 6.2))
dust *= np.exp(.62 * gas + .48 * lace + .31 * noise(13, 10, .35))
through = np.exp(-dust)
blue = ((haze + disc * np.exp(.32 * cloud + .15 * lace)
         + arms * np.exp(.37 * cloud + .22 * lace)) * (.17 + .83 * through))
warm = core * (.088 + .912 * through) * np.exp(.12 * cloud + .066 * lace)
# A few small, clumpy emission regions in Sagittarius, Cygnus and the
# winter anticentre. These painted concentrations are deliberately diffuse.
rose = (patch(6, -1.1, 3.2, .98, .38) + patch(81, .3, 3, 2.1, -.52)
        + patch(135, .9, 3.5, 1.9, -.27) + patch(-153, -2.2, 3.8, 2.5, .61)
        + patch(-172, 2.5, 1.85, 1.75) + patch(-73, -.5, 6, 2.1, .26))
rose *= .175 * (.28 + .72 * through) * np.exp(.49 * lace + .44 * gas)
rgb = (blue[..., None] * np.array([.74, .866, 1.08], 'f')
       + warm[..., None] * np.array([1.13, .998, .828], 'f')
       + rose[..., None] * np.array([1., .30, .51], 'f'))
# Granulation is statistically shared between channels. It represents
# unresolved stars; single-pixel points bright enough to twinkle are excluded.
grain = rng.standard_normal(x.shape, dtype=np.float32)
rgb *= (1 + .146 * grain + .038 * (grain**2 - 1))[..., None]
# Lift the fainter winter side into the available range on small screens.
exposure = 1.08 + .33 * (.5 - .5 * np.cos(np.radians(lon)))**2
rgb = 1 - np.exp(-rgb * exposure[..., None])
rgb *= np.clip((53 - np.abs(lat)) / 15, 0, 1)[..., None]**2

# Blender image rows are bottom up. Store the additive values without a
# display transform; the runtime shader composites this map in display space.
bpy.ops.wm.read_factory_settings(use_empty=True)
scene = bpy.context.scene
scene.view_settings.view_transform = 'Raw'
scene.render.dither_intensity = 0
settings = scene.render.image_settings
settings.file_format = 'WEBP'
settings.color_mode = 'RGB'
settings.quality = 92
pixels = np.zeros((H, W, 4), dtype='f')
pixels[:, :, 3] = 1
pixels[(H - rows) // 2:(H + rows) // 2, :, :3] = rgb
plate = bpy.data.images.new('Galactic light', W, H, alpha=False, float_buffer=True)
plate.pixels.foreach_set(pixels.ravel())
plate.update()
path = Path(__file__).resolve().parents[1] / 'public' / 'milky.webp'
plate.save_render(str(path), scene=scene)
print(path, path.stat().st_size, 'bytes')
