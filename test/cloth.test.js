import { readFileSync } from "node:fs";
import test from "node:test";
import assert from "node:assert/strict";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import * as T from "three";
import { anchors, CAPACITY } from "../src/slots.js";
import { makeTie, bend, cutPattern, loom, ROWS } from "../src/cloth.js";

const bytes = readFileSync("public/air.glb");
const { scene } = await new GLTFLoader().parseAsync(
  bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength),
  "",
);
const patterns = Array.from({ length: 16 }, (_, i) =>
  cutPattern(scene.getObjectByName("Ribbon" + (i || "")).geometry),
);
const sample = anchors(0)
  .filter((a) => a.tied)
  .map((a) => makeTie(a, patterns));
const pt = (data, tie, j) =>
  new T.Vector3().fromArray(data, 8 * (tie.row * ROWS + j));

test("one motion row per slot across the seam, including negative sections", () => {
  for (const center of [-3, -1, 0, 2, 5]) {
    const rows = [center - 1, center, center + 1].flatMap((i) =>
      anchors(i).map((a) => makeTie(a, patterns).row),
    );
    assert.equal(new Set(rows).size, 3 * CAPACITY);
    assert.equal(Math.min(...rows), 0);
    assert.equal(Math.max(...rows), 3 * CAPACITY - 1);
  }
});

test("Blender strips retain 16 different paths and open to distinct lengths", () => {
  assert.equal(new Set(sample.map((t) => t.pattern)).size, 16);
  assert.equal(
    new Set(patterns.map((p) => p.center[25].toArray().join())).size,
    16,
  );
  const ends = sample.map((t) => t.long * t.pattern.center[25].length());
  assert.ok(Math.max(...ends) - Math.min(...ends) > 0.36);
  for (const p of patterns) assert.equal(p.center.length, ROWS);
});

test("a fixed knot, two independently moving tails and finite rotations during rain", () => {
  const { data } = loom();
  const before = new Float32Array(data.length);
  for (const t of sample) bend(t, 0, 0.78, before);
  for (const t of sample) {
    bend(t, 3.48, 1.59, data);
    const i = t.row * ROWS * 8;
    assert.deepEqual(data.slice(i, i + 8), before.slice(i, i + 8));
    for (let j = 0; j < ROWS; j++) {
      const q = new T.Quaternion().fromArray(data, i + j * 8 + 4);
      assert.ok(Math.abs(q.length() - 1) < 1e-6);
      const v = pt(data, t, j);
      assert.ok(v.length() < 0.96);
      if (j > 0) assert.ok(v.z >= 0.01299);
    }
    const d = (j) => pt(data, t, j).sub(pt(before, t, j));
    assert.ok(d(25).distanceTo(d(44)) > 0.001);
  }
});

test("the projected foreground ribbon stays selectable after leaving and returning across a tile seam", async () => {
  const { makeShore } = await import("../src/shore.js");
  const air = await new GLTFLoader().parseAsync(
    bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength),
    "",
  );
  const u = {
    clockTime: { value: 0 },
    wind: { value: 0.78 },
    rain: { value: 0 },
    snow: { value: 0 },
  };
  const shore = makeShore(
    new T.Scene(),
    new T.Group(),
    air.scene,
    u,
    new Map(),
  );
  const camera = new T.PerspectiveCamera(
    83 - (16 * 1180) / 740,
    1180 / 740,
    0.035,
    750,
  );
  camera.position.set(0.34, 1.63, 1.44);
  camera.rotation.set(-0.225, -0.915, 0, "YXZ");
  camera.updateMatrixWorld();
  const cast = new T.Raycaster();
  const at = (x, y) => {
    cast.setFromCamera({ x: (2 * x) / 1180 - 1, y: 1 - (2 * y) / 740 }, camera);
    return shore.pick(cast.ray);
  };
  for (const segment of [0, -9, 0, 12, 0]) {
    shore.move(segment);
    shore.animate();
    if (segment === 0) {
      assert.equal(at(320, 325).tied, false);
      assert.equal(at(272, 435).slot, 79);
      assert.equal(at(295, 399).slot, 22);
    }
  }
});
