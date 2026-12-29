import { bakedLight } from "./shore-light.ts";
import * as T from "three";
import { makeStars } from "./constellations.ts";
import { makeMeteors } from "./meteors.ts";
import { nocturne, orientNight, visibility } from "./night.ts";
import { cloudDrift, transmissionAt } from "./clouds.ts";
import {
  compactBackdrop,
  shadowCadence,
  shadowSize,
  tideIndices,
} from "./weather-budget.ts";

import { Seasons, windLoad, seaResponse } from "./season.ts";
export { climateAt, windLoad } from "./season.ts";

// Damped spring under wind load. Substep long frames to keep the update stable.
export function spring(
  { bend, speed }: { bend: number; speed: number },
  load: number,
  dt: number,
) {
  const steps = Math.max(1, Math.ceil(dt * 120));
  const h = dt / steps;
  for (let i = 0; i < steps; i++) {
    speed += h * (44 * (load - bend) - 8.7 * speed);
    bend += speed * h;
  }
  return { bend, speed };
}

// We develop the sky plates in Blender. Composite in display space, then
// use linear light in the standard materials on the beach.
const skyCode = `
uniform sampler2D evening, blue, cloud, noiseField;
uniform vec4 drift;
uniform float transmission, mipBias;
uniform vec3 mist;
uniform float budget, clearDay,dawn,rain,snow,clockTime,sun;
const float PI=3.14159265;
${nocturne}
// Give clouds a little local contrast in the sky. Their low frequencies
// alone survive reflection by thousands of unresolved surface ripples.
vec3 plate(sampler2D imageMap,vec2 uv,bool detail) {
  if(!detail) return textureLod(imageMap,uv,3.6-mipBias).rgb;
  // Looking inland crosses atan's +/- pi seam. Its derivative must
  // follow the short path across the repeating image, not the full width.
  vec2 dx=dFdx(uv),dy=dFdy(uv);
  dx.x-=round(dx.x);
  dy.x-=round(dy.x);
  vec3 base=textureGrad(imageMap,uv,dx,dy).rgb;
  if (budget>1.5) return base;
  return base+.43*(base-textureLod(imageMap,uv,5.4-mipBias).rgb);
}
vec3 atmosphere(vec3 ray,bool detail) {
  if(night>=1.) return afterDark(ray,detail);
  float az=atan(ray.x,-ray.z)-sun;
  float alt=asin(clamp(ray.y,-1.,1.));
  vec2 st=vec2(.602+az/(2.*PI),.5+(alt-.065)/PI);
  // Fade the mirrored underside of the panorama into coastal haze.
  // A solid storm completely occludes the evening and blue plates.
  // The transition remains continuous; only skip zero-weight lobes.
  float glow=0.;
  if(detail || rain+snow<1.) glow=pow(max(0.,cos(az)),12.)*exp(-abs(alt-.095)*4.);
  vec3 c=vec3(0.);
  if(rain+snow<1.){
    if(clearDay<1.){
    c=plate(evening,vec2(st.x,st.y+.013*(1.-smoothstep(.0,.079,alt))),detail);
    c=mix(c*c*1.03,c,vec3(.76,.75,.9));
    c*=mix(vec3(1.02,1.,1.02),vec3(1.29,.95,.79),glow+.45*exp(-abs(alt)*5.));
    c+=glow*vec3(.12,.064,.031);
    // Blue hour. The upper air lights up much later than the horizon.
    vec3 first=c*mix(vec3(.85,.72,.87),vec3(.28,.44,.78),smoothstep(.02,.64,alt));
    first+=vec3(.202,.094,.043)*exp(-abs(alt-.068)*9.)*(.35+.65*glow);
    c=mix(c,first,dawn);
    c=mix(c,vec3(.96,.79,.70)+vec3(.14,.033,-.025)*glow,
          .25*(1.-smoothstep(.0,.083,alt)));
    }
    if (clearDay>.001) {
      vec3 sky=plate(blue,st+vec2(0.,.016),detail)*vec3(.76,.956,1.16);
      sky=mix(sky,vec3(.87,.94,.98),.56*exp(-abs(alt)*15.));
      c=mix(c,sky,clearDay);
    }
  }
  st.y+=.016;
  if (rain+snow>.001){
    vec3 grey=plate(cloud,st,detail);
    vec3 storm=grey*vec3(.89,.98,1.06)+snow*.18-rain*.18;
    storm=mix(storm,mist,.38*exp(-abs(alt)*10.));
    c=mix(c,storm,rain+snow);
  }
  // Two moving layers over a fixed panorama. Project onto the cloud base;
  // the bias keeps the finite weather field from stretching at sea level.
  if(detail){
    vec2 plane=ray.xz/(.21+max(0.,ray.y));
    float highDeck=textureLod(noiseField,plane*vec2(.074,.094)+drift.xy,0.).b;
    float lowDeck=textureLod(noiseField,plane*vec2(.135,.19)+drift.zw,0.).b;
    float cover=smoothstep(.38,.73,.68*highDeck+.32*lowDeck);
    vec3 veil=mix(vec3(.66,.668,.737),vec3(.91,.704,.60),glow);
    veil=mix(veil,vec3(.955,.975,1.),clearDay);
    veil=mix(veil,mist*(.97+.11*highDeck),rain+snow);
    c=mix(c,veil,cover*(.35+.39*glow)*smoothstep(.0,.10,ray.y));
  }
  c*=.94+.06*transmission;
  float inland=smoothstep(-.69,.0,ray.z);
  float horizon=1.-smoothstep(.0,.18,abs(ray.y));
  c=mix(c,mist,inland*horizon);
  if(night>0.) c=mix(c,afterDark(ray,detail),night);
  return c;
}
`;
// The displaced Blender grid carries the long swell. Interpolate its analytic
// slope so that the reflection remains continuous at triangle boundaries.
const swellCode = `
uniform float clockTime, swell;
varying vec3 point;
varying vec2 slope;
void addWave(inout vec3 wave, vec2 p, vec2 k, float amplitude, float phase) {
  float a=dot(k,p)-sqrt(9.81*length(k))*clockTime+phase;
  // A second harmonic sharpens the windward edge of a breaking crest.
  float s=sin(a),c=cos(a);
  wave+=amplitude*vec3(s-.16*(1.-2.*s*s),k*(c+.64*s*c));
}
void main(){
  vec3 p=(modelMatrix*vec4(position,1.)).xyz;
  vec3 wave=vec3(0.);
  float dist=distance(cameraPosition,p);
  if(dist<90.) {
  addWave(wave,p.xz,vec2(.22,.83),.148,1.4);
  addWave(wave,p.xz,vec2(-.61,1.14),.104,2.7);
  addWave(wave,p.xz,vec2(.89,1.55),.071,.37);
  addWave(wave,p.xz,vec2(-1.68,.87),.042,4.9);
  addWave(wave,p.xz,vec2(.39,2.48),.045,3.1);
  wave*=swell*(1.-smoothstep(29.,90.,dist));
  }
  p.y=-2.7+wave.x;
  slope=wave.yz;
  point=p;
  gl_Position=projectionMatrix*viewMatrix*vec4(p,1.);
}`;

