import type { Anchor } from "./slots.ts";
import { inkHeader, inkFragment } from "./inscription.ts";
import * as T from "three";
import { CAPACITY } from "./slots.ts";

// Blender exports two ribbons of quads and a compressed knot per shape.
// Keep the bent cross-sections, split off only their centre paths for motion.
export const ROWS = 1 + 25 + 19;
const WIDTH = ROWS * 2;
// 1,440 texels per row, within even WebGL 2's 2,048 minimum.
export const poseColumns = 16;
const clamp = T.MathUtils.clamp;
const { sin, cos } = Math;
export const styleOf = (a: Anchor) => Math.floor(a.seed * 16);

export function cutPattern(geometry: T.BufferGeometry) {
  if (!geometry.index) throw Error("Expected indexed Blender cloth");
  const { position, uv } = geometry.attributes;
  const row = new T.BufferAttribute(new Float32Array(position.count), 1);
  const center = [new T.Vector3()];
  for (let i = 0; i < position.count; i++) {
    const v = uv.getY(i);
    const n =
      v > 0.09
        ? 1 + Math.round((24 * (v - 0.1)) / 0.9)
        : v > 0.015
          ? 26 + Math.round((18 * (v - 0.02)) / 0.06)
          : 0;
    row.setX(i, n);
    if (n && Math.abs(uv.getX(i) - 0.5) < 0.001)
      center[n] = new T.Vector3().fromBufferAttribute(position, i);
  }
  const steps = [];
  for (let j = 0; j < ROWS; j++) {
    if (!center[j]) throw Error("Missing cloth row " + j);
    steps.push(
      center[j].clone().sub(center[j === 26 ? 0 : Math.max(0, j - 1)]),
    );
  }
  for (let i = 0; i < position.count; i++) {
    const c = center[row.getX(i)];
    position.setXYZ(
      i,
      position.getX(i) - c.x,
      position.getY(i) - c.y,
      position.getZ(i) - c.z,
    );
  }
  // The first three stations still fit the two exits of the knot. Ease
  // the following stations out to the natural width of each Blender cut.
  // Bound the entire turned section, including an edge-on twist, so the
  // tails can start side by side without prying the knot away from the wire.
  const gather = [0.003, 0.006, 0.01, 0.015, 0.02, 0.024];
  for (const start of [1, 26]) {
    for (let j = 0; j < gather.length; j++) {
      let radius = 0;
      for (let i = 0; i < position.count; i++)
        if (row.getX(i) === start + j)
          radius = Math.max(
            radius,
            Math.hypot(position.getX(i), position.getY(i), position.getZ(i)),
          );
      const scale = Math.min(1, gather[j] / radius);
      for (let i = 0; i < position.count; i++)
        if (row.getX(i) === start + j)
          position.setXYZ(
            i,
            position.getX(i) * scale,
            position.getY(i) * scale,
            position.getZ(i) * scale,
          );
    }
  }
  geometry.setAttribute("seam", row);
  return {
    geometry: geometry as T.BufferGeometry & { index: T.BufferAttribute },
    steps,
    center,
  };
}

export type Pattern = ReturnType<typeof cutPattern>;
type Shape = Pick<Pattern, "steps">;
export type Tie<P extends Shape = Pattern> = ReturnType<typeof makeTie<P>>;
export function makeTie<P extends Shape>(a: Anchor, patterns: P[]) {
  const phase = 2 * Math.PI * a.seed;
  const x = a.x - 6 * a.segment;
  // Match the few millimetres of sag in the zinc strands in art/coast.py.
  const u = (x * Math.PI) / 3,
    sag = sin(2 * u) ** 2;
  const root = new T.Vector3(
    x + 0.0016 * sin(9 * u + a.y * 10) * sag,
    a.y + 0.0013 * sin(13 * u + a.y * 4) - 0.007 * sag,
    0.002 * sin(11 * u + a.y * 14) + 0.012 * sin(3 * u + a.y * 2) * sag,
  );
  const pattern = patterns[styleOf(a)];
  const side = sin(24.7 * phase + 8 * a.twist);
  const width = 0.87 + 0.25 * (a.twist + 0.5);
  const long = Math.min(
    (a.y - 0.083) / 0.68,
    0.62 + a.length * 0.53 + 0.14 * side,
  );
  const short = Math.min(
    (a.y - 0.08) / 0.52,
    0.57 + 0.69 * (0.5 + 0.5 * cos(phase * 17 - a.twist * 29)),
  );
  const exposure = clamp(0.44 + 0.8 * (a.y - 0.58) + 0.31 * side, 0.22, 1.55);
  return {
    a,
    pattern,
    root,
    phase,
    width,
    long,
    short,
    exposure,
    tilt: a.twist * 0.79 + 0.115 * side,
    yaw: 0.46 * sin(phase * 7) - a.twist * 0.44,
    row: (((a.segment % 3) + 3) % 3) * CAPACITY + a.slot,
  };
}

