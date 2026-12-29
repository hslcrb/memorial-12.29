import { readFileSync } from "node:fs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { climateAt } from "../src/weather.ts";

import { cycle, Seasons, windLoad, seaResponse } from "../src/season.ts";

test("a continuous evening, winter night, snowfall, clearing, dawn and day", () => {
  const order: number[] = [];
  const weather = new Seasons();
  let prev = Array.from(weather.sample(0, 0, 0, false));
  for (let i = 0; i <= cycle * 10; i++) {
    const t = i / 10;
    const { start, end, mix } = climateAt(t);
    if (start !== order.at(-1)) order.push(start);
    const w = weather.sample(t, t, 0, false);
    assert.equal(w[start], 1 - mix);
    assert.equal(w[end], mix);
    assert.ok(w.every((n, j) => Math.abs(n - prev[j]) < 0.01));
    prev = Array.from(w);
  }
  assert.deepEqual(order, [0, 5, 6, 5, 1, 2, 3, 4, 0]);
  assert.deepEqual(climateAt(cycle), climateAt(0));
  assert.equal(climateAt(508).start, 4);
});
test("switches blend from the current sky and reduced motion takes effect immediately", () => {
  const weather = new Seasons();
  const at = (t: number, mode: number, still = false) =>
    Array.from(weather.sample(t, t, mode, still));
  assert.equal(at(0, 1)[0], 1);
  at(1, 6);
  const midway = at(1.675, 6);
  assert.ok(Math.abs(midway[5] - 0.5) < 1e-6);
  assert.deepEqual(at(1.675, 7), midway);
  assert.equal(at(4, 7)[6], 1);
  assert.equal(at(4, 2, true)[1], 1);
  assert.equal(at(4, 6, true)[5], 1);
  assert.equal(at(4, 0, true)[0], 1);
});
test("wind drops before the sea settles, with both lulls and breaking waves", () => {
  let wave = 0.95,
    min = Infinity,
    max = 0;
  for (let i = 0; i < 180 * 60; i++) {
    const t = i / 60;
    const load = windLoad(t, 0);
    const storm = windLoad(t, 1);
    assert.ok(load > 0 && load <= storm && storm <= 1.561);
    assert.ok(windLoad(t, 0, 1) < 0.51);
    wave = seaResponse(wave, load, 1 / 60);
    min = Math.min(min, wave);
    max = Math.max(max, wave);
  }
  assert.ok(min < 0.49 && max > 1.23);
  assert.ok(seaResponse(1.4, 0.15, 2) > 1);
  for (const rate of [18, 36, 60]) {
    let h = 1.4;
    for (let i = 0; i < rate * 6; i++) h = seaResponse(h, 0.15, 1 / rate);
    assert.ok(Math.abs(h - seaResponse(1.4, 0.15, 6)) < 1e-10);
  }
});
test("Blender export contains both ribbon UV and wind weights", () => {
  for (const [name, names] of [
    ["coast", ["Frame", "Wire", "Grass", "Reeds", "Ground", "Rocks"]],
    ["air", ["Ribbon", "Sky", "Ocean"]],
  ] as const) {
    const glb = readFileSync("public/" + name + ".glb");
    const doc = JSON.parse(
      glb.subarray(20, 20 + glb.readUInt32LE(12)).toString(),
    );
    for (const mesh of names) {
      const node = doc.nodes.find((n: { name: string }) => n.name === mesh);
      const p = doc.meshes[node.mesh].primitives[0];
      assert.ok("NORMAL" in p.attributes);
      if (mesh === "Reeds" || mesh === "Grass")
        assert.ok("_BEND" in p.attributes);
      if (mesh === "Ribbon") assert.ok("TEXCOORD_0" in p.attributes);
    }
  }
});

test("wind bends with inertia, settles, and stays stable across frame rates", async () => {
  const { spring } = await import("../src/weather.ts");
  const simulate = (rate: number) => {
    let state = { bend: 0, speed: 0 };
    for (let i = 0; i < rate * 3; i++) {
      const prior = state;
      state = spring(state, 1, 1 / rate);
      assert.ok(state.bend >= 0 && state.bend < 1.25);
      if (!i) assert.ok(state.bend < 0.5);
      if (i === rate * 3 - 1) assert.ok(Math.abs(prior.speed) < 0.002);
    }
    return state.bend;
  };
  for (const rate of [10, 30, 60, 120])
    assert.ok(Math.abs(simulate(rate) - 1) < 0.001);
});
