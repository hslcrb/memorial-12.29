import * as T from "three";
import { prepareMarsh } from "./marsh.js";
import {
  CAPACITY,
  segmentAt,
  anchors,
  closestFree,
  key,
  SKY,
} from "./slots.js";
import { cutPattern, makeTie, loom, folded, styleOf, ROWS } from "./cloth.js";

import { makeAtlas } from "./inscription.js";
import { simulation } from "./simulation.js";
import { simplifyPattern } from "./mobile-weave.js";

// Use the same base sky blue for every existing strip. A weathered edge and a
// light-facing fold scatter more light than freshly exposed cloth.
function tint(a, written) {
  const age = 0.5 + 0.5 * Math.sin(a.twist * 36 + a.seed * 57);
  const dye = new T.Color(written ? 0xffffff : SKY);
  const fade = 0.09 + 0.32 * age * age;
  if (written) dye.setRGB(1 + 2.7 * fade, 1 + 0.67 * fade, 1 + 0.14 * fade);
  else dye.lerp(new T.Color(0.89, 0.95, 1), fade);
  return dye.multiplyScalar(0.94 + 0.135 * Math.cos(13 * a.seed + a.y * 3.8));
}

function batch(pattern, mat, depth, count) {
  const geo = new T.InstancedBufferGeometry();
  geo.setIndex(pattern.geometry.index);
  for (const [k, attr] of Object.entries(pattern.geometry.attributes))
    geo.setAttribute(k, attr);
  geo.setAttribute(
    "peg",
    new T.InstancedBufferAttribute(new Float32Array(4 * count), 4),
  );
  geo.setAttribute(
    "color",
    new T.InstancedBufferAttribute(new Float32Array(3 * count), 3),
  );
  geo.setAttribute(
    "cutWidth",
    new T.InstancedBufferAttribute(new Float32Array(count), 1),
  );
  geo.boundingSphere = new T.Sphere(new T.Vector3(0, 0.8, 0.16), 4.15);
  geo.instanceCount = 0;
  const m = new T.Mesh(geo, mat);
  m.castShadow = m.receiveShadow = true;
  m.customDepthMaterial = depth;
  return m;
}

function place(mesh, tie, color, written) {
  const { peg, color: rgb, cutWidth } = mesh.geometry.attributes;
  const i = mesh.geometry.instanceCount++;
  peg.setXYZW(i, tie.root.x, tie.root.y, tie.root.z, tie.row);
  rgb.setXYZ(i, color.r, color.g, color.b);
  cutWidth.setX(i, written ? -tie.width : tie.width);
  cutWidth.needsUpdate = peg.needsUpdate = rgb.needsUpdate = true;
}

// Two low-resolution strands per knot in the haze. They keep the close mesh's
// lengths. Same-level ends share the drift of the air at each drop height.
// A constant plane per peg level keeps distant layers in stable order.
function farFabric(u) {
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
  return { mat, geo: new T.PlaneGeometry(1, 1, 1, 6).translate(0, -0.5, 0) };
}

