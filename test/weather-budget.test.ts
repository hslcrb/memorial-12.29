import { readFileSync } from "node:fs";
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  Mesh,
  PerspectiveCamera,
  PlaneGeometry,
  Scene,
  Vector4,
  type BufferGeometry,
  type WebGLRenderer,
} from "three";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import {
  compactBackdrop,
  tideIndices,
  shadowCadence,
  domeIndices,
  shadowSize,
} from "../src/weather-budget.ts";
import { cloudDrift, transmissionAt } from "../src/clouds.ts";
import { makeNoise } from "../src/weather.ts";

test("only sea and sky hidden behind the continuous shore leave the compact draw", async () => {
  const file = readFileSync("public/air.glb");
  const { scene } = await new GLTFLoader().parseAsync(
    file.buffer.slice(file.byteOffset, file.byteOffset + file.byteLength),
    "",
  );
  const sky = scene.getObjectByName("Sky");
  const ocean = scene.getObjectByName("Ocean");
  assert.ok(sky instanceof Mesh && ocean instanceof Mesh);
  const camera = new PerspectiveCamera(76, 390 / 844, 0.035, 750);
  const world = new Scene();
  function draw(mesh: Mesh) {
    assert.ok(!Array.isArray(mesh.material));
    mesh.onBeforeRender(
      {} as WebGLRenderer,
      world,
      camera,
      mesh.geometry,
      mesh.material,
      scene,
    );
    return mesh.geometry.drawRange.count;
  }
  compactBackdrop(sky, ocean);
  const water: BufferGeometry = ocean.geometry;
  const dome: BufferGeometry = sky.geometry;
  const index = dome.index!;
  const radius = dome.attributes.position;
  const amplitude = (0.148 + 0.104 + 0.071 + 0.042 + 0.045) * 1.16 * 1.6;
  // Strictly wider than the allowed walking, bobbing and trial ranges.
  const eyes = [1.5, 1.75],
    path = [0.5, 4];
  camera.position.set(0, 1.63, 1.44);
  const limit = draw(sky);
  assert.equal(limit, 40 * 3);
  assert.equal(index.count, 48 * 3);
  // This cone is convex. Checking its vertices bounds all removed faces
  // for every yaw, tilt and pixel, including the panorama wrap.
  for (const id of index.array.slice(limit)) {
    const r = Math.hypot(radius.getX(id), radius.getZ(id));
    assert.ok(-radius.getY(id) >= 0.09 * r);
  }
  assert.ok((1.75 + 0.22) / 0.09 < 22);
  assert.ok((1.75 + 2.7 + amplitude + 0.05) / 0.09 < 60);
  for (const level of [1, 2]) {
    const tide = tideIndices(water, level)!;
    water.setIndex(tide);
    camera.position.set(0, 1.63, 1.44);
    const count = draw(ocean);
    assert.ok(count > 0 && count < tide.count);
    const p = water.attributes.position;
    const omitted = new Set(tide.array.slice(count));
    for (const y of eyes) {
      for (const z of path) {
        camera.position.set(-32768, y, z);
        assert.equal(draw(sky), limit);
        assert.equal(draw(ocean), count);
        // Project every omitted vertex onto the top of the sand box.
        // Perspective projection maps each triangle inside its corner
        // projections. Depth is bounded for every wave phase independently.
        for (const height of [
          -2.7 - amplitude - 0.05,
          -2.7 + amplitude + 0.05,
        ]) {
          const t = (y + 0.22) / (y - height);
          for (const id of omitted) {
            const xHit = (Math.abs(p.getX(id)) + 0.05) * t + 3;
            const zHit = z + (p.getZ(id) - z) * t;
            assert.ok(xHit < 215 && zHit > -1.45 && zHit < 153.45);
          }
        }
      }
    }
    // No stale draw limit at either end of the walk or off the path.
    for (const x of [-5999940, 5999940]) {
      camera.position.set(x, 1.63, 1.44);
      assert.equal(draw(sky), Infinity);
      assert.equal(draw(ocean), Infinity);
    }
    camera.position.set(0, 1.63, -1);
    assert.equal(draw(sky), Infinity);
    assert.equal(draw(ocean), Infinity);
  }
});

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
