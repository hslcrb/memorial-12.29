import * as T from "three";
import type { ShoreUniforms } from "./weather.ts";
import { markerClearing, coastLevels } from "./coast-lod.ts";

// Evaluate one continuous field for soil, shale and rooted plants. Displacing
// the edges by tile index would open a crack at each six-metre boundary.
const bank = `
float station = modelMatrix[3].x + position.x;
float path = smoothstep(.17, 1., position.z);
float dune = smoothstep(3.4, 6.9, position.z);
float curl = sin(station*.39+1.8);
float drift = sin(station*.73+position.z*.18);
transformed.z += path * (.24*curl+.11*drift+.08*sin(station*.91));
transformed.y += path * (.024*drift+.009*sin(station*1.65+position.z));
transformed.y += dune * (.49*sin(station*.34)+.22*curl-.17);
transformed.x += path * (.16*drift+.076*sin(station*.55+position.z));
`;

const blades = `
// A culm and all its side branches share one phase. Different stems
// feel the same travelling squall but respond with their own lag.
float seed = fract(_shoot + modelMatrix[3].x*.0736);
float pulse = clockTime * 2.75 - station * 2.1;
float flutter = sin(clockTime*(3.8+2.4*seed)+seed*17.-1.3*_bend);
float breeze = sin(pulse+.85*seed-.61*_bend)+.38*flutter;
float lean = (.075+.045*breeze)*wind;
float free = _bend*_bend;
transformed.x += free*lean + _bend*(.18*seed-.086);
transformed.z += _bend*(.077*sin(seed*25.)+.031*wind*sin(pulse+seed*6.));
transformed.y += _bend*(.36*seed-.16-.025*wind)-free*lean*lean;
`;

const sandUV = `
// Disturb colour, roughness and normals together. The second UV set
// keeps the contact shadows tied to each stone and tuft.
vec2 ripple = vec2(.043, .079)*station
    + .051*vec2(sin(station*.67+position.z), cos(station*1.64));
vMapUv += ripple;
vNormalMapUv += ripple;
vRoughnessMapUv += ripple;
vBank = vec3(station, transformed.y, transformed.z);
`;

const soil = `
float fleck = texture2D(noiseField,vBank.xz*.27).b;
float mineral = texture2D(noiseField,vBank.xz*vec2(.04,.089)).b;
float wet = clamp(.39 - vBank.y*3.7 + .44*(fleck-.5),0.,1.);
diffuseColor.rgb *= (.82+.31*mineral+.15*(fleck-.5))*(1.-rain*(.19+.43*wet));
diffuseColor.rgb *= mix(vec3(.88,.92,.95),vec3(1.04,.97,.86),fleck);
diffuseColor.rgb = mix(diffuseColor.rgb,vec3(.79,.78,.76),
                      snow*.53*smoothstep(.29,.84, fleck + .4*(mineral-.5)));
`;

function adapt<M extends T.Material>(
  material: M,
  name: string,
  u: Partial<ShoreUniforms>,
  depth = false,
) {
  const plant = name === "Grass" || name === "Reeds";
  const earth = name === "Ground";
  material.customProgramCacheKey = () =>
    "verge-" + name + (depth ? "-depth" : "");
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, u);
    const stem = plant
      ? "attribute float _bend, _shoot; uniform float wind, clockTime;\n"
      : "";
    const vary = earth ? "varying vec3 vBank;\n" : "";
    shader.vertexShader =
      stem +
      vary +
      shader.vertexShader.replace(
        "#include <begin_vertex>",
        "#include <begin_vertex>\n" +
          bank +
          (plant ? blades : "") +
          (earth ? sandUV : ""),
      );
    if (depth) return;
    shader.fragmentShader =
      "uniform float rain, snow;\n" +
      vary +
      (earth ? "uniform sampler2D noiseField;\n" : "") +
      shader.fragmentShader;
    if (earth) {
      shader.fragmentShader = shader.fragmentShader
        .replace(
          "#include <color_fragment>",
          "#include <color_fragment>\n" + soil,
        )
        .replace(
          "#include <roughnessmap_fragment>",
          "#include <roughnessmap_fragment>\nroughnessFactor *= 1.-rain*(.21+.52*wet);",
        );
    }
    if (plant) {
      shader.fragmentShader = shader.fragmentShader.replace(
        "#include <opaque_fragment>",
        `float scatter=pow(max(0.,dot(normalize(vViewPosition),
            normalize(mat3(viewMatrix)*vec3(-.47,-.35,1.)))),3.);
        outgoingLight+=diffuseColor.rgb*scatter*(.28-.25*rain);
        outgoingLight*=1.-.23*rain;
        #include <opaque_fragment>`,
      );
    }
  };
  return material;
}

export function prepareMarsh(
  coast: T.Object3D,
  u: Partial<ShoreUniforms>,
  compact = false,
) {
  const depths = new Map<string, T.MeshDepthMaterial>();
  const levels = new Map<string, T.BufferGeometry[]>();
  const clearing = new Map<string, T.BufferGeometry[]>();
  for (const mesh of coast.children) {
    if (
      !(mesh instanceof T.Mesh) ||
      !(mesh.material instanceof T.MeshStandardMaterial)
    )
      continue;
    const { name, material } = mesh;
    const geometry: T.BufferGeometry = mesh.geometry;
    for (const map of [
      material.map,
      material.normalMap,
      material.roughnessMap,
    ]) {
      if (map) map.anisotropy = name === "Reeds" ? 2 : compact ? 4 : 8;
    }
    if (name === "Wire") levels.set(name, coastLevels(name, geometry));
    if (!["Reeds", "Grass", "Rocks", "Ground"].includes(name)) continue;
    adapt(material, name, u);
    // Include the full range of wind and contour displacement when culling.
    geometry.computeBoundingSphere();
    if (geometry.boundingSphere) geometry.boundingSphere.radius += 1.5;
    if (name !== "Rocks") levels.set(name, coastLevels(name, geometry));
    if (name === "Reeds" || name === "Grass")
      clearing.set(name, coastLevels(name, markerClearing(geometry)));
    if (name !== "Ground") {
      const depth = new T.MeshDepthMaterial({
        depthPacking: T.RGBADepthPacking,
        side: material.side,
      });
      depths.set(name, adapt(depth, name, u, true));
    }
  }
  function dress(group: T.Object3D) {
    for (const m of group.children) {
      if (depths.has(m.name)) m.customDepthMaterial = depths.get(m.name);
    }
    dress.lod(group, 0, 0);
  }
  dress.lod = (group: T.Object3D, range: number, level: number) => {
    // A visitor can stand on the border between two spans. Keep both
    // neighbours at full detail to avoid changing the cloth's contact mesh.
    const detail =
      range <= 1 ? 0 : range >= (level === 0 ? 5 : level === 1 ? 4 : 3) ? 2 : 1;
    for (const m of group.children) {
      if (m.name === "Wire" || m.name === "Grass" || m.name === "Rocks")
        m.visible = range <= 5 - level;
      if (m.name === "Reeds") m.visible = range <= 7 - level;
      const variants =
        (group.position.x === 0 && clearing.get(m.name)) || levels.get(m.name);
      if (variants && m instanceof T.Mesh) m.geometry = variants[detail];
    }
  };
  dress.dispose = () => {
    for (const material of depths.values()) material.dispose();
    const all = new Set([...clearing.values(), ...levels.values()].flat());
    for (const geometry of all) geometry.dispose();
  };
  return dress;
}
