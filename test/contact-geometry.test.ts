import type { Mesh } from "three";
import type { Tie } from "../src/cloth.ts";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { Ray, Vector3, Quaternion } from "three";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { makeTie, cutPattern, bend, loom, ROWS } from "../src/cloth.ts";
import { createContacts, profiles } from "../src/contact.ts";
import { simplifyPattern } from "../src/mobile-weave.ts";
import { anchors } from "../src/slots.ts";

const file = readFileSync("public/air.glb");
const { scene } = await new GLTFLoader().parseAsync(
  file.buffer.slice(file.byteOffset, file.byteOffset + file.byteLength),
  "",
);
const active = [-1, 0, 1].flatMap((s) => anchors(s).filter((a) => a.tied));

// Rebuild the shader's final positions independently of the solver's
// raster grid. Include tails that blow into the central metre from outside.
type Face = {
  a: Vector3;
  b: Vector3;
  c: Vector3;
  left: number;
  right: number;
  bottom: number;
  top: number;
  back: number;
  front: number;
  knot: boolean;
  slot: number;
};
type Bands = Map<number, Face[]>;
function triangles(
  ties: (Tie & { margin: number })[],
  data: Float32Array,
  solved: boolean,
) {
  const bands: Bands = new Map();
  const q = new Quaternion(),
    pivot = new Vector3();
  for (const tie of ties) {
    const { geometry } = tie.pattern;
    const { position, seam } = geometry.attributes;
    // Reject only when every row (plus its maximum possible rotated
    // offset) stays to one side of the sample for this particular frame.
    let low = Infinity,
      high = -Infinity;
    for (let row = 0; row < ROWS; row++) {
      const x = tie.root.x + data[8 * (ROWS * tie.row + row)];
      low = Math.min(low, x);
      high = Math.max(high, x);
    }
    if (low > 0.5 + tie.margin || high < -0.5 - tie.margin) continue;
    const vertices = Array.from({ length: position.count }, (_, i) => {
      const row = seam.getX(i);
      const offset = 8 * (ROWS * tie.row + row);
      q.fromArray(data, offset + 4);
      pivot.fromArray(data, offset);
      const v = new Vector3()
        .fromBufferAttribute(position, i)
        .multiplyScalar(tie.width)
        .applyQuaternion(q);
      if (solved && row) v.z *= data[offset + 3];
      return v.add(pivot).add(tie.root);
    });
    const ids = geometry.index.array;
    for (let k = 0; k < ids.length; k += 3) {
      const a = vertices[ids[k]],
        b = vertices[ids[k + 1]],
        c = vertices[ids[k + 2]];
      const left = Math.min(a.x, b.x, c.x),
        right = Math.max(a.x, b.x, c.x);
      if (left > 0.5 || right < -0.5) continue;
      const face = {
        a,
        b,
        c,
        left,
        right,
        bottom: Math.min(a.y, b.y, c.y),
        top: Math.max(a.y, b.y, c.y),
        back: Math.min(a.z, b.z, c.z),
        front: Math.max(a.z, b.z, c.z),
        knot: seam.getX(ids[k]) === 0,
        slot: tie.a.slot,
      };
      // Sweep x within four-centimetre bands. A face can span several
      // bands, but a pair is tested in its lowest shared band only.
      const first = Math.floor(face.bottom * 25);
      for (let y = first; y <= Math.floor(face.top * 25); y++) {
        if (!bands.has(y)) bands.set(y, []);
        bands.get(y)!.push(face);
      }
    }
  }
  return bands;
}

// Proper penetrations only. A tangential touch at an endpoint is legal.
// Check edges of both triangles against the other's two-sided surface.
const ray = new Ray(),
  hit = new Vector3();
function pierces(start: Vector3, end: Vector3, t: Face) {
  ray.origin.copy(start);
  ray.direction.subVectors(end, start).normalize();
  if (
    !ray.intersectTriangle(t.a, t.b, t.c, false, hit) ||
    Math.abs(hit.x) > 0.5
  )
    return false;
  return (
    hit.distanceToSquared(start) > 1e-18 &&
    hit.distanceToSquared(start) < start.distanceToSquared(end) - 1e-18
  );
}
function crosses(a: Face, b: Face) {
  return pierces(a.a, a.b, b) || pierces(a.b, a.c, b) || pierces(a.c, a.a, b);
}
function count(bands: Bands) {
  const tally = { tails: 0, knotTail: 0, knots: 0 };
  const examples = new Set();
  for (const [y, faces] of bands) {
    faces.sort((a, b) => a.left - b.left);
    for (let i = 0; i < faces.length; i++) {
      const a = faces[i];
      for (let j = i + 1; j < faces.length; j++) {
        const b = faces[j];
        if (b.left > a.right) break;
        if (
          a.slot === b.slot ||
          a.bottom > b.top ||
          a.top < b.bottom ||
          a.back > b.front ||
          a.front < b.back ||
          Math.floor(Math.max(a.bottom, b.bottom) * 25) !== y
        )
          continue;
        if (crosses(a, b) || crosses(b, a)) {
          const kind =
            a.knot && b.knot
              ? "knots"
              : a.knot || b.knot
                ? "knotTail"
                : "tails";
          tally[kind]++;
          if (examples.size < 5)
            examples.add(
              [a, b]
                .map((t) => t.slot + (t.knot ? "k" : "t"))
                .sort()
                .join("/"),
            );
        }
      }
    }
  }
  return { tally, examples: [...examples] };
}

for (const compact of [false, true])
  test(
    "In the central metre, " +
      (compact ? "mobile" : "full") +
      " faces of distinct ribbons do not penetrate",
    () => {
      const patterns = Array.from({ length: 16 }, (_, i) => {
        const pattern = cutPattern(
          (
            scene.getObjectByName("Ribbon" + (i || "")) as Mesh
          ).geometry.clone(),
        );
        return compact ? simplifyPattern(pattern) : pattern;
      });
      const ties = active
        .filter((a) => a.segment === 0)
        .map((a) => {
          const tie = makeTie(a, patterns);
          const { position } = tie.pattern.geometry.attributes;
          const local = new Vector3();
          let margin = 0;
          for (let i = 0; i < position.count; i++)
            margin = Math.max(
              margin,
              local.fromBufferAttribute(position, i).length() * tie.width,
            );
          return { ...tie, margin: margin + 1e-6 };
        });
      const solver = createContacts(profiles(patterns));
      solver.arrange(active, 0);
      const { data } = loom(),
        raw = new Float32Array(data.length);
      for (let frame = 0; frame <= 20; frame++) {
        const t = frame / 30,
          wind = 0.8 + 0.53 * Math.sin(frame / 22);
        solver.advance(t, wind, data);
        if (frame % 5) continue;
        for (const tie of ties) bend(tie, t, wind, raw);
        assert.ok(data.every(Number.isFinite), "non-finite contact pose");
        const before = count(triangles(ties, raw, false));
        const after = count(triangles(ties, data, true));
        // The uncorrected motion must actually exercise both contact types.
        assert.ok(before.tally.tails > 0 && before.tally.knotTail > 0);
        assert.deepEqual(
          after.tally,
          { tails: 0, knotTail: 0, knots: 0 },
          "frame " +
            frame +
            ", example slots (knot k, tail t) " +
            after.examples.join(", "),
        );
      }
    },
  );
