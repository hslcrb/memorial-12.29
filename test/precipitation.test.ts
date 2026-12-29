import { test } from "node:test";
import assert from "node:assert/strict";
import { dropGeometry } from "../src/weather.ts";

test("each precipitation quad keeps one seed, the original order and the same two triangles", () => {
  let n = 0;
  const g = dropGeometry(() => ++n / 32768);
  assert.equal(n, 7200 * 3);
  const p = g.attributes.position;
  assert.equal(p.count, 7200 * 4);
  const ids = g.index!.array;
  assert.equal(ids.length, 7200 * 6);
  for (let i = 0; i < 7200; i++) {
    for (let j = 0; j < 4; j++) {
      for (let c = 0; c < 3; c++)
        assert.equal(p.array[(4 * i + j) * 3 + c], (i * 3 + c + 1) / 32768);
    }
    for (const [k, corner] of [0, 1, 2, 0, 2, 3].entries())
      assert.equal(ids[6 * i + k], i * 4 + corner);
  }
});
