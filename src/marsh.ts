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

// The glTF soil and plants are dielectrics. Their diffuse environment is
// the last (8 px) mip of the compact evening plate. A quadratic in the
// world normal fits all six faces. See scripts/irradiance.ts for the fit.
// Sample the real, sharp reflection for wet soil. On rough surfaces the
// reflected ray also approaches the normal as roughness approaches one.
const shoreLight = `
#ifdef ENVMAP_TYPE_PMREM
vec3 coastalLight(vec3 n) {
  return vec3(.23600,.32978,.43288)
    + n.x * vec3(.11199,.06665,.02509)
    + n.y * vec3(.06765,.09588,.12506)
    + n.z * vec3(.07258,.05685,.03862)
    + (n.x*n.y) * vec3(.00961,.00357,-.00231)
    + (n.y*n.z) * vec3(.00200,.00026,-.00148)
    + (n.x*n.z) * vec3(.04876,.03738,.02655)
    + (n.x*n.x-n.z*n.z) * vec3(.01227,.00949,.00634)
    - (3.*n.y*n.y-1.) * vec3(.02922,.02408,.01572);
}
#endif
`;
const indirect = `
#ifdef ENVMAP_TYPE_PMREM
  vec3 nWorld = transformNormalByInverseViewMatrix(geometryNormal, viewMatrix);
  vec3 bounced = coastalLight(nWorld) * envMapIntensity;
  irradiance += PI * bounced;
  if (material.roughness < .76) {
    radiance += getIBLRadiance(geometryViewDir, geometryNormal, material.roughness);
  } else {
    vec3 reflection = reflect(-geometryViewDir,geometryNormal);
    reflection = normalize(mix(reflection,geometryNormal,pow4(material.roughness)));
    radiance += coastalLight(transformDirectionByInverseViewMatrix(reflection, viewMatrix)) * envMapIntensity;
  }
#endif
`;

function adapt<M extends T.Material>(
  material: M,
  name: string,
  u: Partial<ShoreUniforms>,
  depth = false,
  entry = false,
) {
  const plant = name === "Grass" || name === "Reeds";
  const earth = name === "Ground";
  material.customProgramCacheKey = () =>
    "verge-" + name + (depth ? "-depth" : entry ? "-entry" : "");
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
      "uniform float rain, snow, night;\n" +
      vary +
      (earth ? "uniform sampler2D noiseField;\n" : "") +
      shader.fragmentShader;
    if (entry) {
      shader.fragmentShader =
        shoreLight +
        shader.fragmentShader
          .replace(
            "#include <metalnessmap_fragment>",
            "const float metalnessFactor = 0.;",
          )
          .replace("#include <lights_fragment_maps>", indirect);
    }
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
        outgoingLight+=diffuseColor.rgb*scatter*(.28-.25*rain)*(1.-.90*night);
        outgoingLight*=1.-.23*rain;
        #include <opaque_fragment>`,
      );
    }
  };
  return material;
}

// A shadow can still be on the path when its caster has left the screen.
// Intersect the allowed light travel interval across all six camera planes.
// Each plane sees the support point of the box, translated along (-.47,-h,1).
export function inView(
  frustum: T.Frustum,
  box: T.Box3,
  cast: boolean,
  h: number,
) {
  if (!cast) return frustum.intersectsBox(box);
  let begin = 0,
    end = Math.max(0, (box.max.y + 0.55) / h);
  const { min, max } = box;
  for (const plane of frustum.planes) {
    const { x, y, z } = plane.normal;
    const edge =
      plane.constant +
      x * (x > 0 ? max.x : min.x) +
      y * (y > 0 ? max.y : min.y) +
      z * (z > 0 ? max.z : min.z);
    const rate = z - 0.47 * x - h * y;
    if (rate > 0) begin = Math.max(begin, -edge / rate);
    else if (rate < 0) end = Math.min(end, -edge / rate);
    else if (edge < 0) return false;
    if (begin > end) return false;
  }
  return true;
}

