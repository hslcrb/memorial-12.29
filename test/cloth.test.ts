import type { Tie } from "../src/cloth.ts";
import type { PoseRequest } from "../src/simulation.ts";
import { readFileSync } from "node:fs";
import test from "node:test";
import assert from "node:assert/strict";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import * as T from "three";
import { anchors, CAPACITY } from "../src/slots.ts";
import { makeTie, bend, cutPattern, loom, ROWS } from "../src/cloth.ts";

const bytes = readFileSync("public/air.glb");
const { scene } = await new GLTFLoader().parseAsync(
  bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength),
  "",
);
const patterns = Array.from({ length: 16 }, (_, i) =>
  cutPattern((scene.getObjectByName("Ribbon" + (i || "")) as T.Mesh).geometry),
);
const sample = anchors(0)
  .filter((a) => a.tied)
  .map((a) => makeTie(a, patterns));
const pt = (data: Float32Array, tie: Tie, j: number) =>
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
    const d = (j: number) => pt(data, t, j).sub(pt(before, t, j));
    assert.ok(d(25).distanceTo(d(44)) > 0.001);
  }
});

test("the projected foreground ribbon stays selectable after leaving and returning across a tile seam", async () => {
  const { makeShore } = await import("../src/shore.ts");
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
  const at = (x: number, y: number) => {
    cast.setFromCamera(
      new T.Vector2((2 * x) / 1180 - 1, 1 - (2 * y) / 740),
      camera,
    );
    const point = shore.pick(cast.ray);
    assert.ok(point);
    return point;
  };
  for (const segment of [0, -9, 0, 12, 0]) {
    shore.move(segment);
    shore.animate();
    if (segment === 0) {
      assert.equal(at(320, 325).tied, false);
      assert.equal(at(264, 435).slot, 79);
      assert.equal(at(272, 435).slot, 22);
      assert.equal(at(295, 399).slot, 22);
    }
  }
});

test("한 작업만 전송하고 이동 중 늦게 온 자세를 건너뛴다", async (t) => {
  const { simulation } = await import("../src/simulation.ts");
  const jobs: PoseRequest[] = [];
  let background: MockWorker,
    signals = 0;
  const previous = globalThis.Worker;
  t.after(() => {
    if (previous) globalThis.Worker = previous;
    else Reflect.deleteProperty(globalThis, "Worker");
  });
  class MockWorker {
    onmessage!: (event: { data: PoseRequest }) => void;
    onerror!: () => void;
    constructor() {
      background = this;
    }
    postMessage(task: PoseRequest, transfer: Transferable[]) {
      jobs.push(structuredClone(task, { transfer }));
    }
    terminate() {}
  }
  Reflect.set(globalThis, "Worker", MockWorker);
  const cloth = simulation(patterns, () => signals++, true);
  const complete = (n: number) => {
    const task = jobs.shift();
    assert.ok(task);
    task.buffer[0] = n;
    background.onmessage({
      data: structuredClone(task, { transfer: [task.buffer.buffer] }),
    });
  };
  const here = anchors(0),
    there = anchors(3);
  cloth.arrange(here, 0);
  cloth.advance(0, 0.78);
  cloth.arrange(there, 3);
  for (let i = 1; i <= 40; i++) cloth.advance(i / 60, 0.78);
  assert.equal(jobs.length, 1);
  assert.equal(cloth.current.value.image.data[0], 0);
  complete(1);
  assert.equal(cloth.advance(1, 0.78), false);
  assert.equal(jobs[0].center, 3);
  assert.equal(cloth.current.value.image.data[0], 0);
  complete(2);
  assert.equal(cloth.advance(1, 0.78), true);
  assert.equal(cloth.current.value.image.data[0], 2);
  assert.equal(signals, 2);
  cloth.arrange(there.slice(), 3);
  cloth.advance(1.01, 0.78);
  assert.equal(jobs.length, 0);
  cloth.advance(1.05, 0.78);
  assert.equal(jobs.length, 1);
  assert.equal(jobs[0].patterns, null);
  assert.equal(jobs[0].spots, undefined);
  assert.equal(cloth.current.value.image.data[0], 2);
  complete(3);
  assert.equal(cloth.advance(1.05, 0.78), false);
  assert.equal(cloth.current.value.image.data[0], 3);
  // The solver guarantees separation of consecutive samples. A layout
  // change while the current reply is in flight may not skip that sample
  // for the common span, even if a new row needs to wait before showing.
  cloth.setBudget(2);
  cloth.advance(1.095, 0.78);
  assert.equal(jobs.length, 0);
  cloth.advance(1.11, 0.78);
  assert.equal(jobs.length, 1);
  cloth.arrange([...there, ...anchors(4)], 4);
  complete(4);
  assert.equal(cloth.advance(1.12, 0.78), false);
  assert.equal(cloth.current.value.image.data[0], 4);
  assert.equal(jobs[0].center, 4);
  complete(5);
  assert.equal(cloth.advance(1.12, 0.78), true);
  assert.equal(cloth.current.value.image.data[0], 5);
  background!.onerror();
  assert.equal(cloth.advance(1.12, 0.78), false);
  assert.ok(cloth.current.value.image.data.every(Number.isFinite));
  assert.ok(cloth.current.value.image.data[3] > 0.8);
});

