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
import {
  cutPattern,
  makeTie,
  bend,
  loom,
  folded,
  styleOf,
  ROWS,
} from "./cloth.js";

function inscription({ color, message }) {
  const canvas = document.createElement("canvas");
  canvas.width = 64;
  canvas.height = 512;
  const ctx = canvas.getContext("2d");
  ctx.scale(1 / 3, 1 / 3);
  ctx.fillStyle = color;
  ctx.fillRect(0, 0, 192, 1536);
  const c = new T.Color(color);
  ctx.fillStyle =
    c.r * 0.21 + c.g * 0.72 + c.b * 0.07 > 0.21 ? "#182e43" : "#fffaf2";
  ctx.save();
  ctx.translate(96, 223);
  ctx.rotate(Math.PI / 2);
  ctx.textBaseline = "middle";
  const chars = [...message];
  const rows = Math.ceil(chars.length / 31);
  const cols = Math.ceil(chars.length / rows);
  ctx.font = '146px "Pen", "Noto Serif CJK KR",serif';
  const widest = Math.max(
    ...Array.from(
      { length: rows },
      (_, i) =>
        ctx.measureText(chars.slice(i * cols, i * cols + cols).join("")).width,
    ),
  );
  const scale = Math.min(1.15 / rows, 1200 / widest);
  ctx.scale(scale, scale);
  for (let i = 0; i < rows; i++)
    ctx.fillText(
      chars.slice(i * cols, i * cols + cols).join(""),
      0,
      (i - (rows - 1) / 2) * 140,
    );
  ctx.restore();
  const map = new T.CanvasTexture(canvas);
  map.flipY = false;
  map.colorSpace = T.SRGBColorSpace;
  map.anisotropy = 4;
  return map;
}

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
  geo.boundingSphere = new T.Sphere(new T.Vector3(0, 0.8, 0.16), 4.15);
  geo.instanceCount = 0;
  const m = new T.Mesh(geo, mat);
  m.castShadow = m.receiveShadow = true;
  m.customDepthMaterial = depth;
  return m;
}

function place(mesh, tie, color) {
  const { peg, color: rgb } = mesh.geometry.attributes;
  const i = mesh.geometry.instanceCount++;
  peg.setXYZW(i, tie.root.x, tie.root.y, tie.root.z, tie.row);
  rgb.setXYZ(i, color.r, color.g, color.b);
  peg.needsUpdate = rgb.needsUpdate = true;
}

// Two low-resolution strands per knot in the haze. They keep the close mesh's
// lengths, width and tilt, without allocating bones outside the three near bays.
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
      float h=1.-uv.y;
      float pulse=sin(clockTime*2.75-station*2.1-h*1.3);
      transformed.x+=h*wind*(.31+.18*pulse+.045*sin(h*8.+station*19.));
      transformed.z+=wind*h*(.24+.07*sin(station+h*7.-clockTime*4.));
      transformed.y+=h*h*wind*.125;
    `,
      );
  };
  return { mat, geo: new T.PlaneGeometry(1, 1, 1, 6).translate(0, -0.5, 0) };
}

export function makeShore(scene, coast, air, u, messages) {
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
  const { data, texture } = loom();
  const satin = new T.MeshStandardMaterial({
    roughness: 0.68,
    metalness: 0,
    side: T.DoubleSide,
    vertexColors: true,
  });
  const sky = folded(satin.clone(), texture, u);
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
  const tiles = new Map(),
    writing = new Map();
  let center,
    list = [],
    active = [];

  function animate() {
    for (const tie of active) bend(tie, u.clockTime.value, u.wind.value, data);
    texture.needsUpdate = true;
  }

  function refresh() {
    active = [];
    for (const [id, m] of writing) {
      if (Math.abs(Number(id.split(":")[0]) - center) > 1) {
        m.material.map.dispose();
        m.material.dispose();
        m.geometry.dispose();
        m.removeFromParent();
        writing.delete(id);
      }
    }
    for (const [i, g] of tiles) {
      const { bundles, light, ties } = g.userData;
      const near = Math.abs(i - center) <= 1;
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
        if (!a.tied && !entry) continue;
        if (!near) {
          const col = entry ? new T.Color(entry.color) : tint(a, false);
          for (let j = 0; j < 2; j++) {
            dummy.position.copy(tie.root);
            dummy.rotation.set(
              -0.16,
              tie.yaw + (j ? -0.58 : 0.33),
              tie.tilt + (j ? -0.23 : 0.13),
            );
            const length = j
              ? tie.short * tie.pattern.center[44].length()
              : tie.long * tie.pattern.center[25].length();
            dummy.scale.set(0.048 * tie.width, length, length);
            dummy.updateMatrix();
            light.setMatrixAt(light.count, dummy.matrix);
            light.setColorAt(light.count++, col);
          }
          continue;
        }
        active.push(tie);
        if (!entry) {
          place(bundles[styleOf(a)], tie, tint(a, false));
        } else if (!writing.has(id)) {
          const mat = folded(satin.clone(), texture, u);
          mat.map = inscription(entry);
          const m = batch(tie.pattern, mat, depth, 1);
          place(
            m,
            tie,
            entry.color === SKY ? tint(a, true) : new T.Color(1, 1, 1),
          );
          writing.set(id, m);
          g.add(m);
        }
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
          if (m.name === "Wire" || m.name === "Grass") m.visible = range <= 4;
        }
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
            .multiplyScalar(data[idx + 3])
            .applyQuaternion(q)
            .add(pivot)
            .add(origin);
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
  return { refresh, move, animate, pick, spots: () => list };
}