const oceanCode = `
uniform float wind,swell;
varying vec3 point;
varying vec2 slope;
vec3 chop(vec2 p){return texture2D(noiseField,p).rgb*2.-1.;}
void main(){
  vec3 ray=normalize(point-cameraPosition);
  float d=length(point-cameraPosition);
  float t=clockTime;
  vec2 p=point.xz;
  // Crosswinds carry the shorter waves at different speeds. Bend the
  // fine ripple field around the moving swell instead of scrolling one map.
  vec3 a=chop(p*vec2(.032,.057)-t*vec2(.013,.057));
  vec2 q=p+.21*slope+.11*a.xy;
  vec3 b=chop(q*vec2(.086,.143)+t*vec2(.027,-.076));
  vec3 c=chop((q+.031*b.xy)*vec2(.265,.338)-t*vec2(.073,.134));
  vec3 f=c;
  if(budget<1.5) f=chop(p*vec2(.64,.95)+t*vec2(.125,-.269));
  vec2 capillary=.26*a.xy+.18*b.xy+.14*c.xy+(.09+rain*.17)*f.xy;
  // Across a grazing surface the pixel footprint is many times longer
  // than it is wide. Retain distant bands of crossed swell under the haze.
  vec2 bands=textureLod(noiseField,p*vec2(.016,.013)-t*vec2(.007,.034),
                         clamp(log2(max(1.,d*.017)),0.,4.)).rg*2.-1.;
  float ruffle=clamp(.18+.71*wind+.20*swell,.26,1.42);
  vec2 grad=slope+capillary*vec2(.94,1.25)*ruffle
    +bands*vec2(.14,.31)*swell*smoothstep(12.,54.,d);
  vec3 normal=normalize(vec3(-grad.x,1.,-grad.y));
  vec3 r=reflect(ray,normal);
  float facing=max(0.,-dot(ray,normal));
  float fresnel=.055+.72*pow(1.-facing,4.);
  float crest=point.y+2.7;
  float shoal=1.-smoothstep(3.,22.,-p.y);
  vec3 deep=mix(vec3(.026,.165,.268),vec3(.042,.301,.374),shoal);
  vec3 scatter=vec3(.104,.244,.26)*max(0.,.28+crest+.24*a.z-.44*grad.y);
  vec3 body=(deep+scatter)*(1.-.19*rain);
  body*=mix(vec3(1.),vec3(.29,.272,.37),night);
  vec3 spec=atmosphere(vec3(r.x,abs(r.y),r.z),false);
  // Blue troughs occlude the reflected sky near the grazing angle.
  float visibility=smoothstep(-.25,.19,r.y);
  vec3 color=mix(body,spec,fresnel*mix(.41,1.,visibility));
  float path=0.;
  if(night<1. && rain+snow<1.){
    vec3 light=normalize(vec3(sin(sun),.10,-cos(sun)));
    float shine=max(0.,dot(r,light));
    path=pow(max(0.,dot(normalize(vec3(ray.x,0.,ray.z)),light)),22.);
    float glow=.12*path+.40*pow(shine,80.)+3.4*pow(shine,1440.);
    color+=mix(vec3(1.,.72,.37),vec3(.97,.59,.54),dawn)*(1.-night)*glow*(1.-rain-snow-clearDay)*visibility*transmission;
    color+=vec3(.83,.92,1.)*clearDay*transmission*1.1*pow(max(0.,dot(r,normalize(vec3(.42,.74,-.63)))),960.);
  }
  if(night>0. && rain+snow<1.){
    float streak=max(0.,dot(r,moon));
    color+=night*(1.-snow-rain)*vec3(.65,.79,.91)*visibility
      *(.20*pow(streak,42.)+1.13*pow(streak,590.));
  }
  // Whitecaps break only at steep, high crests. Leave a translucent,
  // ragged fringe around each crest, and a wash of bubbles at the rocks.
  float turbulent=.49*a.z+.28*b.z+.21*c.z+.12*f.z;
  float height=crest+.21*turbulent*min(swell,1.2)+.024*length(grad);
  float edge=smoothstep(.208,.331,height+.085*shoal+.006*rain);
  float wash=smoothstep(-6.3,-2.3,p.y+2.8*turbulent+.61*sin(p.x*.94-t));
  float bubbles=abs(b.z+.58*c.z+.43*f.z);
  float web=1.-smoothstep(.04,.22,bubbles);
  float froth=clamp(edge*(.32+.57*web+.39*f.z)+wash*(.21+.51*web+.33*c.z),0.,1.);
  color=mix(color,mix(vec3(.88,.94,.95),vec3(.32,.427,.53),night)*(1.-rain*.21),froth);
  // Keep the detailed plate in the reflection. A low-frequency colour
  // suffices for the veil of air between the viewer and the horizon.
  vec3 haze;
  if(budget<.5) haze=atmosphere(normalize(vec3(ray.x,.008,ray.z)),false);
  else {
    float amber=(1.-snow-rain-clearDay)*(1.-night);
    vec3 warm=mix(vec3(.94,.765,.70),vec3(.93,.71,.70),dawn);
    warm+=vec3(.115,.039,.018)*path*transmission;
    warm*=.94+.06*transmission;
    haze=mix(mist,warm,amber*(1.-smoothstep(-.69,0.,ray.z)));
  }
  float fog=1.-exp(-d*(.0044+.013*rain+.018*snow));
  color=mix(color,haze,fog*.84);
  gl_FragColor=vec4(color,1.);
}`;

