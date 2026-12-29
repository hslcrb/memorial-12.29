import { readFileSync } from "node:fs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { PlaneGeometry, Vector4, Mesh, type BufferGeometry } from "three";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import {
  tideIndices,
  shadowCadence,
  domeIndices,
  shadowSize,
} from "../src/weather-budget.ts";
import { cloudDrift, transmissionAt } from "../src/clouds.ts";
import { makeNoise } from "../src/weather.ts";

test("mobile sea grids retain winding, shoreline detail and the full horizon", async () => {
  const file = readFileSync("public/air.glb");
  const { scene } = await new GLTFLoader().parseAsync(
    file.buffer.slice(file.byteOffset, file.byteOffset + file.byteLength),
    "",
  );
  const ocean = scene.getObjectByName("Ocean");
  assert.ok(ocean instanceof Mesh);
  const sea: BufferGeometry = ocean.geometry;
  assert.ok(sea.index);
  const { position: p } = sea.attributes;
  const area = (indices: ArrayLike<number>) => {
    let total = 0;
    for (let k = 0; k < indices.length; k += 3) {
      const a = indices[k],
        b = indices[k + 1],
        c = indices[k + 2];
      const cross =
        (p.getX(b) - p.getX(a)) * (p.getZ(c) - p.getZ(a)) -
        (p.getZ(b) - p.getZ(a)) * (p.getX(c) - p.getX(a));
      assert.ok(cross > 0, "no inverted or degenerate faces");
      total += cross / 2;
    }
    return total;
  };
  const original = area(sea.index.array);
  for (const level of [1, 2]) {
    const indices = tideIndices(sea, level);
    assert.ok(indices);
    const { array } = indices;
    assert.ok(array.length < sea.index.count * (level === 1 ? 0.33 : 0.18));
    assert.ok(Math.abs(area(array) - original) < 1e-6);
    const vertices = new Set(array);
    for (const corner of [0, 180, 181 * 112, p.count - 1])
      assert.ok(vertices.has(corner));
    for (let i = 0; i < p.count; i++) {
      if (
        Math.abs(p.getX(i)) < (level === 1 ? 13 : 6) &&
        p.getZ(i) < 0 &&
        p.getZ(i) > (level === 1 ? -18 : -8)
      )
        assert.ok(
          vertices.has(i),
          "keep every wave vertex close to the viewer",
        );
    }
  }
  const other = new PlaneGeometry();
  assert.equal(tideIndices(other, 1), other.index);
});

test("two cloud decks move independently, with continuous light even on texture wraps", () => {
  const noise = makeNoise().image;
  const drift = new Vector4();
  const advance = cloudDrift(1, new Vector4()).sub(cloudDrift(0, drift));
  assert.notEqual(advance.x, advance.z);
  assert.notEqual(advance.y, advance.w);
  for (const [sun, day] of [
    [0.42, false],
    [0.67, false],
    [0.42, true],
  ] as const) {
    const light = (time: number) =>
      transmissionAt(noise, cloudDrift(time, drift), sun, day);
    let prev = light(0),
      min = prev,
      max = prev;
    for (let i = 1; i <= 30 * 1000; i++) {
      const sample = light(i / 30);
      assert.ok(sample >= 0.57 && sample <= 1);
      assert.ok(Math.abs(sample - prev) < 0.005);
      min = Math.min(min, sample);
      max = Math.max(max, sample);
      prev = sample;
    }
    assert.ok(max - min > 0.35);
    assert.equal(prev, light(1000), "holding the clock holds the illumination");
  }
});

test("faint, rain-covered sunlight can reuse more shadow passes on phones", () => {
  assert.equal(shadowCadence(0, 1), 0);
  for (const level of [1, 2]) {
    assert.equal(shadowCadence(level, 0.2), shadowCadence(level, 0));
    assert.ok(shadowCadence(level, 1) > 2 * shadowCadence(level, 0));
  }
});

test("the compact Blender sky is watertight at the poles and across the panorama wrap", async () => {
  const file = readFileSync("public/air.glb");
  const { scene } = await new GLTFLoader().parseAsync(
    file.buffer.slice(file.byteOffset, file.byteOffset + file.byteLength),
    "",
  );
  const sky = scene.getObjectByName("Sky");
  assert.ok(sky instanceof Mesh);
  const dome = domeIndices(sky.geometry);
  assert.ok(dome);
  assert.equal(dome.count / 3, 48);
  const edges = new Set<string>();
  for (let i = 0; i < dome.count; i += 3) {
    for (let j = 0; j < 3; j++) {
      const a = dome.getX(i + j),
        b = dome.getX(i + ((j + 1) % 3));
      assert.notEqual(a, b);
      assert.ok(!edges.has(a + "-" + b));
      edges.add(a + "-" + b);
    }
  }
  for (const key of edges)
    assert.ok(edges.has(key.split("-").reverse().join("-")));
  const plane = new PlaneGeometry();
  assert.equal(domeIndices(plane), plane.index);
  assert.equal(shadowSize(2), 512);
});