const rot = new T.Quaternion(),
  angles = new T.Euler(0, 0, 0, "XZY");
const offset = new T.Vector3(),
  head = new T.Vector3();
function put(data: Float32Array, index: number, size: number) {
  head.toArray(data, index);
  data[index + 3] = size;
  rot.toArray(data, index + 4);
}

// Rotate each small link, then integrate from the knot. A gust cannot stretch a
// tail by pulling the tip away from the wire. Both ends feel the same weather,
// with a different delay, twist, lift and amount of shelter for each.
export function bend(
  tie: Tie<Shape>,
  time: number,
  wind: number,
  data: Float32Array,
) {
  const {
    a,
    phase,
    width,
    tilt,
    yaw,
    exposure,
    pattern: { steps },
  } = tie;
  const index = tie.row * WIDTH * 4;
  const gust =
    sin(time * 2.75 - a.x * 2.1 - 0.62 * a.y) +
    0.42 * sin(time * 1.45 - a.x * 0.81);
  const pressure = wind * exposure * (0.52 + 0.32 * gust);
  rot.setFromEuler(angles.set(0, yaw, tilt));
  head.set(0, 0, 0);
  put(data, index, width);
  for (let side = 0; side <= 1; side++) {
    const start = side ? 26 : 1,
      count = side ? 18 : 24;
    const scale = side ? tie.short : tie.long;
    const p = phase * 13 + side * 4.7;
    const opening = side ? -0.16 : 0.11;
    const drive = pressure * (0.82 + 0.43 * sin(p + tilt));
    const beat = time * (4.1 + 1.3 * cos(p)) + p;
    const crease = sin(phase * 23 + side * 2.7) * 1.12;
    head.set(0, 0, 0);
    for (let j = 0; j <= count; j++) {
      const k = start + j,
        t = j / count;
      const freedom = t * (2 - t);
      const ripple = sin(beat - t * (7 + 3.2 * scale));
      const flag = sin(time * (8.7 + 1.8 * scale) - 15.2 * t + p);
      // The first row rotates with the knot. The last few cm are free to flick.
      const flex = wind * (0.22 * ripple + 0.13 * t * flag);
      const lean =
        tilt + freedom * (opening + drive * (0.92 + 0.34 * t) + flex);
      const lift =
        freedom * (0.056 + 0.39 * drive + wind * 0.22 * cos(beat - 8 * t));
      const roll =
        yaw +
        freedom * (crease + 0.39 * wind * ripple + 0.52 * t * wind * flag);
      rot.setFromEuler(angles.set(-lift, roll, lean));
      offset
        .copy(steps[k])
        .multiplyScalar(j === 0 ? width : scale)
        .applyQuaternion(rot);
      // Keep the centre line on the walking side where the cloth meets the mesh.
      if (head.z + offset.z < 0.013) {
        const z = 0.013 - head.z;
        const flat = Math.hypot(offset.x, offset.y);
        const remaining = Math.sqrt(Math.max(0, offset.lengthSq() - z * z));
        if (flat > 0) offset.multiplyScalar(remaining / flat);
        offset.z = z;
      }
      head.add(offset);
      put(data, index + k * 8, width);
    }
  }
}

export type PoseBuffer = Float32Array<ArrayBuffer>;
export type PoseTexture = T.DataTexture & { image: { data: PoseBuffer } };
export function loom(columns = 1) {
  const data = new Float32Array(WIDTH * 4 * 3 * CAPACITY);
  const texture = new T.DataTexture(
    data,
    WIDTH * columns,
    (CAPACITY * 3) / columns,
    T.RGBAFormat,
    T.FloatType,
  );
  return { data, texture: texture as PoseTexture };
}

export interface Presentation {
  current: T.IUniform<PoseTexture>;
  prior: T.IUniform<PoseTexture>;
  fraction: T.IUniform<number>;
}

