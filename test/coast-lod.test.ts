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

test("phone culling retains every on-screen anchor and reuses near buffers across both seams", async () => {
  const { makeShore } = await import("../src/shore.ts");
  const { segmentAt, CAPACITY } = await import("../src/slots.ts");
  const {
    Scene,
    FogExp2,
    Frustum,
    Matrix4,
    PerspectiveCamera,
    Vector3,
    InstancedBufferGeometry,
  } = await import("three");
  const bytes = readFileSync("public/air.glb");
  const air = await new GLTFLoader().parseAsync(
    bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength),
    "",
  );
  const app = new Scene();
  app.fog = new FogExp2(0x81919e, 0.083);
  const u = {
    clockTime: { value: 0 },
    wind: { value: 1.56 },
    rain: { value: 1 },
    snow: { value: 0 },
  };
  const shore = makeShore(app, scene.clone(), air.scene, u, new Map(), true);
  const camera = new PerspectiveCamera(79, 390 / 844, 0.035, 750);
  const clip = new Frustum(),
    matrix = new Matrix4(),
    position = new Vector3();
  const buffers = new Set<number>();
  let compared = 0;
  let narrowest = Infinity;
  try {
    for (const x of [0.34, 2.9, 3.1, 3.2, 2.9, -2.9, -3.1, -2.95]) {
      shore.move(segmentAt(x));
      for (const yaw of [0.79, 0, -0.96]) {
        camera.position.set(x, 1.63, 1.44);
        camera.rotation.set(-0.225, -yaw, 0, "YXZ");
        assert.ok(shore.animate(x, camera));
        clip.setFromProjectionMatrix(
          matrix.multiplyMatrices(
            camera.projectionMatrix,
            camera.matrixWorldInverse,
          ),
        );
        const ids = new Set<number>();
        app.traverse((obj) => {
          if (
            !(obj instanceof Mesh) ||
            !(obj.geometry instanceof InstancedBufferGeometry)
          )
            return;
          buffers.add(obj.geometry.id);
          if (!obj.visible || !obj.parent?.visible) return;
          const { peg } = obj.geometry.attributes;
          for (let i = 0; i < obj.geometry.instanceCount; i++)
            ids.add(peg.getW(i));
        });
        narrowest = Math.min(narrowest, ids.size);
        for (const spot of shore.spots()) {
          if (!spot.tied || Math.abs(spot.segment - segmentAt(x)) > 1) continue;
          if (!clip.containsPoint(position.set(spot.x, spot.y, 0))) continue;
          const id = (((spot.segment % 3) + 3) % 3) * CAPACITY + spot.slot;
          assert.ok(ids.has(id), "missing on-screen anchor " + id);
          compared++;
        }
      }
    }
    assert.ok(compared > 500);
    assert.equal(buffers.size, 3 * 16);
    assert.ok(narrowest < 2 * 176);
  } finally {
    shore.dispose();
  }
});

test("mobile patch clipping keeps every visible wire face at both budgets and reuses the index", async () => {
  const { PerspectiveCamera, Frustum, Matrix4, Vector3 } =
    await import("three");
  const clip = new Frustum(),
    matrix = new Matrix4(),
    v = new Vector3();
  const camera = new PerspectiveCamera(75.6, 390 / 844, 0.035, 750);
  const bank = prepareMarsh(scene.clone(), {}, true);
  const g = scene.clone();
  bank(g);
  const wire = g.getObjectByName("Wire");
  assert.ok(wire instanceof Mesh);
  const full = mesh(scene, "Wire");
  const p = full.attributes.position,
    ids = full.index.array;
  const pool = new Set();
  let checked = 0;
  const vertices = new Uint8Array(p.count);
  try {
    for (let i = 0; i < 24; i++) {
      const level = 1 + (i % 2);
      camera.position.set(0.34, 1.63, 1.44);
      camera.rotation.set(-0.225, -0.16 * i, 0, "YXZ");
      camera.aspect = i % 3 === 2 ? 844 / 390 : 390 / 844;
      camera.updateProjectionMatrix();
      camera.updateMatrixWorld();
      clip.setFromProjectionMatrix(
        matrix.multiplyMatrices(
          camera.projectionMatrix,
          camera.matrixWorldInverse,
        ),
      );
      bank.lod(g, 0, level);
      wire.castShadow = i % 3 === 1;
      bank.trim(g, clip, level === 1 ? 0.95 : 0.35);
      const current = mesh(g, "Wire");
      if (current !== full) pool.add(current.id);
      const count = wire.visible
        ? Math.min(current.index.count, current.drawRange.count)
        : 0;
      assert.ok(count <= current.index.count);
      if (!i) assert.ok(count < full.index.count * 0.55);
      const sent = new Set<number>();
      const code = (a: ArrayLike<number>, j: number) =>
        a[j] + p.count * (a[j + 1] + p.count * a[j + 2]);
      for (let j = 0; j < count; j += 3) sent.add(code(current.index.array, j));
      for (let j = 0; j < p.count; j++)
        vertices[j] = Number(clip.containsPoint(v.fromBufferAttribute(p, j)));
      for (let j = 0; j < ids.length; j += 3)
        if (vertices[ids[j]] || vertices[ids[j + 1]] || vertices[ids[j + 2]]) {
          assert.ok(sent.has(code(ids, j)));
          checked++;
        }
    }
    assert.equal(pool.size, 1);
    assert.ok(checked > 10000);
  } finally {
    bank.release(g);
    bank.dispose();
  }
});

test("the view keeps shadows cast into frame by hidden objects", async () => {
  const { inView } = await import("../src/marsh.ts");
  const { Frustum, Box3, Vector3, Matrix4 } = await import("three");
  const clip = new Frustum().setFromProjectionMatrix(new Matrix4());
  const box = new Box3(new Vector3(1.1, 0.9, -1.1), new Vector3(1.2, 1, -1));
  assert.equal(inView(clip, box, false, 0.35), false);
  assert.equal(inView(clip, box, true, 0.35), true);
  box.translate(new Vector3(4, 0, 0));
  assert.equal(inView(clip, box, true, 0.35), false);
});
