// Deterministic work counts at each simulation step. No device FPS claim.
// Browser submission and frame tests live in scripts/walk.ts and phone.ts.
import * as T from "three";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import assert from "node:assert/strict";
import { CAPACITY, segmentAt } from "../src/slots.ts";
import { windLoad, spring } from "../src/weather.ts";
import { trialFixture } from "../src/trial.ts";
const root = process.argv[2] ?? ".";
const { makeShore }: typeof import("../src/shore.ts") = await import(
  resolve(root, "src/shore.ts")
);
const camera = new T.PerspectiveCamera(
  83 - (16 * 390) / 844,
  390 / 844,
  0.035,
  750,
);
camera.rotation.set(-0.225, -0.79, 0, "YXZ");
const loader = new GLTFLoader().register(() => ({
  name: "measure-no-images",
  loadTexture: () => Promise.resolve(new T.Texture()),
}));
async function mesh(name: string) {
  const bytes = readFileSync("public/" + name + ".glb");
  return (
    await loader.parseAsync(
      bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength),
      "",
    )
  ).scene;
}
const coast = await mesh("coast");
// A stand-in only for Canvas2D rasterization. Count all actual calls made by
// the map builder, including distinct text or encoded strokes per position.
let stamps = 0;
const skip = () => {};
const canvas = {
  clearRect: skip,
  save: skip,
  restore: skip,
  translate: skip,
  rotate: skip,
  scale: skip,
  beginPath: skip,
  moveTo: skip,
  lineTo: skip,
  stroke: skip,
  fill: skip,
  quadraticCurveTo: skip,
  arc: skip,
  measureText: () => ({ width: 1200 }),
  fillText: skip,
  getImageData: (x: number, y: number, w: number, h: number) => {
    stamps++;
    return { data: new Uint8ClampedArray(w * h * 4) };
  },
};
Object.defineProperty(globalThis, "document", {
  value: { createElement: () => ({ getContext: () => canvas }) },
  configurable: true,
});
const maps = new Set<T.DataArrayTexture>();
const update = T.DataArrayTexture.prototype.addLayerUpdate;
T.DataArrayTexture.prototype.addLayerUpdate = function (layer: number) {
  maps.add(this);
  return update.call(this, layer);
};
const { center: middle, messages } = trialFixture();
const renderer = {} as T.WebGLRenderer;
for (const mode of [6, 7, 5]) {
  const app = new T.Scene(),
    air = await mesh("air");
  const u = {
    clockTime: { value: 0 },
    wind: { value: 0.78 },
    snow: { value: Number(mode === 7) },
    rain: { value: Number(mode === 5) },
    night: { value: Number(mode !== 5) },
  };
  app.fog = new T.FogExp2(
    0x81919e,
    0.042 + 0.029 * u.snow.value + 0.041 * u.rain.value,
  );
  const shore = makeShore(app, coast.clone(), air, u, messages, true, skip, 2);
  let triangles = 0,
    casters = 0,
    writes = 0,
    bytes = 0,
    inkBytes = 0,
    poseBytes = 0,
    poseRows = 0,
    cold = 0,
    seam = 0;
  const versions = new Map<unknown, number>();
  const uniforms: Record<string, T.IUniform<T.DataTexture>> = {};
  let state = { bend: 0.78, speed: 0 };
  stamps = 0;
  maps.clear();
  for (let i = 0; i <= 18 * 18; i++) {
    const t = i / 18;
    const p = t / 4.5;
    const x = middle - 7.29 + 7.29 * (2 - Math.abs(p - 2));
    camera.position.set(x, 1.63 + 0.014 * Math.sin(1.62 * t * 6.7), 1.44);
    const gust =
      mode !== 5 || p <= 2 ? 0 : 0.55 * Math.sin((p - 2) * 1.5 * Math.PI) ** 2;
    state = spring(
      state,
      windLoad(t, u.rain.value, u.snow.value) + gust,
      1 / 18,
    );
    u.clockTime.value = t;
    u.wind.value = state.bend;
    const start = stamps;
    shore.move(segmentAt(x));
    assert.ok(shore.animate(x, camera));
    assert.equal(shore.occupied(), 3 * CAPACITY);
    if (i === 0) cold = stamps;
    else seam = Math.max(seam, stamps - start);
    for (const map of maps) {
      inkBytes += map.layerUpdates.size * map.image.width * map.image.height;
      map.clearLayerUpdates();
    }
    app.traverseVisible((m) => {
      if (
        !(m instanceof T.Mesh) ||
        !(m.geometry instanceof T.InstancedBufferGeometry)
      )
        return;
      if (!uniforms.spines && m.geometry.attributes.peg)
        m.material.onBeforeCompile(
          { uniforms, vertexShader: "", fragmentShader: "" },
          renderer,
        );
      const g = m.geometry;
      const faces = g.index!.count / 3;
      triangles += faces * g.instanceCount;
      if (m.castShadow && mode !== 5) {
        const group = null as unknown as T.Group;
        const saved = g.instanceCount;
        m.onBeforeShadow(
          renderer,
          app,
          camera,
          camera,
          g,
          m.customDepthMaterial!,
          group,
        );
        casters += faces * g.instanceCount;
        m.onAfterShadow(
          renderer,
          app,
          camera,
          camera,
          g,
          m.customDepthMaterial!,
          group,
        );
        assert.equal(g.instanceCount, saved);
      }
      for (const attr of Object.values(g.attributes)) {
        const a =
          attr instanceof T.InterleavedBufferAttribute ? attr.data : attr;
        if (versions.get(a) === a.version) continue;
        versions.set(a, a.version);
        if (!a.updateRanges.length) continue;
        writes++;
        for (const range of a.updateRanges)
          bytes += range.count * a.array.BYTES_PER_ELEMENT;
      }
    });
    for (const binding of [uniforms.spines, uniforms.priorSpines]) {
      const map = binding.value;
      if (!map.version || versions.get(map) === map.version) continue;
      versions.set(map, map.version);
      if (!map.updateRanges.length) {
        assert.ok(map.image.data);
        poseBytes += map.image.data.byteLength;
        poseRows += map.image.height;
      }
      for (const range of map.updateRanges) {
        assert.equal(range.count, map.image.width * 4);
        assert.equal(range.start % range.count, 0);
        poseRows++;
        poseBytes += range.count * 4;
      }
      map.clearUpdateRanges();
    }
  }
  console.log(
    JSON.stringify({
      mode,
      steps: 325,
      triangles,
      casters,
      writes,
      bytes,
      stamps,
      inkBytes,
      poseBytes,
      poseRows,
      cold,
      seam,
    }),
  );
  shore.dispose();
}
T.DataArrayTexture.prototype.addLayerUpdate = update;
