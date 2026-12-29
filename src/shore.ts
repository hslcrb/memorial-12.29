import * as T from "three";
import type { Anchor } from "./slots.ts";
import type { Pattern, Tie } from "./cloth.ts";
import type { ShoreUniforms } from "./weather.ts";
import type { Ribbon } from "./shared.ts";
import { prepareMarsh, inView } from "./marsh.ts";
import {
  CAPACITY,
  segmentAt,
  anchors,
  closestFree,
  key,
  SKY,
} from "./slots.ts";
import {
  cutPattern,
  makeTie,
  folded,
  styleOf,
  ROWS,
  poseColumns,
} from "./cloth.ts";

import { weaveMap } from "./weave.ts";
import { makeAtlas, inkPageSize } from "./inscription.ts";
import { simulation } from "./simulation.ts";
import { simplifyPattern } from "./mobile-weave.ts";

// Use the same base sky blue for every existing strip. A weathered edge and a
// light-facing fold scatter more light than freshly exposed cloth.
function tint(a: Anchor, written: boolean) {
  const age = 0.5 + 0.5 * Math.sin(a.twist * 36 + a.seed * 57);
  const dye = new T.Color(written ? 0xffffff : SKY);
  const fade = 0.09 + 0.32 * age * age;
  if (written) dye.setRGB(1 + 2.7 * fade, 1 + 0.67 * fade, 1 + 0.14 * fade);
  else dye.lerp(new T.Color(0.89, 0.95, 1), fade);
  return dye.multiplyScalar(0.94 + 0.135 * Math.cos(13 * a.seed + a.y * 3.8));
}

function batch(
  pattern: Pattern,
  mat: T.Material,
  depth: T.MeshDepthMaterial,
  count: number,
) {
  const geo = new T.InstancedBufferGeometry();
  geo.setIndex(pattern.geometry.index);
  for (const [k, attr] of Object.entries(pattern.geometry.attributes))
    geo.setAttribute(k, attr);
  // These values change together when a strand enters/leaves the view.
  // One dynamic update per affected cut instead of separate buffer writes.
  const instances = new T.InstancedInterleavedBuffer(
    new Float32Array(9 * count),
    9,
  ).setUsage(T.DynamicDrawUsage);
  geo.setAttribute("peg", new T.InterleavedBufferAttribute(instances, 4, 0));
  geo.setAttribute("color", new T.InterleavedBufferAttribute(instances, 3, 4));
  geo.setAttribute(
    "cutWidth",
    new T.InterleavedBufferAttribute(instances, 1, 7),
  );
  geo.setAttribute(
    "inkTile",
    new T.InterleavedBufferAttribute(instances, 1, 8),
  );
  geo.boundingSphere = new T.Sphere(new T.Vector3(0, 0.8, 0.16), 4.15);
  geo.instanceCount = 0;
  const m = Object.assign(new T.Mesh(geo, mat), {
    instances,
    cameraCount: 0,
    shadowCount: 0,
  });
  // A knot outside the camera can still cast into view. Keep it behind
  // the camera-visible prefix; the depth pass alone visits that suffix.
  m.onBeforeShadow = () => {
    geo.instanceCount = m.shadowCount;
  };
  m.onAfterShadow = () => {
    geo.instanceCount = m.cameraCount;
  };
  m.matrixAutoUpdate = false;
  m.castShadow = m.receiveShadow = true;
  m.customDepthMaterial = depth;
  return m;
}

type Bundle = ReturnType<typeof batch>;
function place(
  mesh: Bundle,
  tie: Tie,
  color: T.Color,
  written: boolean,
  tile: number,
) {
  const { peg, color: rgb, cutWidth } = mesh.geometry.attributes;
  const i = mesh.geometry.instanceCount++;
  peg.setXYZW(i, tie.root.x, tie.root.y, tie.root.z, tie.row);
  rgb.setXYZ(i, color.r, color.g, color.b);
  cutWidth.setX(i, written ? -tie.width : tie.width);
  mesh.geometry.attributes.inkTile.setX(i, tile);
}