export function makeNoise() {
  // Periodic height in blue, spatial derivatives in red and green.
  // Hardware mipmaps integrate unresolved wavelets near the horizon.
  const size = 256,
    samples = new Float32Array(size * size);
  let seed = 1229;
  const random = () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 4294967296 - 0.5;
  };
  const smooth = (x: number) => x * x * (3 - 2 * x);
  const lerp = T.MathUtils.lerp;
  for (let n = 16; n <= size; n *= 2) {
    const rand = Float32Array.from({ length: n * n }, random);
    const at = (x: number, y: number) => rand[(y % n) * n + (x % n)];
    const amplitude = Math.pow(16 / n, 1.08);
    for (let j = 0; j < size; j++)
      for (let i = 0; i < size; i++) {
        const a = (i * n) / size,
          b = (j * n) / size,
          x = Math.floor(a),
          y = Math.floor(b);
        samples[j * size + i] +=
          lerp(
            lerp(at(x, y), at(x + 1, y), smooth(a - x)),
            lerp(at(x, y + 1), at(x + 1, y + 1), smooth(a - x)),
            smooth(b - y),
          ) * amplitude;
      }
  }
  const data = new Uint8ClampedArray(size * size * 4);
  const height = (i: number, j: number) =>
    samples[((j + size) % size) * size + ((i + size) % size)];
  for (let j = 0; j < size; j++)
    for (let i = 0; i < size; i++) {
      const k = 4 * (j * size + i);
      data[k] = 128 + 510 * (height(i + 1, j) - height(i - 1, j));
      data[k + 1] = 128 + 510 * (height(i, j + 1) - height(i, j - 1));
      data[k + 2] = 128 + 210 * height(i, j);
      data[k + 3] = 255;
    }
  const texture = new T.DataTexture(
    new Uint8Array(data.buffer),
    size,
    size,
  ) as T.DataTexture & { image: { data: Uint8Array } };
  texture.wrapS = texture.wrapT = T.RepeatWrapping;
  texture.generateMipmaps = true;
  texture.magFilter = T.LinearFilter;
  texture.minFilter = T.LinearMipmapLinearFilter;
  texture.needsUpdate = true;
  return texture;
}
// One indexed stream, preserving the old four corners, blend order and
// random sequence. Tiny two-triangle instances can each start a new SIMD
// group in software. The low bits of the vertex ID encode the corner.
export function dropGeometry(random = Math.random) {
  const g = new T.BufferGeometry();
  const seeds = new Float32Array(7200 * 4 * 3);
  const indices = new Uint16Array(7200 * 6);
  for (let i = 0; i < 7200; i++) {
    const base = i * 4;
    for (let c = 0; c < 3; c++) {
      const n = random();
      for (let j = 0; j < 4; j++) seeds[(base + j) * 3 + c] = n;
    }
    const off = i * 6;
    indices[off] = indices[off + 3] = base;
    indices[off + 1] = base + 1;
    indices[off + 2] = indices[off + 4] = base + 2;
    indices[off + 5] = base + 3;
  }
  g.setAttribute("position", new T.BufferAttribute(seeds, 3));
  g.setIndex(new T.BufferAttribute(indices, 1));
  return g;
}
function precipitation(scene: T.Scene, u: WeatherUniforms) {
  // A full-rain streak used to shade a square point sprite whose visible
  // width was only 1/11 of that square. Draw the same footprint directly
  // in clip space instead. The area expands back to a square for snow.
  const g = dropGeometry();
  const viewport = new T.Vector2();
  const drops = new T.Mesh(
    g,
    new T.ShaderMaterial({
      uniforms: { ...u, viewport: { value: viewport } },
      transparent: true,
      depthWrite: false,
      vertexShader: `
      uniform float clockTime,snow,rain,fallDistance,fallDrift,budget,night;
      uniform vec2 viewport;
      varying float opacity;
      varying vec2 disc;
      void main(){
        vec3 seed=position;
        int corner=gl_VertexID & 3;
        float t=clockTime;
        float size=.57+.65*fract(seed.x*87.57);
        float gust=.034*sin(1.42*t+seed.y*6.);
        float sway=sin(t*(.68+.46*size)+seed.z*61.);
        vec3 fall=vec3(fallDrift+gust*(1.-.70*night)+snow*.036*sway,
                       -fallDistance*size,.24*fallDrift+snow*.016*cos(seed.y*35.+t));
        float span=budget>1.5?15.:budget>.5?17.:19.;
        vec3 r=vec3(span,10.,span);
        // Scale horizontal drift inversely with the compact volume so
        // that rain keeps its ground speed when the budget changes.
        fall.xz*=19./span;
        vec3 p=(fract(seed+fall-cameraPosition/r)-.5)*r;
        float d=length(p);
        opacity=(1.-smoothstep(5.,.47*span,d))*(.78*snow+.42*rain)*size;
        opacity*=mix(1.,(.46+.34*size)*smoothstep(.28,1.,d),night);
        disc=vec2(corner==1 || corner==2 ? .5 : -.5, corner>=2 ? .5 : -.5);
        if(d>=.47*span){gl_Position=vec4(2.,2.,2.,1.);return;}
        gl_Position=projectionMatrix*viewMatrix*vec4(p+cameraPosition,1.);
        float pixels=(snow*(4.6+night*.98)+rain*25.)*size*clamp(5./max(.01,d),.55,2.);
        vec2 offset=vec2(disc.x/(1.+rain*10.)-.24*rain*disc.y,disc.y);
        gl_Position.xy+=offset*(2.*pixels*gl_Position.w)/viewport;
      }`,
      fragmentShader: `
      varying float opacity;
      varying vec2 disc;
      void main(){
        gl_FragColor=vec4(.86,.92,1.,opacity*(1.-smoothstep(.14,.51,length(disc))));
      }`,
    }),
  );
  drops.name = "precip";
  drops.frustumCulled = false;
  drops.onBeforeRender = (renderer) => {
    renderer.getDrawingBufferSize(viewport);
  };
  scene.add(drops);
  return drops;
}
function downsample(image: CanvasImageSource, width: number) {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = width / 2;
  const ctx = canvas.getContext("2d", { alpha: false });
  if (!ctx) throw Error("Sky canvas unavailable");
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(image, 0, 0, width, width / 2);
  return canvas;
}