export function makeShore(
  scene,
  coast,
  air,
  u,
  messages,
  compact = false,
  invalidate = () => {},
) {
  const dressBank = prepareMarsh(coast, u);
  const base = new T.Mesh(
    new T.BoxGeometry(430, 0.2, 155),
    new T.MeshBasicMaterial({ color: 0xb69973 }),
  );
  base.position.set(0, -0.32, 76);
  const far = new T.Mesh(
    new T.BoxGeometry(154, 1.31, 0.045),
    new T.MeshBasicMaterial({ color: 0x89aabb }),
  );
  const other = far.clone();
  scene.add(base, far, other);

  const patterns = Array.from({ length: 16 }, (_, i) =>
    cutPattern(air.getObjectByName("Ribbon" + (i || "")).geometry),
  );
  if (compact) patterns.forEach(simplifyPattern);
  const { texture } = loom();
  const atlas = makeAtlas(),
    physics = simulation(patterns, texture, invalidate, compact);
  let data = texture.image.data,
    visible = new Set(),
    layout = [],
    level = compact ? 1 : 0;
  const satin = new T.MeshStandardMaterial({
    roughness: 0.68,
    metalness: 0,
    side: T.DoubleSide,
    vertexColors: true,
  });
  const sky = folded(satin, texture, u, atlas);
  const depth = folded(
    new T.MeshDepthMaterial({
      depthPacking: T.RGBADepthPacking,
      side: T.DoubleSide,
    }),
    texture,
    u,
  );
  const distant = farFabric(u);
  const dummy = new T.Object3D();
  const tiles = new Map();
  let center,
    list = [],
    active = [];

  let lastShadowX = Infinity;
  function animate(viewX = center * 6) {
    if (physics.advance(u.clockTime.value, u.wind.value)) {
      lastShadowX = Infinity;
      visible = new Set(layout);
      populate();
    }
    if (compact && Math.abs(lastShadowX - viewX) > 0.08) {
      lastShadowX = viewX;
      // Switch in the next six metres before a walker reaches the seam.
      for (let n = center - 1; n <= center + 1; n++) {
        const tile = tiles.get(n),
          cast = Math.abs(viewX - n * 6) < 4.35;
        for (const m of tile.children) {
          if (m === tile.userData.light || m.name === "Ground") continue;
          m.castShadow = cast;
        }
      }
    }
    data = texture.image.data;
    return visible.size > 0;
  }

  function refresh() {
    if (center === undefined) return;
    layout = [];
    for (const [id, g] of tiles)
      if (Math.abs(id - center) <= 1) {
        for (const a of g.userData.spots)
          if (a.tied || messages.has(key(a))) layout.push(a);
      }
    physics.arrange(layout, center);
    populate();
  }
  function populate() {
    active = [];
    for (const [i, g] of tiles) {
      const { bundles, light, ties } = g.userData;
      const near = Math.abs(i - center) <= 1 && visible.has(ties[0].a);
      light.visible = !near;
      light.count = 0;
      if (near && !bundles.length)
        for (const pattern of patterns) {
          const m = batch(pattern, sky, depth, CAPACITY);
          bundles.push(m);
          g.add(m);
        }
      for (const m of bundles) m.geometry.instanceCount = 0;
      for (const tie of ties) {
        const a = tie.a,
          id = key(a),
          entry = messages.get(id);
        if ((!a.tied && !entry) || (near && !visible.has(a))) continue;
        if (!near) {
          const col = entry ? new T.Color(entry.color) : tint(a, false);
          for (let j = 0; j < 2; j++) {
            dummy.position.copy(tie.root);
            dummy.position.x += j ? -0.024 : 0.024;
            dummy.position.z =
              0.022 + (a.y - 0.49) * 0.125 + (j ? -0.002 : 0.002);
            const length = j
              ? tie.short * tie.pattern.center[44].length()
              : tie.long * tie.pattern.center[25].length();
            dummy.scale.set(0.039 * tie.width, length, length);
            dummy.updateMatrix();
            light.setMatrixAt(light.count, dummy.matrix);
            light.setColorAt(light.count++, col);
          }
          continue;
        }
        active.push(tie);
        const color = entry ? new T.Color(entry.color) : tint(a, false);
        if (entry) {
          if (entry.color === SKY) color.multiply(tint(a, true));
          atlas.inscribe(tie, entry);
        }
        place(bundles[styleOf(a)], tie, color, !!entry);
      }
      for (const m of bundles) m.visible = m.geometry.instanceCount > 0;
      if (!near) {
        light.instanceMatrix.needsUpdate =
          light.instanceColor.needsUpdate = true;
        light.computeBoundingSphere();
        light.boundingSphere.radius += 1.1;
      }
    }
  }

  function move(segment) {
    if (center === segment) return false;
    center = segment;
    lastShadowX = Infinity;
    base.position.x = 6 * center;
    far.position.set(6 * center + 128, 0.72, -0.025);
    other.position.set(6 * center - 128, 0.72, -0.025);
    for (const [i, g] of tiles)
      if (Math.abs(i - center) > 8) {
        for (const b of g.userData.bundles) b.geometry.dispose();
        g.userData.light.dispose();
        g.removeFromParent();
        tiles.delete(i);
      }
    list = [];
    for (let i = center - 8; i <= center + 8; i++) {
      const range = Math.abs(i - center);
      if (!tiles.has(i)) {
        const g = coast.clone();
        g.position.x = 6 * i;
        dressBank(g);
        for (const m of g.children) m.userData.coastal = true;
        const spots = anchors(i);
        const light = new T.InstancedMesh(
          distant.geo,
          distant.mat,
          2 * CAPACITY,
        );
        g.add(light);
        Object.assign(g.userData, {
          spots,
          ties: spots.map((a) => makeTie(a, patterns)),
          bundles: [],
          light,
        });
        scene.add(g);
        tiles.set(i, g);
      }
      const g = tiles.get(i);
      if (range < 3) list.push(...g.userData.spots);
      for (const m of g.children)
        if (m.userData.coastal) {
          m.castShadow = range <= 1 && m.name !== "Ground";
          m.receiveShadow = range <= 2;
        }
      dressBank.lod(g, range, level);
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
    verts = [];
  function pick(ray, onlyNew = false) {
    let best,
      dist = Infinity,
      nearest,
      padding = Infinity;
    if (!onlyNew)
      for (const tie of active) {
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
        const start = row * ROWS * 8;
        let test = false;
        for (let j = 0; j < ROWS; j++) {
          v.fromArray(data, start + j * 8).add(origin);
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
          const idx = start + seam.getX(j) * 8;
          q.fromArray(data, idx + 4);
          pivot.fromArray(data, idx);
          (verts[j] ??= new T.Vector3())
            .fromBufferAttribute(position, j)
            .multiplyScalar(tie.width)
            .applyQuaternion(q);
          if (seam.getX(j)) verts[j].z *= data[idx + 3];
          verts[j].add(pivot).add(origin);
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
  function setBudget(value) {
    level = value;
    for (const [id, g] of tiles) dressBank.lod(g, Math.abs(id - center), level);
  }
  return { refresh, move, animate, pick, setBudget, spots: () => list };
}
