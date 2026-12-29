import { test } from "node:test";
import assert from "node:assert/strict";
import * as T from "three";
import { makeMeteors } from "../src/meteors.ts";

function shower() {
  const night = { value: 1 };
  const { mesh, update } = makeMeteors(
    { night },
    "float starVisibility(vec3 ray){return 1.;}",
  );
  return { mesh, update, night };
}

test("the shower sleeps through daylight and quiet gaps, even on a time jump", () => {
  const { mesh, update, night } = shower();
  const geometry = mesh.geometry;
  const tracks = (time: number) => {
    update(time);
    return mesh.visible ? geometry.drawRange.count / 6 : 0;
  };
  assert.equal(mesh.visible, false);
  assert.equal(tracks(0), 0);
  assert.equal(tracks(2.4), 1);
  assert.equal(tracks(2.7), 2);
  assert.equal(tracks(4.2), 1);
  assert.equal(tracks(7.6), 0);
  assert.equal(tracks(82.9), 2);
  assert.equal(tracks(2.7 + 173), 2);
  night.value = 0;
  assert.equal(tracks(2.7), 0);
  night.value = 1;
  assert.equal(tracks(2.7), 2);
  assert.equal(tracks(0), 0);
  let exposed = 0;
  for (let n = 0; n < 1730; n++) {
    const visible = tracks(n / 10);
    assert.ok(visible <= 2);
    if (visible) exposed++;
  }
  assert.ok(exposed < 173 && exposed > 0);
});

test("the first meteor crosses the southern view and all trails fade above the horizon", () => {
  const { mesh } = shower();
  const positions = mesh.geometry.attributes.position;
  const point = (i: number) =>
    new T.Vector3().fromBufferAttribute(positions, i);
  const middle = (i: number) => point(i).lerp(point(i + 1), 0.5);
  const camera = new T.PerspectiveCamera(75, 390 / 844, 0.035, 750);
  camera.rotation.set(0.4, -0.75, 0, "YXZ");
  camera.updateMatrixWorld();
  assert.equal(mesh.material.depthWrite, false);
  assert.equal(mesh.material.depthTest, true);
  assert.equal(mesh.material.forceSinglePass, true);
  assert.equal(mesh.renderOrder, 5);
  for (let i = 0; i < positions.count; i += 4) {
    const start = middle(i);
    const end = middle(i + 2);
    assert.ok(Math.abs(start.length() - 1) < 1e-6);
    assert.ok(Math.abs(end.length() - 1) < 1e-6);
    assert.ok(end.y < start.y && end.y > 0);
    if (i === 0) {
      for (const ray of [start, end]) {
        const p = ray.project(camera);
        assert.ok(Math.abs(p.x) < 1 && Math.abs(p.y) < 1);
      }
    }
  }
});