async function uniforms(compact: boolean) {
  const loader = new T.TextureLoader();
  async function plate(name: string) {
    const tex: T.Texture<HTMLImageElement | HTMLCanvasElement> =
      await loader.loadAsync("/" + name + ".jpg");
    // Keep the sharpest plate at the horizon while capping all three
    // mip chains at a combined ~16 MiB of RGBA8 on small screens.
    if (compact)
      tex.image = downsample(tex.image, name === "evening" ? 2048 : 1024);
    tex.wrapS = T.RepeatWrapping;
    return { value: tex };
  }
  const [evening, blue, cloud, galaxyMap] = await Promise.all([
    plate("evening"),
    plate("blue"),
    plate("cloud"),
    loader.loadAsync("/milky.webp"),
  ]);
  const milky: T.Texture<HTMLImageElement | HTMLCanvasElement> = galaxyMap;
  if (compact) milky.image = downsample(milky.image, 1024);
  milky.wrapS = T.RepeatWrapping;
  return {
    clockTime: { value: 0 },
    fallDistance: { value: 0 },
    fallDrift: { value: 0 },
    night: { value: 0 },
    moon: { value: new T.Vector3(0.54, 0.164, -0.825).normalize() },
    skyRotation: { value: new T.Matrix3() },
    galaxy: { value: new T.Matrix3() },
    milky: { value: milky },
    swell: { value: 0.95 },
    dawn: { value: 0 },
    clearDay: { value: 0 },
    snow: { value: 0 },
    rain: { value: 0 },
    sun: { value: 0 },
    wind: { value: 0 },
    budget: { value: 0 },
    evening,
    blue,
    cloud,
    noiseField: { value: makeNoise() },
    drift: { value: new T.Vector4() },
    transmission: { value: 1 },
    mipBias: { value: compact ? 1 : 0 },
    mist: { value: new T.Color() },
  };
}
export type WeatherUniforms = Awaited<ReturnType<typeof uniforms>>;
export type ShoreUniforms = Pick<
  WeatherUniforms,
  "clockTime" | "rain" | "snow" | "wind"