test("the knot opens gradually on both ends of every Blender cut", () => {
  for (const { geometry } of patterns) {
    const { position, seam } = geometry.attributes;
    for (const root of [1, 26]) {
      let previous = 0;
      for (let k = root; k < root + 7; k++) {
        const left = seam.array.indexOf(k);
        const right = seam.array.lastIndexOf(k);
        const width = new T.Vector3()
          .fromBufferAttribute(position, left)
          .distanceTo(new T.Vector3().fromBufferAttribute(position, right));
        assert.ok(
          width > 0 && width - previous < 0.016,
          "abrupt change at row " + k,
        );
        previous = width;
      }
    }
  }
});

test("60 Hz display follows the line between solved endpoints, including low tier, pause and layout reuse", async () => {
  const { simulation } = await import("../src/simulation.ts");
  for (const [level, ticks] of [
    [0, 2],
    [1, 3],
    [2, 4],
  ]) {
    const cloth = simulation(patterns, () => {}, level !== 0);
    cloth.setBudget(level);
    cloth.arrange([anchors(0)[0]], 0);
    const textures = new Set<T.DataTexture>();
    const buffers = new Set<ArrayBuffer>();
    let intervals = 0;
    for (let i = 0; i <= 60; i++) {
      cloth.advance(i / 60, 1.55);
      const a = cloth.prior.value.image.data,
        b = cloth.current.value.image.data;
      textures.add(cloth.current.value);
      buffers.add(b.buffer);
      assert.notEqual(a.buffer, b.buffer);
      const mix = cloth.fraction.value;
      const expected = i < ticks ? 1 : ((i % ticks) + 1) / ticks;
      assert.ok(
        Math.abs(expected - mix) < 0.00001,
        [level, i, mix, expected].join(" "),
      );
      if (mix < 0.99999) intervals++;
      const version = cloth.current.value.version;
      cloth.advance(i / 60, 1.55);
      assert.equal(cloth.fraction.value, mix);
      assert.equal(cloth.current.value.version, version);
    }
    assert.ok(intervals >= 29);
    assert.equal(textures.size, 2);
    assert.equal(buffers.size, 3);
    cloth.advance(1.3, 1.55);
    assert.equal(cloth.fraction.value, 1);
    cloth.arrange([anchors(-3)[0]], -3);
    assert.equal(cloth.advance(1.31, 1.55), true);
    assert.equal(cloth.fraction.value, 1);
    cloth.dispose();
  }
});

test("thread texture filters to a neutral tone and keeps the same weave on reload", async () => {
  const { weaveMap } = await import("../src/weave.ts");
  const a = weaveMap(),
    b = weaveMap();
  assert.deepEqual(a.image.data, b.image.data);
  assert.equal(a.minFilter, T.LinearMipmapLinearFilter);
  assert.equal(a.generateMipmaps, true);
  const texels = Array.from(a.image.data as Uint8Array);
  assert.equal(texels.length, 32768);
  assert.ok(
    Math.abs(texels.reduce((x, y) => x + y, 0) / texels.length - 127.5) < 5,
  );
  assert.ok(Math.max(...texels) - Math.min(...texels) > 65);
  a.dispose();
  b.dispose();
});