// Build conservative boxes for complete source triangles. Vertex attributes,
// shade, UVs and the Blender diagonals do not change as a cell enters view.
function patches(geometry: T.BufferGeometry, name: string) {
  const { position: p, _bend: bend } = geometry.attributes;
  const idx = geometry.index!.array;
  const cells = new Map<number, { box: T.Box3; ids: number[]; flex: number }>();
  const point = new T.Vector3();
  const fence = name === "Frame" || name === "Wire";
  // Compact Ground and Rocks never cast shadows. The opaque 430 × 155 m
  // base in shore.ts starts at z = -1.5 and its top is at y = -.22.
  // For every eye (h, d), the ray to (y, z) crosses that top at
  // d - (d - z) * (h + .22) / (h - y). Its minimum occurs at h = 1.65,
  // d = .62, including walking, replay bob, reading and marker views.
  // Leave 10 cm at the edge and 8 cm of depth clearance. Eight spans
  // put |x| at most 52 m from the base centre. The bank shader is still
  // below z = .17. All tests are linear, so three corners cover a face.
  let buried: Uint8Array | undefined;
  if (name === "Ground" || name === "Rocks") {
    buried = new Uint8Array(p.count);
    for (let i = 0; i < p.count; i++) {
      const y = p.getY(i),
        z = p.getZ(i);
      if (
        Math.abs(p.getX(i)) <= 4 &&
        y > -5 &&
        y < -0.3 &&
        z < 0.16 &&
        (0.62 - z) * 1.87 < (1.65 - y) * 2.02
      )
        buried[i] = 1;
    }
  }
  for (let i = 0; i < idx.length; i += 3) {
    const a = idx[i];
    if (buried?.[a] && buried[idx[i + 1]] && buried[idx[i + 2]]) continue;
    const key =
      Math.floor(p.getX(a) * (fence ? 3 : 1)) * 64 + Math.floor(p.getZ(a));
    let cell = cells.get(key);
    if (!cell) cells.set(key, (cell = { box: new T.Box3(), ids: [], flex: 0 }));
    for (let j = i; j < i + 3; j++) {
      const id = idx[j];
      cell.ids.push(id);
      cell.box.expandByPoint(point.fromBufferAttribute(p, id));
      if (bend) cell.flex = Math.max(cell.flex, bend.getX(id));
    }
  }
  return Array.from(cells.values(), ({ box, ids, flex: b }) => {
    // Bounds of bank + blades above, including a gust of strength 2.2.
    if (!fence)
      box.expandByVector(
        new T.Vector3(
          0.24 + 0.1 * b + 0.31 * b * b,
          (box.max.z > 3.4 ? 0.92 : 0.04) + 0.23 * b + 0.1 * b * b,
          0.44 + 0.15 * b,
        ),
      );
    return { box, ids: Uint16Array.from(ids) };
  });
}