> &
  Partial<Pick<WeatherUniforms, "clearDay" | "night">>;

export async function makeWeather(
  scene: T.Scene,
  air: T.Object3D,
  camera: T.Camera,
  compact = false,
  initialBudget = compact ? 1 : 0,
) {
  const [u, baked] = await Promise.all([
    uniforms(compact),
    compact && initialBudget === 2 ? bakedLight() : undefined,
  ]);
  // Use a low-resolution plate for the broad reflection in brushed metal.
  const environment =
    baked ??
    (() => {
      const envCanvas = downsample(u.evening.value.image, compact ? 256 : 512);
      const environment = new T.CanvasTexture(envCanvas);
      environment.mapping = T.EquirectangularReflectionMapping;
      environment.colorSpace = T.SRGBColorSpace;
      return environment;
    })();
  scene.environment = environment;
  scene.environmentIntensity = 0.64;
  const sky = air.getObjectByName("Sky"),
    ocean = air.getObjectByName("Ocean");
  if (!(sky instanceof T.Mesh) || !(ocean instanceof T.Mesh))
    throw Error("Sky or Ocean missing from air.glb");
  if (compact) compactBackdrop(sky, ocean);
  sky.material = new T.ShaderMaterial({
    uniforms: u,
    side: T.DoubleSide,
    depthWrite: false,
    vertexShader: `varying vec3 dir; void main(){ dir=position; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);gl_Position.z=gl_Position.w; }`,
    fragmentShader:
      skyCode +
      `varying vec3 dir;void main(){gl_FragColor=vec4(atmosphere(normalize(dir),true),1.);}`,
  });
  // Draw the masked land and ribbons before the sea, then fill only
  // uncovered pixels of sky. The depth at infinity keeps distant waves.
  sky.renderOrder = 3;
  ocean.renderOrder = 2;
  ocean.material = new T.ShaderMaterial({
    uniforms: u,
    side: T.DoubleSide,
    vertexShader: swellCode,
    fragmentShader: skyCode + oceanCode,
  });
  const stars = makeStars(u, compact, visibility);
  const meteors = makeMeteors(u, visibility);
  scene.add(stars, meteors.mesh);
  const drops = precipitation(scene, u);
  const sun = new T.DirectionalLight(0xffc68e, 2.3);
  const fill = new T.HemisphereLight(0xddeaff, 0xad8773, 1.8);
  scene.add(sky, ocean, sun, sun.target, fill);
  const fog = new T.FogExp2(0xffdebf, 0.037);
  scene.fog = fog;
  const haze = [
    0xdac9c1, 0xe9d5db, 0xc4e4f6, 0xd7e0e9, 0x81919e, 0x425477, 0x556b88,
  ].map((c) => new T.Color(c));
  sun.castShadow = true;
  sun.shadow.autoUpdate = false;
  sun.shadow.radius = 1.25;
  Object.assign(sun.shadow.camera, {
    left: -8,
    right: 8,
    top: 5,
    bottom: -5,
    near: 0.1,
    far: 35,
  });
  sun.shadow.normalBias = 0.003;
  sun.shadow.bias = -0.00022;
  sun.shadow.camera.updateProjectionMatrix();
  const sunTint = new T.Color(0xfff6ed);
  const moonlight = new T.Color(0xb2d3ff),
    early = new T.Color(0xffa993);
  const dayGround = fill.groundColor.clone(),
    nightGround = new T.Color(0x6578a1);
  const dayFill = fill.color.clone(),
    nightFill = new T.Color(0x94bdfa);
  const weather = new Seasons();
  let nightSeconds = 0;
  let springState = { bend: 0.78, speed: 0 },
    lastTime = 0;
  const grid: T.BufferGeometry = ocean.geometry;
  const indices = [grid.index];
  let shadowAt = -Infinity,
    shadowX = Infinity,
    shadowTilt = -1;
  function invalidate() {
    sun.shadow.needsUpdate = true;
  }
  function setBudget(level: number) {
    level = Math.min(2, Math.max(0, level | 0));
    u.budget.value = level;
    indices[level] ??= tideIndices(grid, level);
    grid.setIndex(indices[level]);
    const size = shadowSize(level);
    sun.shadow.mapSize.set(size, size);
    // Three keeps an existing target when only mapSize changes.
    sun.shadow.map?.setSize(size, size);
    drops.geometry.setDrawRange(0, 6 * [7200, 3800, 2400][level]);
    invalidate();
  }
  setBudget(initialBudget);
  return {
    u,
    invalidate,
    setBudget,
    dispose() {
      for (const item of [u.evening, u.blue, u.cloud, u.noiseField, u.milky])
        item.value.dispose();
      environment.dispose();
      sun.shadow.dispose();
    },
    update(
      time: number,
      season: number,
      extraLoad = 0,
      mode = 0,
      still = false,
    ) {
      const w = weather.sample(time, season, mode, still);
      const dt = Math.max(0, time - lastTime);
      const night = (u.night.value = w[5] + w[6]);
      const storm = (u.rain.value = w[4]),
        snow = (u.snow.value = w[3] + w[6]);
      u.dawn.value = w[1];
      u.clearDay.value = w[2];
      stars.visible = night > 0.001 && snow + storm < 0.96;
      if (stars.visible) orientNight(time, u.skyRotation.value, u.galaxy.value);
      if (night < 0.65 || snow + storm > 0.7) nightSeconds = 0;
      else if (!still) nightSeconds += dt;
      meteors.update(still ? 0 : nightSeconds);
      u.sun.value = innerWidth / innerHeight < 0.9 ? 0.67 : 0.42;
      u.clockTime.value = time;
      const drift = cloudDrift(time, u.drift.value);
      const noise = u.noiseField.value.image;
      const eveningLight = transmissionAt(noise, drift, u.sun.value);
      const light =
        u.clearDay.value > 0
          ? T.MathUtils.lerp(
              eveningLight,
              transmissionAt(noise, drift, u.sun.value, true),
              u.clearDay.value,
            )
          : eveningLight;
      u.transmission.value = light;
      const load = windLoad(time, storm, w[6]) + extraLoad;
      springState = spring(springState, load, Math.min(0.1, time - lastTime));
      u.wind.value = springState.bend;
      // Integrate speed as snow turns to rain, keeping every drop continuous.
      u.swell.value = seaResponse(u.swell.value, springState.bend, dt);
      u.fallDistance.value += dt * (0.12 + storm * 1.12 - 0.053 * w[6]);
      u.fallDrift.value +=
        dt * (0.016 + 0.083 * springState.bend + 0.014 * storm);
      lastTime = time;
      ocean.position.x = camera.position.x;
      sky.position.copy(camera.position);
      drops.visible = storm + snow > 0.001;
      fog.color.setRGB(0, 0, 0);
      for (let i = 0; i < w.length; i++) {
        if (!w[i]) continue;
        fog.color.r += haze[i].r * w[i];
        fog.color.g += haze[i].g * w[i];
        fog.color.b += haze[i].b * w[i];
      }
      fog.color.multiplyScalar(0.93 + 0.07 * light);
      u.mist.value.copy(fog.color).convertLinearToSRGB();
      fog.density = 0.042 + snow * 0.029 + storm * 0.041;
      // Dense rain removes nearly all direct light. Preserve the allocated
      // target and compiled shader but stop casting until the cloud lifts.
      const oldShadow = sun.shadow.intensity;
      sun.shadow.intensity =
        u.budget.value === 2 ? T.MathUtils.clamp((0.98 - storm) * 10, 0, 1) : 1;
      if (sun.shadow.intensity === 0 && sun.shadow.map) {
        sun.shadow.needsUpdate = false;
      } else if (
        oldShadow === 0 ||
        sun.shadow.needsUpdate ||
        time - shadowAt >= shadowCadence(u.budget.value, storm) - 1e-6 ||
        Math.abs(camera.position.x - shadowX) >
          (compact && storm > 0.9 ? 0.35 : 0.1) ||
        Math.abs(shadowTilt - u.clearDay.value) > 0.008
      ) {
        invalidate();
        shadowAt = time;
        shadowX = camera.position.x;
        shadowTilt = u.clearDay.value;
      }
      sun.position.set(
        camera.position.x + 4.7,
        3.5 + u.clearDay.value * 6,
        -10,
      );
      sun.target.position.set(camera.position.x, 0, 0);
      sun.intensity =
        (5.3 - u.clearDay.value * 2.3 - 5.0 * (storm + snow)) *
        (0.3 + 0.7 * light);
      sun.intensity *= (1 - 0.88 * night) * (1 - 0.4 * w[1]);
      sun.color
        .set(0xffc68e)
        .lerp(sunTint, u.clearDay.value)
        .lerp(early, w[1])
        .lerp(moonlight, night);
      scene.environmentIntensity =
        (0.55 - 0.39 * storm) * (0.82 + 0.18 * light) * (1 - 0.94 * night);
      fill.color.copy(dayFill).lerp(nightFill, night);
      fill.groundColor.copy(dayGround).lerp(nightGround, night);
      fill.intensity =
        (1.48 - 0.5 * storm + 0.58 * snow) *
        (0.9 + 0.1 * light) *
        (1 - 0.71 * night - 0.2 * w[1]);
    },
  };
}
