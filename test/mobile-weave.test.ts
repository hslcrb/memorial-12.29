import { Mesh } from "three";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { cutPattern, ROWS } from "../src/cloth.ts";
import { profiles } from "../src/contact.ts";
import { simplifyPattern } from "../src/mobile-weave.ts";

test("all 16 mobile weaves keep their collision spine, edges and winding", async () => {
  const file = readFileSync("public/air.glb");
  const { scene } = await new GLTFLoader().parseAsync(
    file.buffer.slice(file.byteOffset, file.byteOffset + file.byteLength),
    "",
  );
  let before = 0,
    after = 0;
  for (let style = 0; style < 16; style++) {
    const mesh = scene.getObjectByName("Ribbon" + (style || ""));
    assert.ok(mesh instanceof Mesh);
    const pattern = cutPattern(mesh.geometry);
    const { geometry, center, steps } = pattern;
    const attributes = { ...geometry.attributes };
    const { seam, uv } = attributes;
    const full = geometry.index.count;
    assert.equal(simplifyPattern(pattern), pattern);
    assert.equal(center, pattern.center);
    assert.equal(steps, pattern.steps);
    for (const [key, value] of Object.entries(attributes))
      assert.equal(geometry.getAttribute(key), value);
    const index = geometry.index.array;
    before += full;
    after += index.length;
    assert.ok(index.length < full * 0.55);
    const bands = Array.from({ length: ROWS }, () => new Set());
    for (const i of index) bands[seam.getX(i)].add(uv.getX(i));
    const [shape] = profiles([pattern]);
    const expected = Array.from({ length: ROWS }, () => [] as number[]);
    const live = new Set(index);
    for (let i = 0; i < seam.count; i++) {
      const row = seam.getX(i);
      if (!row || !live.has(i)) continue;
      const p = geometry.attributes.position;
      expected[row].push(p.getX(i), p.getY(i), p.getZ(i));
    }
    for (let i = 1; i < ROWS; i++) {
      const row = bands[i];
      // A decimation change must never remove a visible peak from the
      // collision shape, or put unused folds back into its hot path.
      assert.deepEqual(Array.from(shape.sections[i]), expected[i]);
      assert.ok(row.size === 3 || row.size === 4);
      for (const u of [0, 0.5, 1]) assert.ok(row.has(u));
    }

    // The two knot wraps can overlap exactly in UV. Ensure even a double
    // hitch has independent connected components and no bridges to a tail.
    const long = seam.array.indexOf(1),
      short = seam.array.indexOf(26);
    const part = (i: number) =>
      i < 105 ? 0 : i < 210 ? 1 : i < long ? 2 : i < short ? 3 : 4;
    for (let i = 0; i < index.length; i += 3) {
      const a = index[i],
        b = index[i + 1],
        c = index[i + 2];
      assert.equal(part(a), part(b));
      assert.equal(part(a), part(c));
      const area =
        (uv.getX(b) - uv.getX(a)) * (uv.getY(c) - uv.getY(a)) -
        (uv.getX(c) - uv.getX(a)) * (uv.getY(b) - uv.getY(a));
      assert.ok(area < 0);
      if (part(a) >= 3) {
        const rows = [seam.getX(a), seam.getX(b), seam.getX(c)];
        assert.equal(Math.max(...rows) - Math.min(...rows), 1);
      }
    }
  }
  assert.ok(after <= before * 0.5);
});