// Two low-resolution strands per knot in the haze. They keep the close mesh's
// lengths. Same-level ends share the drift of the air at each drop height.
// A constant plane per peg level keeps distant layers in stable order.
function farFabric(u: ShoreUniforms, compact: boolean) {
  const mat = new T.MeshStandardMaterial({
    roughness: 0.71,
    side: T.DoubleSide,
  });
  mat.onBeforeCompile = (shader) => {
    shader.fragmentShader = shader.fragmentShader.replace(
      "#include <opaque_fragment>",
      "outgoingLight*=vec3(.57,.68,.78);\n#include <opaque_fragment>",
    );
    Object.assign(shader.uniforms, u);
    shader.vertexShader =
      "uniform float clockTime,wind;\n" +
      shader.vertexShader.replace(
        "#include <begin_vertex>",
        `
      #include <begin_vertex>
      float station=modelMatrix[3].x+instanceMatrix[3].x;
      float h=-position.y*instanceMatrix[1].y;
      float pulse=sin(clockTime*2.75-station*.64-h*1.3);
      transformed.x+=h*wind*(.28+.13*pulse+.035*sin(h*8.+station*.3))/instanceMatrix[0].x;
    `,
      );
  };
  return {
    mat,
    geo: new T.PlaneGeometry(1, 1, 1, compact ? 3 : 6).translate(0, -0.5, 0),
  };
}

