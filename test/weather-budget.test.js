import { readFileSync } from "node:fs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { PlaneGeometry, Vector4 } from "three";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { tideIndices } from "../src/weather-budget.js";
import { cloudDrift, transmissionAt } from "../src/clouds.js";
import { makeNoise } from "../src/weather.js";

test("mobile sea grids retain winding, shoreline detail and the full horizon", async () => {
  const file = readFileSync("public/air.glb");
  const { scene } = await new GLTFLoader().parseAsync(
    file.buffer.slice(file.byteOffset, file.byteOffset + file.byteLength),
    "",
  );
  const sea = scene.getObjectByName("Ocean").geometry;
  const { position: p } = sea.attributes;
  const area = (indices) => {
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
    const { array } = tideIndices(sea, level);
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
  ]) {
    const light = (time) =>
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
