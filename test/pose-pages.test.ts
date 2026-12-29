import assert from "node:assert/strict";
import { test } from "node:test";
import { readFileSync } from "node:fs";
import * as T from "three";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { cutPattern, ROWS, type PoseTexture } from "../src/cloth.ts";
import { simplifyPattern } from "../src/mobile-weave.ts";
import { makeShore } from "../src/shore.ts";
import { segmentAt } from "../src/slots.ts";
import { simulation } from "../src/simulation.ts";

// Replay the actual submitted ranges into two otherwise empty CPU mirrors.
// Compare with all 360 floats per original address, including both ends of
// an interpolation after turning faster than the solver updates.
test("빠른 시선 전환과 구간 이동 뒤에도 화면과 그림자의 두 자세가 원본과 일치한다", async () => {
  const bytes = readFileSync("public/air.glb");
  const { scene: air } = await new GLTFLoader().parseAsync(
    bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength),
    "",
  );
  const patterns = Array.from({ length: 16 }, (_, i) => {
    const m = air.getObjectByName("Ribbon" + (i || ""));
    assert.ok(m instanceof T.Mesh);
    return simplifyPattern(cutPattern(m.geometry.clone()));
  });
  const full = simulation(patterns, () => {}, true);
  full.setBudget(2);
  const u = {
    clockTime: { value: 0 },
    wind: { value: 1.56 },
    rain: { value: 0 },
    snow: { value: 0 },
  };
  const scene = new T.Scene();
  const shore = makeShore(
    scene,
    new T.Group(),
    air,
    u,
    new Map(),
    true,
    () => {},
    2,
  );
  const camera = new T.PerspectiveCamera(75.6, 390 / 844, 0.035, 750);
  const mirrors = new Map<PoseTexture, Float32Array>();
  function uploaded(t: PoseTexture) {
    if (!mirrors.has(t))
      mirrors.set(t, new Float32Array(t.image.data.length).fill(NaN));
    const target = mirrors.get(t)!;
    for (const { start, count } of t.updateRanges) {
      assert.equal(start % count, 0);
      assert.equal(count, t.image.width * 4);
      target.set(t.image.data.subarray(start, start + count), start);
    }
    t.clearUpdateRanges();
    return target;
  }
  const uniforms: Record<string, T.IUniform<PoseTexture>> = {};
  const stride = ROWS * 8;
  let previous = 0,
    shadows = 0;
  try {
    for (const [i, x] of [
      0.2, 0.5, 1, 2, 2.4, 2.9, 3.2, 3.6, 3.4, 3.2, 3.1, 3.05, 2.8, -3.2,
    ].entries()) {
      const time = (u.clockTime.value = i / 60);
      camera.position.set(x, 1.63, 1.44);
      camera.rotation.set(-0.225, i % 2 ? 0.9 : -0.76, 0, "YXZ");
      const center = segmentAt(x);
      if (shore.move(center))
        full.arrange(
          shore
            .spots()
            .filter((a) => Math.abs(a.segment - center) <= 1 && a.tied),
          center,
        );
      full.advance(time, u.wind.value);
      assert.ok(shore.animate(x, camera));
      scene.traverseVisible((mesh) => {
        if (
          !(mesh instanceof T.Mesh) ||
          !(mesh.geometry instanceof T.InstancedBufferGeometry)
        )
          return;
        if (!uniforms.spines)
          mesh.material.onBeforeCompile(
            { uniforms, vertexShader: "", fragmentShader: "" },
            {},
          );
        const g = mesh.geometry;
        const { peg, inkTile } = g.attributes;
        const count = g.instanceCount;
        const args = [
          {} as T.WebGLRenderer,
          scene,
          camera,
          camera,
          g,
          mesh.customDepthMaterial!,
          new T.Group(),
        ] as const;
        if (mesh.castShadow) mesh.onBeforeShadow(...args);
        shadows += g.instanceCount - count;
        const check = (
          target: T.IUniform<PoseTexture>,
          reference: PoseTexture,
        ) => {
          const pixels = uploaded(target.value);
          for (let j = 0; j < g.instanceCount; j++) {
            const tile = inkTile.getX(j) * stride;
            const row = peg.getW(j) * stride;
            const pose = target.value.image.data.subarray(tile, tile + stride);
            assert.deepEqual(
              pixels.subarray(tile, tile + stride),
              pose,
              "mirror " + [i, tile / stride, row / stride],
            );
            assert.deepEqual(
              pose,
              reference.image.data.subarray(row, row + stride),
              "pose " + [i, tile / stride, row / stride],
            );
          }
        };
        check(uniforms.spines, full.current.value);
        if (full.fraction.value < 1) {
          previous += g.instanceCount;
          check(uniforms.priorSpines, full.prior.value);
        }
        if (mesh.castShadow) mesh.onAfterShadow(...args);
        assert.equal(g.instanceCount, count);
      });
    }
    assert.equal(mirrors.size, 2);
    assert.ok(previous > 100);
    assert.ok(shadows > 0);
  } finally {
    shore.dispose();
    full.dispose();
  }
});
