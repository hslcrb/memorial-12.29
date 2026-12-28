import { readFileSync } from "node:fs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { climateAt } from "../src/weather.js";

test("atmosphere begins at golden hour, then cycles continuously through five skies", () => {
  const modes = new Set();
  for (let i = 0; i < 1200; i++) {
    const { start, end, mix } = climateAt(i);
    modes.add(start);
    assert.ok(mix >= 0 && mix <= 1 && end === (start + 1) % 5);
  }
  assert.equal(climateAt(0).start, 0);
  assert.equal(modes.size, 5);
});
test("Blender export contains both ribbon UV and wind weights", () => {
  for (const [name, names] of [
    ["coast", ["Frame", "Wire", "Grass", "Reeds", "Ground", "Rocks"]],
    ["air", ["Ribbon", "Sky", "Ocean"]],
  ]) {
    const glb = readFileSync("public/" + name + ".glb");
    const doc = JSON.parse(
      glb.subarray(20, 20 + glb.readUInt32LE(12)).toString(),
    );
    for (const mesh of names) {
      const node = doc.nodes.find((n) => n.name === mesh);
      const p = doc.meshes[node.mesh].primitives[0];
      assert.ok("NORMAL" in p.attributes);
      if (mesh === "Reeds" || mesh === "Grass")
        assert.ok("_BEND" in p.attributes);
      if (mesh === "Ribbon") assert.ok("TEXCOORD_0" in p.attributes);
    }
  }
});