// The linear path certified by the independent swept-face tests is the
// line between the final *vertices*. Mixing rotations would take an arc.
const transform = `
attribute float seam,cutWidth,inkTile;
attribute vec4 peg;
uniform highp sampler2D spines,priorSpines;
uniform float poseMix;
vec3 turn(vec4 q,vec3 v){
  return v+2.*cross(q.xyz, cross(q.xyz,v)+q.w*v);
}
vec4 sampleRow(highp sampler2D pose,int n){
  #ifdef PAGE_POSES
    int tile=int(inkTile);
    return texelFetch(pose,ivec2(2*int(seam)+n+${WIDTH}*(tile%${poseColumns}),tile/${poseColumns}),0);
  #else
    return texelFetch(pose,ivec2(2*int(seam)+n,int(peg.w)),0);
  #endif
}
vec3 clothVertex(vec4 pivot,vec4 rotation){
  vec3 section=turn(rotation,position*abs(cutWidth));
  if(seam>0.) section.z*=pivot.w;
  return pivot.xyz+section;
}
vec3 clothNormal(vec4 pivot,vec4 rotation,vec3 source){
  vec3 n=turn(rotation,source);
  if(seam>0.){
    float station=seam>25. ? seam-26. : seam-1.;
    n.xy*=mix(sqrt(pivot.w),pivot.w,smoothstep(1.,4.,station));
    n=normalize(n);
  }
  return n;
}
`;

