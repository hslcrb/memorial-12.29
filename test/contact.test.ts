import type { Mesh } from "three";
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { anchors } from "../src/slots.ts";
import { makeTie, cutPattern, ROWS, loom } from "../src/cloth.ts";
import { profiles, createContacts } from "../src/contact.ts";

const model = readFileSync(new URL("../public/air.glb", import.meta.url));
const { scene } = await new GLTFLoader().parseAsync(
  model.buffer.slice(model.byteOffset, model.byteOffset + model.byteLength),
  "",
);
const shapes = profiles(
  Array.from({ length: 16 }, (_, i) =>
    cutPattern((scene.getObjectByName("Ribbon" + (i || "")) as Mesh).geometry),
  ),
);

test("돌풍과 긴 프레임에도 매듭은 그대로, 철망과 곁의 천에 걸렸다가 풀린다", () => {
  const solver = createContacts(shapes),
    { data } = loom();
  const full = [-1, 0, 1].flatMap(anchors);
  solver.arrange(full, 0);
  const trace = { ownTail: 0, onCloth: 0, onWire: 0, held: 0, releases: 0 };
  const row = ROWS * 8;
  const fixed: Float32Array[] = [];
  let time = 0;
  for (let i = 0; i < 28; i++) {
    time += i === 12 ? 0.26 : 1 / 24;
    const stats = solver.advance(time, 0.94 + 0.64 * Math.sin(i * 0.17), data);
    for (const key of Object.keys(trace) as (keyof typeof trace)[])
      trace[key] += stats[key];
    let longest = 0,
      opening = 0;
    for (let p = 0; p < data.length; p += row) {
      if (!i) fixed.push(data.slice(p, p + 8));
      else assert.deepEqual(data.subarray(p, p + 8), fixed[p / row]);
      assert.ok(
        data[p + 8] > 0 && data[p + 26 * 8] < 0,
        "two separate knot exits",
      );
      for (let q = p + 8; q < p + row; q += 8) {
        const distance =
          q === p + 8 || q === p + 26 * 8
            ? 0
            : Math.hypot(
                data[q] - data[q - 8],
                data[q + 1] - data[q - 7],
                data[q + 2] - data[q - 6],
              );
        if (!distance) opening = Math.max(opening, data[q + 2]);
        longest = Math.max(longest, distance);
      }
    }
    assert.ok(longest < 0.13, "overstretched link " + longest);
    assert.ok(opening < 0.05, "separated knot " + opening);
  }
  for (const [event, total] of Object.entries(trace))
    assert.ok(total > 0, event);
  const still = data.slice();
  solver.advance(time, 0.94 + 0.64 * Math.sin(27 * 0.17), data);
  assert.deepEqual(still, data);
});

test("세 구간을 건너 돌아올 때 새 천이 이전 매듭의 위치와 속도를 물려받지 않는다", () => {
  const solver = createContacts(shapes),
    { data } = loom();
  for (const center of [-2, 1, 4, -2]) {
    const a = anchors(center)[32],
      b = anchors(center)[120];
    solver.arrange([a, b], center);
    solver.advance(0, 0.78, data);
    const fresh = createContacts(shapes),
      next = loom().data;
    fresh.arrange([b, a], center);
    fresh.advance(0, 0.78, next);
    for (const spot of [a, b]) {
      const p = makeTie(spot, shapes).row * ROWS * 8;
      assert.deepEqual(
        data.slice(p, p + ROWS * 8),
        next.slice(p, p + ROWS * 8),
      );
    }
    solver.advance(0.31, 1.45, data);
  }
});
