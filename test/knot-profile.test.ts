import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { Mesh } from "three";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { cutPattern, type Pattern } from "../src/cloth.ts";
import { profiles } from "../src/contact.ts";
import { simplifyPattern } from "../src/mobile-weave.ts";

function verify(pattern: Pattern) {
  const { position, seam } = pattern.geometry.attributes;
  const ids = pattern.geometry.index.array;
  const [shape] = profiles([pattern]);
  const addresses = new Map<number, number>();
  // Walk the Blender triangles in their original order. Check every corner,
  // including duplicate positions on separate folds, after renumbering.
  let k = 0;
  for (let i = 0; i < ids.length; i += 3) {
    if (seam.getX(ids[i])) continue;
    for (let j = i; j < i + 3; j++) {
      const id = ids[j];
      assert.equal(seam.getX(id), 0);
      const packed = shape.knot[k++];
      if (!addresses.has(id)) addresses.set(id, packed);
      assert.equal(packed, addresses.get(id));
      for (let c = 0; c < 3; c++)
        assert.equal(shape.fixed[3 * packed + c], position.getComponent(id, c));
    }
  }
  assert.ok(k > 0);
  assert.equal(k, shape.knot.length);
  assert.equal(new Set(shape.knot).size, addresses.size);
  assert.equal(shape.fixed.length, addresses.size * 3);
}

test("packed worker knots match every indexed face in all 16 full and mobile cuts", async () => {
  const file = readFileSync("public/air.glb");
  const { scene } = await new GLTFLoader().parseAsync(
    file.buffer.slice(file.byteOffset, file.byteOffset + file.byteLength),
    "",
  );
  for (let i = 0; i < 16; i++) {
    const mesh = scene.getObjectByName("Ribbon" + (i || ""));
    assert.ok(mesh instanceof Mesh);
    const pattern = cutPattern(mesh.geometry);
    verify(pattern);
    verify(simplifyPattern(pattern));
  }
});
