import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import {
  BufferGeometry,
  Float32BufferAttribute,
  Frustum,
  Group,
  Matrix4,
  Mesh,
  MeshStandardMaterial,
  Texture,
} from "three";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { prepareMarsh } from "../src/marsh.ts";

// Enclose the entire tile, so frustum clipping cannot hide a bad removal.
const all = new Frustum().setFromProjectionMatrix(
  new Matrix4().makeScale(1 / 200, 1 / 20, 1 / 200),
);

// CameraMotion clamps the walk to .62..3.5. The replay's 14 mm bob is
// larger than the walk's 9 mm. Include both extrema of their envelope,
// the entry and return view, focus jumps, and the marker. Restoring a
// saved camera or reading a sheet reuses an eye from this same envelope.
const eyes = [
  [1.61, 0.62],
  [1.65, 0.62],
  [1.61, 3.5],
  [1.65, 3.5],
  [1.63, 1.44],
  [1.616, 1.44],
  [1.644, 1.44],
  [1.63, 1.25],
  [1.63, 1.32],
  [1.63, 2.05],
];

function verifyRay(x: number, y: number, z: number) {
  // No bank displacement below the start of the path ramp.
  assert.ok(z < 0.17);
  for (const [eyeY, eyeZ] of eyes) {
    // Intersect the segment with the actual top plane, independently of
    // the vertex rejection inequality. For a fixed eye, perspective
    // projects triangle edges to segments. Along the eye range the hit z
    // increases with eyeZ and decreases with eyeY, so corners suffice.
    const t = (-0.22 - eyeY) / (y - eyeY);
    assert.ok(t > 0 && t < 1);
    const hitZ = eyeZ + t * (z - eyeZ);
    assert.ok(hitZ >= -1.4 && hitZ < 153.5);
    const farX = 8 * 6 + Math.abs(x);
    assert.ok(3 * (1 - t) + farX * t < 215);
    // Yaw and pitch have no roll. A visible ray's vertical displacement
    // is at most camera depth / cos(half vertical FOV), even in landscape.
    const minDepth = (eyeY + 0.22) * Math.cos((79 * Math.PI) / 360);
    const maxDepth = Math.hypot(3 + farX, eyeY - y, eyeZ - z);
    assert.ok(minDepth > 0.035 && maxDepth < 750);
    // At least one full 16-bit depth step separates the two surfaces.
    assert.ok((0.035 * (1 / t - 1)) / maxDepth > 1 / 65535);
  }
}

test("only whole faces behind the base disappear from the compact Blender shore", async () => {
  const bytes = readFileSync("public/coast.glb");
  const loader = new GLTFLoader().register(() => ({
    name: "geometry-only",
    loadTexture: () => Promise.resolve(new Texture()),
  }));
  const { scene } = await loader.parseAsync(
    bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength),
    "",
  );
  const dress = prepareMarsh(scene, {}, true);
  const tile = scene.clone();
  dress(tile);
  try {
    for (const level of [1, 2]) {
      for (const range of [0, 2, 3]) {
        tile.position.x = range * 6;
        dress.lod(tile, range, level);
        const before = tile.children.map((m) => {
          assert.ok(m instanceof Mesh);
          return { mesh: m, source: m.geometry as BufferGeometry };
        });
        dress.trim(tile, all, 0.35);
        for (const { mesh, source } of before) {
          assert.ok(mesh.visible);
          if (mesh.name !== "Ground" && mesh.name !== "Rocks") {
            assert.equal(mesh.geometry, source);
            continue;
          }
          assert.equal(dress.casts(mesh.name, level), false);
          const p = source.attributes.position;
          const ids = source.index!.array;
          const clipped: BufferGeometry = mesh.geometry;
          assert.equal(clipped.attributes.position, p);
          assert.ok(clipped.drawRange.count < ids.length);
          const key = (a: ArrayLike<number>, i: number) =>
            a[i] + p.count * (a[i + 1] + p.count * a[i + 2]);
          const kept = new Set<number>();
          for (let i = 0; i < clipped.drawRange.count; i += 3)
            kept.add(key(clipped.index!.array, i));
          let removed = 0;
          for (let i = 0; i < ids.length; i += 3) {
            if (kept.delete(key(ids, i))) continue;
            removed++;
            for (let j = i; j < i + 3; j++) {
              const id = ids[j];
              verifyRay(p.getX(id), p.getY(id), p.getZ(id));
            }
          }
          assert.equal(kept.size, 0);
          assert.equal(clipped.drawRange.count + 3 * removed, ids.length);
          assert.ok(removed > 0);
          if (!range)
            assert.equal(removed, mesh.name === "Ground" ? 1013 : 918);
        }
      }
    }
  } finally {
    dress.release(tile);
    dress.dispose();
  }
});

test("a single exposed, movable or shallow corner keeps its whole face", () => {
  const coast = new Group();
  const geometry = new BufferGeometry();
  const points = [
    [-1, -1, -1],
    [1, -1, -1],
    [0, -1, -1.2], // fully covered
    [0, -1, -3], // visible beyond the seaward edge
    [0, -1, 0.2], // bank deformation
    [0, -0.23, -1], // in the depth guard band
    [0, 0, -1], // above the surface
  ];
  geometry.setAttribute(
    "position",
    new Float32BufferAttribute(points.flat(), 3),
  );
  geometry.setIndex([0, 1, 2, 0, 1, 3, 0, 1, 4, 0, 1, 5, 0, 1, 6]);
  const rock = new Mesh(geometry, new MeshStandardMaterial());
  rock.name = "Rocks";
  coast.add(rock);
  for (const compact of [true, false]) {
    const dress = prepareMarsh(coast, {}, compact);
    const tile = coast.clone();
    dress(tile);
    dress.trim(tile, all, 0.35);
    const out = tile.children[0];
    assert.ok(out instanceof Mesh && out.visible);
    if (compact) {
      assert.equal(out.geometry.drawRange.count, 12);
      assert.deepEqual(
        Array.from(out.geometry.index.array.slice(0, 12)),
        Array.from(geometry.index!.array.slice(3)),
      );
    } else assert.equal(out.geometry, geometry);
    dress.release(tile);
    dress.dispose();
  }
});
