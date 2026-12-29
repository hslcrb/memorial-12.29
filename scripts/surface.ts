// node scripts/surface.ts — reproduce the width and lighting tables in the journal.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { Mesh, Quaternion, Vector3, MathUtils } from "three";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { anchors } from "../src/slots.ts";
import { cutPattern, makeTie, ROWS, loom, type Tie } from "../src/cloth.ts";
import { profiles, createContacts } from "../src/contact.ts";
import { simplifyPattern } from "../src/mobile-weave.ts";

const bytes = readFileSync(new URL("../public/air.glb", import.meta.url));
const { scene } = await new GLTFLoader().parseAsync(
  bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength),
  "",
);
const models = Array.from({ length: 16 }, (_, i) => {
  const mesh = scene.getObjectByName("Ribbon" + (i || ""));
  assert.ok(mesh instanceof Mesh);
  return mesh.geometry;
});

// A width is the chord between selvages, before per-tie scaling or wind.
// The first three stations used identical gathering limits in 1.4.1.
const patterns = models.map((model) => cutPattern(model.clone()));
console.table(
  Array.from({ length: 6 }, (_, j) => {
    let raw = 0,
      gathered = 0;
    for (const [i, { geometry }] of patterns.entries()) {
      const { seam, position } = geometry.attributes;
      for (const row of [1 + j, 26 + j]) {
        const a = seam.array.indexOf(row),
          b = seam.array.lastIndexOf(row);
        assert.ok(a >= 0 && b > a);
        for (const p of [models[i].attributes.position, position]) {
          const chord = new Vector3()
            .fromBufferAttribute(p, a)
            .distanceTo(new Vector3().fromBufferAttribute(p, b));
          if (p === position) gathered += chord;
          else raw += chord;
        }
      }
    }
    const mm = (m: number) => ((1000 * m) / (2 * patterns.length)).toFixed(1);
    return {
      station: j + 1,
      originalMm: mm(raw),
      v141Mm: mm(j < 3 ? gathered : raw),
      currentMm: mm(gathered),
    };
  }),
);

// Compare the face normal to the normalized sum of three lighting normals.
// Each indexed triangle counts once, regardless of area or camera position.
function angles(ties: Tie[], data: Float32Array) {
  const points: Vector3[] = [],
    rotated: Vector3[] = [],
    corrected: Vector3[] = [];
  const q = new Quaternion(),
    pivot = new Vector3(),
    face = new Vector3(),
    temp = new Vector3();
  let count = 0,
    before = 0,
    after = 0;
  for (const {
    row,
    pattern: { geometry },
    width,
  } of ties) {
    const { position, normal, seam } = geometry.attributes;
    const ids = geometry.index.array;
    const station = (i: number) => {
      const k = seam.getX(i);
      return k > 25 ? k - 25 : k;
    };
    for (let i = 0; i < position.count; i++) {
      if (station(i) < 7) continue;
      const start = (row * ROWS + seam.getX(i)) * 8;
      const scale = data[start + 3];
      q.fromArray(data, start + 4);
      const p = (points[i] ??= new Vector3())
        .fromBufferAttribute(position, i)
        .multiplyScalar(width)
        .applyQuaternion(q);
      p.z *= scale;
      p.add(pivot.fromArray(data, start));
      const n = (rotated[i] ??= new Vector3())
        .fromBufferAttribute(normal, i)
        .applyQuaternion(q)
        .normalize();
      (corrected[i] ??= new Vector3())
        .set(n.x * scale, n.y * scale, n.z)
        .normalize();
    }
    for (let i = 0; i < ids.length; i += 3) {
      const a = ids[i],
        b = ids[i + 1],
        c = ids[i + 2];
      if (Math.min(station(a), station(b), station(c)) < 7) continue;
      face
        .subVectors(points[b], points[a])
        .cross(temp.subVectors(points[c], points[a]));
      before += face.angleTo(
        temp.copy(rotated[a]).add(rotated[b]).add(rotated[c]),
      );
      after += face.angleTo(
        temp.copy(corrected[a]).add(corrected[b]).add(corrected[c]),
      );
      count++;
    }
  }
  const degrees = (radians: number) =>
    MathUtils.radToDeg(radians / count).toFixed(1);
  return {
    triangles: count,
    rotationDeg: degrees(before),
    correctedDeg: degrees(after),
  };
}
const spots = [-1, 0, 1].flatMap(anchors).filter((a) => a.tied);
const results = [];
for (const model of ["desktop", "mobile"]) {
  if (model === "mobile") patterns.forEach(simplifyPattern);
  const solver = createContacts(profiles(patterns));
  const ties = spots.map((a) => makeTie(a, patterns));
  const { data } = loom();
  solver.arrange(spots, 0);
  for (let k = 0; k < 30; k++) {
    solver.advance(k / 24, k < 6 ? 0.78 : 1.54, data);
    if (k === 0 || k === 29)
      results.push({
        model,
        ties: ties.length,
        pose: k + 1,
        ...angles(ties, data),
      });
  }
}
console.table(results);