export function makeShore(
  scene: T.Scene,
  coast: T.Object3D,
  air: T.Object3D,
  u: ShoreUniforms,
  messages: ReadonlyMap<string, Ribbon>,
  compact = false,
  invalidate: () => void = () => {},
  initialBudget = compact ? 1 : 0,
) {
  const dressBank = prepareMarsh(coast, u, compact);
  const base = new T.Mesh(
    new T.BoxGeometry(430, 0.2, 155),
    new T.MeshBasicMaterial({ color: 0xb69973 }),
  );
  base.position.set(0, -0.32, 76);
  const far = new T.Mesh(
    new T.BoxGeometry(154, 1.31, 0.045),
    new T.MeshBasicMaterial({ color: 0x89aabb }),
  );
  // These fogged horizon fillers use unlit materials. Tint the narrow
  // gaps under the reeds as well as the final spans under moonlight.
  const sand = base.material.color.clone(),
    metal = far.material.color.clone();
  const sandNight = new T.Color(0x242b35),
    metalNight = new T.Color(0x354866);
  const other = far.clone();
  scene.add(base, far, other);

  const patterns = Array.from({ length: 16 }, (_, i) => {
    const mesh = air.getObjectByName("Ribbon" + (i || ""));
    if (!(mesh instanceof T.Mesh)) throw Error("Missing Blender ribbon " + i);
    return cutPattern(mesh.geometry);
  });
  if (compact) patterns.forEach(simplifyPattern);
  const atlas = { ...makeAtlas(), fibres: weaveMap() },
    physics = simulation(patterns, invalidate, compact);
  physics.setBudget(initialBudget);
  let data = physics.current.value.image.data,
    prior = data,
    blend = 1,
    visible = new Set<Anchor>(),
    layout: Anchor[] = [],
    level = initialBudget;
  // Preserve the custom fibre highlight and transmission terms on every
  // tier. For the low-memory entry tier use diffuse lighting under them.
  const satin =
    initialBudget === 2
      ? new T.MeshLambertMaterial({
          side: T.DoubleSide,
          vertexColors: true,
        })
      : new T.MeshStandardMaterial({
          roughness: 0.85,
          metalness: 0,
          side: T.DoubleSide,
          vertexColors: true,
        });
  const sky = folded(satin, physics, u, atlas);
  const depth = folded(
    new T.MeshDepthMaterial({
      depthPacking: T.RGBADepthPacking,
      side: T.DoubleSide,
    }),
    physics,
    u,
  );
  const distant = farFabric(u, compact);
  const dummy = new T.Object3D();
  interface Strand {
    tie: Tie;
    motion?: Anchor;
    label: string;
    color: T.Color;
    entry?: Ribbon;
    // 0 outside, 1 on camera, 2 shadow caster only.
    pass: number;
    occupied: boolean;
    cut: number;
    tile: number;
  }
  interface Span {
    group: T.Object3D;
    light: T.InstancedMesh;
    bundles: Bundle[];
    strands: Strand[];
    ordered: Strand[];
    near: boolean;
    initialized: boolean;
    cast: boolean;
    detail: number;
    dirty: boolean;
  }
  const tiles = new Map<number, Span>();
  // Only three spans have near cloth. Reuse the same instance buffers
  // as the camera crosses a seam, including on a jump several spans away.
  const pool: Bundle[][] = [];
  let center = NaN;
  const list: Anchor[] = [],
    active: Strand[] = [];
  const frustum = new T.Frustum(),
    matrix = new T.Matrix4();
  const bounds = new T.Box3();
  // A section turns rigidly about its solved pivot. Its support fits a
  // sphere of the undeformed vertex radius; the solver only contracts Z.
  // This also covers knots (row zero) and the edges of handwritten strips.
  const radii = patterns.map(({ geometry }) => {
    const p = geometry.attributes.position;
    let radius = 0;
    for (const id of geometry.index.array)
      radius = Math.max(radius, Math.hypot(p.getX(id), p.getY(id), p.getZ(id)));
    return radius;
  });
  const supports = Array.from({ length: CAPACITY * 3 }, () => new T.Box3());
  function measure({ tie, tile }: Strand) {
    const { root, row, a } = tie;
    const start = tile * ROWS * 8;
    let xl = 0,
      yl = 0,
      zl = 0,
      xh = 0,
      yh = 0,
      zh = 0;
    // Enclose both endpoints, including the dark side of the shadow.
    // The vertex shader can only place an intervening vertex inside this box.
    for (let k = start + 8; k < start + ROWS * 8; k += 8) {
      xl = Math.min(xl, data[k], prior[k]);
      xh = Math.max(xh, data[k], prior[k]);
      yl = Math.min(yl, data[k + 1], prior[k + 1]);
      yh = Math.max(yh, data[k + 1], prior[k + 1]);
      zl = Math.min(zl, data[k + 2], prior[k + 2]);
      zh = Math.max(zh, data[k + 2], prior[k + 2]);
    }
    const box = supports[row];
    const x = root.x + a.segment * 6;
    box.min.set(x + xl, root.y + yl, root.z + zl);
    box.max.set(x + xh, root.y + yh, root.z + zh);
    box.expandByScalar(radii[styleOf(a)] * tie.width + 0.018);
  }

  function upload(span: Span, clip: boolean, moved: boolean, sun: number) {
    if (!compact && !span.dirty) return;
    const { bundles, strands } = span;
    let dirty = span.dirty ? 0xffff : 0;
    for (const strand of strands) {
      const { tie, occupied } = strand;
      if (clip && occupied && (span.dirty || moved)) measure(strand);
      const box = supports[tie.row];
      const pass = !occupied
        ? 0
        : !clip || frustum.intersectsBox(box)
          ? 1
          : span.cast && inView(frustum, box, true, sun)
            ? 2
            : 0;
      if (compact && pass)
        physics.needed[Math.floor(strand.tile / poseColumns)] = 1;
      if (pass !== strand.pass) dirty |= 1 << strand.cut;
      strand.pass = pass;
    }
    if (!dirty) return;
    span.dirty = false;
    for (let i = 0; i < bundles.length; i++)
      if (dirty & (1 << i)) bundles[i].geometry.instanceCount = 0;
    let pages = 0;
    for (const strand of strands) {
      const { tie, color, entry, cut, tile } = strand;
      if (strand.pass !== 1 || !(dirty & (1 << cut))) continue;
      const written = !!entry && !entry.hidden;
      if (written) {
        const page = Math.floor((tile % CAPACITY) / inkPageSize);
        pages |= 1 << page;
      }
      place(bundles[cut], tie, color, written, tile);
    }
    // Fill a page only once when its first inscription comes into view.
    // Adjacent positions share a layer, even for randomly numbered anchors.
    for (let page = 0; pages; page++, pages >>>= 1) {
      if (!(pages & 1)) continue;
      const first = page * inkPageSize;
      for (let j = first; j < first + inkPageSize; j++) {
        const { tie, tile, entry } = span.ordered[j];
        if (entry && !entry.hidden)
          atlas.inscribe({ a: tie.a, row: tile }, entry);
      }
    }
    for (let i = 0; i < bundles.length; i++)
      if (dirty & (1 << i))
        bundles[i].cameraCount = bundles[i].geometry.instanceCount;
    for (const { tie, color, cut, pass, tile } of strands)
      if (pass === 2 && dirty & (1 << cut))
        place(bundles[cut], tie, color, false, tile);
    for (let i = 0; i < bundles.length; i++) {
      if (!(dirty & (1 << i))) continue;
      const mesh = bundles[i],
        { instances, geometry } = mesh;
      mesh.shadowCount = geometry.instanceCount;
      geometry.instanceCount = mesh.cameraCount;
      mesh.visible = mesh.shadowCount > 0;
      if (!mesh.visible) continue;
      instances.clearUpdateRanges();
      instances.addUpdateRange(0, instances.stride * mesh.shadowCount);
      instances.needsUpdate = true;
    }
  }

  function animate(viewX = center * 6, camera?: T.Camera) {
    if (physics.advance(u.clockTime.value, u.wind.value)) {
      visible = new Set(layout);
      populate();
    }
    const moved = data !== physics.current.value.image.data;
    data = physics.current.value.image.data;
    blend = physics.fraction.value;
    prior = blend < 1 ? physics.prior.value.image.data : data;
    if (!visible.size) return false;
    if (compact && camera) {
      camera.updateMatrixWorld();
      matrix.multiplyMatrices(
        camera.projectionMatrix,
        camera.matrixWorldInverse,
      );
      frustum.setFromProjectionMatrix(matrix);
    }
    const night = u.night?.value ?? 0;
    base.material.color.copy(sand).lerp(sandNight, night);
    far.material.color.copy(metal).lerp(metalNight, night);
    const sun = 0.35 + 0.6 * (u.clearDay?.value ?? 0);
    const fogRange =
      scene.fog instanceof T.FogExp2 ? 2.15 / scene.fog.density : Infinity;
    for (const [id, span] of tiles) {
      const { group } = span,
        range = Math.abs(id - center);
      const distance = Math.abs(viewX - group.position.x);
      // Remove only spans outside the actual view or beyond 99% fog.
      // The land beneath is fogged too, so no horizon hole opens.
      if (compact && camera && range > 1) {
        const x = group.position.x;
        bounds.min.set(x - 4.5, -5, -4.6);
        bounds.max.set(x + 5, 4.8, 10);
        const e = camera.matrixWorldInverse.elements;
        const closestDepth =
          -e[14] -
          e[2] * (e[2] > 0 ? bounds.max.x : bounds.min.x) -
          e[6] * (e[6] > 0 ? bounds.max.y : bounds.min.y) -
          e[10] * (e[10] > 0 ? bounds.max.z : bounds.min.z);
        group.visible =
          closestDepth < fogRange && frustum.intersectsBox(bounds);
      } else group.visible = true;
      if (range > 1) {
        if (compact && camera && group.visible)
          dressBank.trim(group, frustum, sun);
        continue;
      }
      if (compact) {
        // Keep the actual wire and foliage near the observer, including
        // both sides of a seam. Distant neighbours use the flat diamonds.
        const detail = distance > (level === 2 ? 4.6 : 5.4) ? 2 : range;
        if (detail !== span.detail) {
          dressBank.lod(group, detail, level);
          span.detail = detail;
        }
        // The entry-tier storm shader completely disables direct shadows.
        const cast =
          distance < (level === 2 ? 3.75 : 4.35) &&
          !(level === 2 && u.rain.value >= 0.98);
        if (cast !== span.cast) {
          for (const m of group.children)
            m.castShadow =
              cast && m !== span.light && dressBank.casts(m.name, level);
          span.cast = cast;
        }
      }
      if (compact && camera) dressBank.trim(group, frustum, sun);
      if (span.near) upload(span, compact && !!camera, moved, sun);
    }
    physics.publish();
    return true;
  }

  function refresh() {
    atlas.retain(messages);
    if (!Number.isFinite(center)) return;
    layout = [];
    const motion: Anchor[] = [];
    for (const [id, span] of tiles)
      if (Math.abs(id - center) <= 1)
        for (const strand of span.strands) {
          const a = strand.tie.a;
          if (!a.tied && !messages.has(strand.label)) continue;
          layout.push(a);
          // The solver's slot is exclusively a row within a 6 m span.
          // Keep the original address for storage, picking and messages.
          if (compact)
            motion.push(
              (strand.motion ??= { ...a, slot: strand.tile % CAPACITY }),
            );
        }
    physics.arrange(compact ? motion : layout, center);
    populate();
  }

  function distantStrands(span: Span) {
    const { light } = span;
    light.count = 0;
    for (const { tie, color, entry } of span.strands) {
      if (!tie.a.tied && !entry) continue;
      for (let j = 0; j < 2; j++) {
        dummy.position.copy(tie.root);
        dummy.position.x += j ? -0.024 : 0.024;
        dummy.position.z =
          0.022 + (tie.a.y - 0.49) * 0.125 + (j ? -0.002 : 0.002);
        const length = j
          ? tie.short * tie.pattern.center[44].length()
          : tie.long * tie.pattern.center[25].length();
        dummy.scale.set(0.039 * tie.width, length, length);
        dummy.updateMatrix();
        light.setMatrixAt(light.count, dummy.matrix);
        light.setColorAt(light.count++, color);
      }
    }
    light.instanceMatrix.needsUpdate = true;
    if (light.instanceColor) light.instanceColor.needsUpdate = true;
  }

  function populate() {
    active.length = 0;
    for (const [i, span] of tiles) {
      const { group, light, strands } = span;
      const near = Math.abs(i - center) <= 1 && visible.has(strands[0].tie.a);
      let changed = !span.initialized || near !== span.near;
      if (!near && span.bundles.length) {
        for (const m of span.bundles) m.removeFromParent();
        pool.push(span.bundles);
        span.bundles = [];
      }
      light.visible = !near;
      for (const strand of strands) {
        const { tie, label } = strand,
          a = tie.a;
        const entry = messages.get(label);
        if (entry !== strand.entry) {
          strand.entry = entry;
          strand.color = entry ? new T.Color(entry.color) : tint(a, false);
          if (entry?.color === SKY) strand.color.multiply(tint(a, true));
          changed = true;
        }
        // Use the solver layout that is actually on screen, even while the
        // next arrangement is in flight. This changes only in populate().
        strand.occupied = near && visible.has(a);
        if (strand.occupied) active.push(strand);
      }
      if (!near && changed) distantStrands(span);
      span.near = near;
      span.initialized = true;
      if (near) span.dirty = true;
    }
    // Return outgoing buffers to the pool before assigning any incoming ones.
    for (const span of tiles.values()) {
      if (!span.near || span.bundles.length) continue;
      span.bundles =
        pool.pop() ?? patterns.map((p) => batch(p, sky, depth, CAPACITY));
      for (const m of span.bundles) {
        m.castShadow = span.cast;
        span.group.add(m);
      }
    }
  }

  function move(segment: number) {
    if (center === segment) return false;
    center = segment;
    base.position.x = 6 * center;
    far.position.set(6 * center + 128, 0.72, -0.025);
    other.position.set(6 * center - 128, 0.72, -0.025);
    for (const [i, span] of tiles)
      if (Math.abs(i - center) > 8) {
        if (span.bundles.length) {
          for (const m of span.bundles) m.removeFromParent();
          pool.push(span.bundles);
        }
        dressBank.release(span.group);
        span.light.dispose();
        span.group.removeFromParent();
        tiles.delete(i);
      }
    list.length = 0;
    for (let i = center - 8; i <= center + 8; i++) {
      const range = Math.abs(i - center);
      let span = tiles.get(i);
      if (!span) {
        const group = coast.clone();
        group.position.x = 6 * i;
        dressBank(group);
        const strands = anchors(i).map((a) => ({
          tie: makeTie(a, patterns),
          label: key(a),
          pass: 0,
          occupied: false,
          cut: styleOf(a),
          tile: 0,
          color: tint(a, false),
        }));
        // Storage addresses remain fixed. Only the private
        // texture coordinate follows the spatial order of this span.
        const ordered = strands.slice().sort((x, y) => x.tie.a.x - y.tie.a.x);
        const first = Math.floor(strands[0].tie.row / CAPACITY) * CAPACITY;
        for (let j = 0; j < ordered.length; j++) ordered[j].tile = first + j;
        const light = new T.InstancedMesh(
          distant.geo,
          distant.mat,
          2 * CAPACITY,
        );
        light.boundingSphere = new T.Sphere(new T.Vector3(0, 0.8, 0.16), 4.15);
        group.add(light);
        // Motion is in vertex shaders; only the view and shadow cameras move.
        group.traverse((m) => {
          m.updateMatrix();
          m.matrixAutoUpdate = false;
        });
        scene.add(group);
        span = {
          group,
          strands,
          ordered,
          light,
          bundles: [],
          near: false,
          initialized: false,
          cast: false,
          detail: range,
          dirty: true,
        };
        tiles.set(i, span);
      }
      const { group } = span;
      if (range < 3) for (const strand of span.strands) list.push(strand.tie.a);
      span.cast = range <= 1;
      span.detail = range;
      for (const m of group.children)
        if (m !== span.light) {
          m.castShadow = span.cast && dressBank.casts(m.name, level);
          m.receiveShadow = range <= 2;
        }
      dressBank.lod(group, range, level);
    }
    refresh();
    return true;
  }

  // Reject distant knots, then narrow to moving cross-sections. Test triangles
  // in the exact pose sent to the depth pass so the front fold wins in a pile.
  const plane = new T.Plane(new T.Vector3(0, 0, 1), 0);
  const hit = new T.Vector3(),
    origin = new T.Vector3(),
    v = new T.Vector3(),
    pivot = new T.Vector3();
  const q = new T.Quaternion(),
    verts: T.Vector3[] = [];
  const before = new T.Vector3();
  // Apply the same width, rotation and compression as the material before
  // interpolation. Reuse the scratch vectors while searching dense folds.
  function placeVertex(
    target: T.Vector3,
    pose: Float32Array,
    idx: number,
    seam: number,
    position: T.BufferAttribute | T.InterleavedBufferAttribute,
    j: number,
    width: number,
  ) {
    q.fromArray(pose, idx + 4);
    target
      .fromBufferAttribute(position, j)
      .multiplyScalar(width)
      .applyQuaternion(q);
    if (seam) target.z *= pose[idx + 3];
    return target.add(pivot.fromArray(pose, idx));
  }
  function pick(ray: T.Ray, onlyNew = false) {
    let best: Anchor | undefined,
      dist = Infinity,
      nearest: Anchor | undefined,
      padding = Infinity;
    if (!onlyNew)
      for (const { tie, tile } of active) {
        const {
          a,
          pattern: { geometry },
          row,
          root,
        } = tie;
        origin.copy(root);
        origin.x += 6 * a.segment;
        if (
          ray.distanceToPoint(origin) > 1.04 ||
          origin.distanceTo(ray.origin) > 8
        )
          continue;
        const start = (compact ? tile : row) * ROWS * 8;
        let test = false;
        for (let j = 0; j < ROWS; j++) {
          const index = start + j * 8;
          v.fromArray(data, index);
          if (blend < 1 && j) v.lerp(before.fromArray(prior, index), 1 - blend);
          v.add(origin);
          const delta = ray.distanceToPoint(v);
          if (delta > 0.065) continue;
          test = true;
          const d = v.distanceTo(ray.origin);
          if (delta < 0.011 + 0.005 * d && d + 7 * delta < padding) {
            padding = d + 7 * delta;
            nearest = a;
          }
        }
        if (!test) continue;
        const { position, seam } = geometry.attributes;
        for (let j = 0; j < position.count; j++) {
          const rowIndex = seam.getX(j);
          const idx = start + rowIndex * 8;
          const vertex = (verts[j] ??= new T.Vector3());
          placeVertex(vertex, data, idx, rowIndex, position, j, tie.width);
          if (blend < 1 && rowIndex) {
            placeVertex(before, prior, idx, rowIndex, position, j, tie.width);
            vertex.lerp(before, 1 - blend);
          }
          vertex.add(origin);
        }
        const ids = geometry.index.array;
        for (let j = 0; j < ids.length; j += 3) {
          if (
            !ray.intersectTriangle(
              verts[ids[j]],
              verts[ids[j + 1]],
              verts[ids[j + 2]],
              false,
              hit,
            )
          )
            continue;
          const d = hit.distanceToSquared(ray.origin);
          if (d < dist) {
            best = a;
            dist = d;
          }
        }
      }
    if (best || nearest) return best || nearest;
    if (
      !ray.intersectPlane(plane, hit) ||
      Math.abs(segmentAt(hit.x) - center) > 1 ||
      hit.distanceTo(ray.origin) > 8 ||
      hit.y < 0.02 ||
      hit.y > 1.55
    )
      return;
    const free = closestFree(list, messages, hit.x, hit.y);
    if (free && Math.abs(free.x - hit.x) < 2) return free;
  }
  function setBudget(value: number) {
    physics.setBudget(value);
    level = value;
    for (const [id, span] of tiles) {
      span.detail = Math.abs(id - center);
      dressBank.lod(span.group, span.detail, level);
      for (const m of span.group.children)
        m.castShadow =
          span.cast && m !== span.light && dressBank.casts(m.name, level);
    }
  }
  function dispose() {
    physics.dispose();
    atlas.texture.value.dispose();
    atlas.fibres.dispose();
    depth.dispose();
    for (const span of tiles.values()) span.light.dispose();
    for (const group of pool) for (const mesh of group) mesh.geometry.dispose();
    dressBank.dispose();
  }
  return {
    refresh,
    move,
    animate,
    pick,
    setBudget,
    dispose,
    spots: () => list,
    occupied: () => layout.length,
  };
}