// Identical cross sections drive the colour and shadow passes.
export function folded<M extends T.Material>(
  material: M,
  poses: Presentation,
  u: {
    rain: T.IUniform<number>;
    snow: T.IUniform<number>;
    night?: T.IUniform<number>;
  },
  atlas?: { texture: T.IUniform<T.DataArrayTexture>; fibres: T.DataTexture },
) {
  const pages = poses.current.value.image.width > WIDTH;
  material.customProgramCacheKey = () => "cloth-frame-v6-" + Number(pages);
  material.onBeforeCompile = (shader) => {
    if (atlas) {
      shader.uniforms.writing = atlas.texture;
      shader.uniforms.fibres = { value: atlas.fibres };
    }
    shader.uniforms.spines = poses.current;
    shader.uniforms.priorSpines = poses.prior;
    shader.uniforms.poseMix = poses.fraction;
    shader.uniforms.rain = u.rain;
    shader.uniforms.snow = u.snow;
    shader.uniforms.night = u.night ?? { value: 0 };
    shader.vertexShader =
      (pages ? "#define PAGE_POSES\n" : "") +
      transform +
      shader.vertexShader
        .replace(
          "#include <beginnormal_vertex>",
          `
        #include <beginnormal_vertex>
        vec3 faceNow=clothNormal(sampleRow(spines,0),sampleRow(spines,1),objectNormal);
        if(poseMix<1. && seam>0.){
          vec3 before=clothNormal(sampleRow(priorSpines,0),sampleRow(priorSpines,1),objectNormal);
          faceNow=mix(before,faceNow,poseMix);
        }
        objectNormal=faceNow;
      `,
        )
        .replace(
          "#include <begin_vertex>",
          `
        vec3 pointNow=clothVertex(sampleRow(spines,0),sampleRow(spines,1));
        if(poseMix<1. && seam>0.){
          vec3 before=clothVertex(sampleRow(priorSpines,0),sampleRow(priorSpines,1));
          pointNow=mix(before,pointNow,poseMix);
        }
        vec3 transformed=peg.xyz+pointNow;
      `,
        );
    if (!atlas) return;
    shader.vertexShader =
      "varying vec2 threadUv; varying vec2 weave; flat varying float writtenRow;\n" +
      shader.vertexShader.replace(
        "#include <uv_vertex>",
        `#include <uv_vertex>
        weave=uv;
        writtenRow=cutWidth<0.?inkTile:-1.;
        // Original UV bands are .001-.009 for the knot, .02-.08 for
        // the short tail and .1-1 for the longer writing surface.
        float runs=seam<.5 ? (uv.y-.001)*145. : seam<25.5 ? (uv.y-.1)*5.9 : (uv.y-.02)*52.;
        threadUv=vec2(uv.x,runs)+fract(peg.xy*vec2(7.2,16.37));`,
      );
    shader.fragmentShader =
      inkHeader +
      "\nvarying vec2 threadUv; uniform sampler2D fibres; uniform float rain,snow,night;\n" +
      shader.fragmentShader
        .replace(
          "#include <color_fragment>",
          `
        #include <color_fragment>
        float fibre = texture(fibres,threadUv).r-.5;
        float edge = min(weave.x,1.-weave.x);
        float pixel = max(fwidth(weave.x),.001);
        float bound = 1.-smoothstep(.012,.032+pixel,edge);
        float piping = 1.-smoothstep(.004,.012+pixel,abs(edge-.036));
        float detail = 1.-smoothstep(.035,.19,pixel);
        float s=weave.y>.09?(weave.y-.1)/.9:(weave.y-.02)/.06;
        float throat = smoothstep(.0,.19,s);
        float fold = weave.y<.015 ? .89 : mix(.69,1.,throat);
        float stitch=(.085*piping-.17*bound)*detail;
        diffuseColor.rgb*=fold*(1.+stitch+.82*fibre-.115*rain);
        ${inkFragment}
      `,
        )
        .replace(
          "#include <lights_fragment_begin>",
          `
        float light=1.;
        #if defined(USE_SHADOWMAP) && NUM_DIR_LIGHT_SHADOWS > 0
          DirectionalLightShadow shade=directionalLightShadows[0];
          if(shade.shadowIntensity > .001){
            vec4 coord=vDirectionalShadowCoord[0];
            #ifdef SHADOWMAP_TYPE_BASIC
              // The 512px map on entry-level hardware covers more than
              // half a ribbon per texel. Filter comparisons, never depth.
              vec3 uvz=coord.xyz/coord.w;
              if(all(greaterThanEqual(uvz, vec3(0.))) && all(lessThanEqual(uvz, vec3(1.)))){
                vec2 cell=uvz.xy*shade.shadowMapSize-.5;
                vec2 f=fract(cell);
                vec2 texel=1./shade.shadowMapSize;
                vec2 corner=(floor(cell)+.5)*texel;
                vec4 depth=vec4(
                  textureLod(directionalShadowMap[0],corner,0.).r,
                  textureLod(directionalShadowMap[0],corner+vec2(texel.x,0.),0.).r,
                  textureLod(directionalShadowMap[0],corner+vec2(0.,texel.y),0.).r,
                  textureLod(directionalShadowMap[0],corner+texel,0.).r);
                vec4 pass=step(vec4(uvz.z+shade.shadowBias),depth);
                vec2 row=mix(pass.xz,pass.yw,f.x);
                light=mix(1.,mix(row.x,row.y,f.y),shade.shadowIntensity*.79);
              }
            #else
              light=getShadow(directionalShadowMap[0],shade.shadowMapSize,
                shade.shadowIntensity,shade.shadowBias,shade.shadowRadius,coord);
            #endif
          }
        #endif
        // The shore has a single shadow-casting sun. Reuse its visibility
        // for the surface and transmitted light instead of sampling twice.
        #define getShadow(mapArg,sizeArg,amountArg,biasArg,radiusArg,coordArg) light
        #include <lights_fragment_begin>
        #undef getShadow
      `,
        )
        .replace(
          "#include <opaque_fragment>",
          `
        vec3 view=normalize(vViewPosition);
        float facing=clamp(abs(dot(normal,view)),0.,1.);
        float grazing=1.-facing;
        vec3 through = mat3(viewMatrix)*normalize(vec3(-.47,-.35,1.));
        float transmission=max(0.,dot(normal,through));
        float skyward=dot(normal,mat3(viewMatrix)*vec3(0.,1.,0.));
        float sun=(1.-.86*rain-.68*snow)*(1.-night);
        // Thin dyed cloth transmits warm light. Keep grazing glints broad
        // and tinted, particularly on edge-on strips viewed from the path.
        float openSky=.82+.18*skyward;
        float scatter=(.23+.44*sun*transmission)*(.53+.47*light)*(1.-.77*night);
        outgoingLight*=vec3(.56,.70,.81)*openSky*(.76+.24*light);
        outgoingLight+=diffuseColor.rgb*mix(vec3(.69,.80,.95),vec3(1.15,1.,.89),sun)*scatter;
        outgoingLight+=mix(diffuseColor.rgb,vec3(.95,.93,.89),.36)
                     *(.028+.075*sun)*grazing*grazing*(.65+.35*light)*(1.-.48*night);
        #include <opaque_fragment>
      `,
        );
  };
  return material;
}
