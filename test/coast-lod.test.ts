import { readFileSync } from "node:fs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { Texture, Mesh, type Group, type BufferGeometry } from "three";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { prepareMarsh } from "../src/marsh.ts";

// Use the actual exported topology. Texture decoding requires a browser,
// while geometry, wind weights and tile selection are independent of pixels.
const file = readFileSync("public/coast.glb");
const loader = new GLTFLoader().register(() => ({
  name: "test-without-images",
  loadTexture: () => Promise.resolve(new Texture()),
}));
const { scene } = await loader.parseAsync(
  file.buffer.slice(file.byteOffset, file.byteOffset + file.byteLength),
  "",
);
const dress = prepareMarsh(scene, {});
function tile(x: number) {
  const g = scene.clone();
  g.position.x = x;
  dress(g);
  return g;
}
const mesh = (g: Group, name: string) => {
  const obj = g.getObjectByName(name);
  assert.ok(obj instanceof Mesh);
  const geometry: BufferGeometry = obj.geometry;
  const index = geometry.index;
  assert.ok(index);
  return geometry as BufferGeometry & { index: typeof index };
};

test("only the central span clears whole plants from the marker", () => {
  const center = tile(0),
    neighbour = tile(6);
  for (const name of ["Grass", "Reeds"]) {
    const full = mesh(scene, name),
      clear = mesh(center, name);
    assert.equal(mesh(neighbour, name), full);
    assert.ok(clear.index.count < full.index.count);
    const { _shoot: phase, position: p } = full.attributes;
    const kept = new Set(Array.from(clear.index.array, (i) => phase.getX(i)));
    const vertices = new Set(clear.index.array);
    for (const i of full.index.array) {
      assert.equal(kept.has(phase.getX(i)), vertices.has(i));
      if (!vertices.has(i))
        assert.ok(p.getZ(i) > 1, "retain the vegetation along the fence");
    }
    dress.lod(center, 7, 2);
    for (const i of mesh(center, name).index.array) assert.ok(vertices.has(i));
    dress.lod(center, 0, 0);
    assert.equal(mesh(center, name), clear);
  }
});

test("distant tiles share attributes, keep every seam and use fewer faces", () => {
  const east = tile(12),
    west = tile(-12);
  const tris = (g: Group) =>
    g.children.reduce((sum, m) => sum + mesh(g, m.name).index.count / 3, 0);
  const full = tris(east);
  for (const level of [0, 1, 2]) {
    dress.lod(east, 1, level);
    assert.equal(tris(east), full);
    dress.lod(east, 2, level);
    const mid = tris(east);
    assert.ok(mid < 0.5 * full);
    dress.lod(east, 5 - level, level);
    assert.ok(tris(east) < 0.35 * full);
    dress.lod(west, 8, level);
    for (const { name } of scene.children) {
      const geometry = mesh(scene, name);
      const far = mesh(east, name);
      assert.equal(far, mesh(west, name));
      for (const key in geometry.attributes)
        assert.equal(far.attributes[key], geometry.attributes[key]);
    }
    const bank = mesh(east, "Ground"),
      p = bank.attributes.position;
    const used = new Set(bank.index.array);
    for (let i = 0; i < p.count; i++)
      if (Math.abs(p.getX(i)) === 3) assert.ok(used.has(i));
  }
});

test("flat wire keeps every diamond with front-facing, non-degenerate faces", () => {
  const g = tile(24);
  dress.lod(g, 4, 1);
  const wire = mesh(g, "Wire"),
    p = wire.attributes.position,
    index = wire.index.array;
  assert.equal(index.length / 3, 92 * 16 * 2);
  for (let i = 0; i < index.length; i += 3) {
    const a = index[i],
      b = index[i + 1],
      c = index[i + 2];
    const area =
      (p.getX(b) - p.getX(a)) * (p.getY(c) - p.getY(a)) -
      (p.getX(c) - p.getX(a)) * (p.getY(b) - p.getY(a));
    assert.ok(area > 0);
  }
});