function clipping(coast: T.Object3D) {
  const cache = new Map<T.BufferGeometry, ReturnType<typeof patches>>();
  const capacities = new Map<string, number>();
  for (const mesh of coast.children)
    if (mesh instanceof T.Mesh && mesh.geometry.index)
      capacities.set(mesh.name, mesh.geometry.index.count);
  const pool = new Map<string, T.BufferGeometry[]>();
  const entries = new Map<
    T.Mesh,
    {
      source: T.BufferGeometry;
      enabled: boolean;
      out?: T.BufferGeometry;
      last?: T.BufferGeometry;
      mask: boolean[];
    }
  >();
  const world = new T.Box3();
  function use(mesh: T.Mesh) {
    const source: T.BufferGeometry = mesh.geometry;
    if (!source.index || source.attributes.position.count >= 65536) return;
    if (!cache.has(source)) {
      cache.set(source, patches(source, mesh.name));
      capacities.set(
        mesh.name,
        Math.max(source.index.count, capacities.get(mesh.name) ?? 0),
      );
    }
    const state = entries.get(mesh);
    if (state) {
      state.source = source;
      state.enabled = mesh.visible;
    } else entries.set(mesh, { source, enabled: mesh.visible, mask: [] });
  }
  function trim(group: T.Object3D, frustum: T.Frustum, sun: number) {
    for (const m of group.children) {
      if (!(m instanceof T.Mesh)) continue;
      const state = entries.get(m);
      if (!state || !state.enabled) continue;
      const { source, mask } = state,
        cells = cache.get(source)!;
      let changed = state.last !== source,
        count = 0;
      for (let i = 0; i < cells.length; i++) {
        const cell = cells[i];
        world.copy(cell.box).translate(group.position);
        const visible = inView(frustum, world, m.castShadow, sun);
        if (mask[i] !== visible) changed = true;
        mask[i] = visible;
        if (visible) count += cell.ids.length;
      }
      m.visible = count > 0;
      state.last = source;
      if (!count || count === source.index!.count) {
        m.geometry = source;
        continue;
      }
      if (!state.out) {
        const out = (state.out =
          pool.get(m.name)?.pop() ?? new T.BufferGeometry());
        for (const [key, value] of Object.entries(source.attributes))
          out.setAttribute(key, value);
        out.boundingSphere = source.boundingSphere;
        changed = true;
      }
      const out = (m.geometry = state.out);
      if (!changed) continue;
      // One reusable index per visible mesh, not one draw call per cell.
      if (!out.index) {
        const full = capacities.get(m.name) ?? source.index!.count;
        out.setIndex(
          new T.BufferAttribute(new Uint16Array(full), 1).setUsage(
            T.DynamicDrawUsage,
          ),
        );
      }
      const index = out.index!;
      let k = 0;
      for (let j = 0; j < cells.length; j++) {
        if (!mask[j]) continue;
        const ids = cells[j].ids;
        index.array.set(ids, k);
        k += ids.length;
      }
      index.clearUpdateRanges();
      index.addUpdateRange(0, k);
      index.needsUpdate = true;
      out.setDrawRange(0, k);
    }
  }
  function release(group: T.Object3D) {
    for (const m of group.children) {
      if (!(m instanceof T.Mesh)) continue;
      const state = entries.get(m);
      if (!state) continue;
      if (state.out) {
        if (!pool.has(m.name)) pool.set(m.name, []);
        pool.get(m.name)!.push(state.out);
      }
      entries.delete(m);
    }
  }
  function dispose() {
    for (const list of pool.values()) for (const geo of list) geo.dispose();
    for (const state of entries.values()) state.out?.dispose();
    entries.clear();
    cache.clear();
    pool.clear();
  }
  return { use, trim, release, dispose };
}

export function prepareMarsh(
  coast: T.Object3D,
  u: Partial<ShoreUniforms>,
  compact = false,
  entry = false,
) {
  const crop = clipping(coast);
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
    if (material.metalness === 0) material.metalnessMap = null;
    adapt(material, name, u, false, entry && material.metalness === 0);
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
  dress.trim = crop.trim;
  dress.release = crop.release;
  dress.casts = (name: string, level: number) =>
    name !== "Ground" &&
    (!compact ||
      (name !== "Grass" &&
        name !== "Rocks" &&
        (level !== 2 || name !== "Reeds")));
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
      if (!(m instanceof T.Mesh) || !m.name) continue;
      m.visible = true;
      if (m.name === "Wire" || m.name === "Grass" || m.name === "Rocks")
        m.visible = range <= 5 - level;
      if (m.name === "Reeds") m.visible = range <= 7 - level;
      const variants =
        (group.position.x === 0 && clearing.get(m.name)) || levels.get(m.name);
      if (variants) {
        const plant = m.name === "Reeds" || m.name === "Grass";
        const grade =
          compact && plant && level === 2 ? Math.min(detail + 1, 2) : detail;
        m.geometry = variants[grade];
      } else if (compact) {
        const original = coast.getObjectByName(m.name);
        if (original instanceof T.Mesh) m.geometry = original.geometry;
      }
      if (compact) crop.use(m);
    }
  };
  dress.dispose = () => {
    crop.dispose();
    for (const material of depths.values()) material.dispose();
    const all = new Set([...clearing.values(), ...levels.values()].flat());
    for (const geometry of all) geometry.dispose();
  };
  return dress;
}
