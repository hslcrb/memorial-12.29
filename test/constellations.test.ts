import assert from "node:assert/strict";
import { test } from "node:test";
import * as T from "three";
import {
  equatorial,
  galacticCenter,
  galacticNorth,
  landmarks,
  makeStars,
  skyRotation,
} from "../src/constellations.ts";

function close(a: number, b: number, e = 1e-10) {
  assert.ok(Math.abs(a - b) <= e, `${a} and ${b} differ`);
}

function ray(name: keyof typeof landmarks, seconds = 0) {
  const [hours, dec] = landmarks[name];
  return equatorial(hours, dec).applyMatrix3(skyRotation(seconds));
}
function altitude(v: T.Vector3) {
  return T.MathUtils.radToDeg(Math.asin(v.y));
}

test("from 35° north, Sirius rises left of south, culminates, then sets to the right", () => {
  const sirius = ray("Sirius");
  close(altitude(sirius), 30.9437, 0.0001);
  close(
    T.MathUtils.radToDeg(Math.atan2(sirius.x, -sirius.z)),
    -33.9846,
    0.0001,
  );
  const transit = (6.7525 - 4.75) * 600;
  const highest = ray("Sirius", transit);
  close(highest.x, 0);
  close(altitude(highest), 90 - 35 - 16.716);
  assert.ok(ray("Sirius", 2 * transit).x > 0);
  assert.ok(ray("Sirius", transit + 7200).y < 0);
  close(altitude(ray("Diphda")), 12.0215, 0.0001);
});

test("Polaris stays north while the belt of Orion and Galactic plane rotate together", () => {
  const left = ray("Alnitak"),
    middle = ray("Alnilam"),
    right = ray("Mintaka");
  assert.ok(left.x < middle.x && middle.x < right.x);
  const span = T.MathUtils.radToDeg(left.angleTo(right));
  assert.ok(span > 2.7 && span < 2.8);
  close(galacticCenter.dot(galacticNorth), 0);
  const matrix = new T.Matrix3();
  for (const t of [0, 60, 1200, 4000, 7199, 12000, 14399, 14400, 36000]) {
    assert.equal(skyRotation(t, matrix), matrix);
    close(matrix.determinant(), 1);
    const pole = equatorial(0, 90).applyMatrix3(matrix);
    close(altitude(pole), 35);
    close(pole.x, 0);
    assert.ok(pole.z > 0);
    close(T.MathUtils.radToDeg(ray("Polaris", t).angleTo(pole)), 0.736);
    close(
      T.MathUtils.radToDeg(ray("Alnitak", t).angleTo(ray("Mintaka", t))),
      span,
    );
    close(
      galacticNorth.clone().applyMatrix3(matrix).dot(ray("Alnilam", t)),
      galacticNorth.dot(
        middle.clone().applyMatrix3(skyRotation(0).transpose()),
      ),
    );
  }
  close(left.distanceTo(ray("Alnitak", 14400)), 0);
  assert.ok(T.MathUtils.radToDeg(left.angleTo(ray("Alnitak", 60))) <= 1.5);
});

test("mobile keeps every named star and the same faint-star field in one depth-tested batch", () => {
  const u = {
    clockTime: { value: 0 },
    night: { value: 1 },
    skyRotation: { value: skyRotation(0) },
  };
  const full = makeStars(u);
  const phone = makeStars(u, true);
  for (const attr of ["position", "spark"]) {
    const a = phone.geometry.getAttribute(attr),
      b = full.geometry.getAttribute(attr);
    assert.equal(a.count, 4096);
    assert.equal(b.count, 8192);
    assert.deepEqual(a.array, b.array.slice(0, a.array.length));
  }
  const v = new T.Vector3();
  const catalog = Object.values(landmarks);
  for (const stars of [full, phone]) {
    assert.equal(stars.geometry.groups.length, 0);
    assert.equal(stars.material.depthWrite, false);
    assert.equal(stars.material.depthTest, true);
    assert.equal(stars.material.uniforms.skyRotation, u.skyRotation);
    const points = stars.geometry.getAttribute("position");
    let band = 0;
    for (let i = 0; i < points.count; i++) {
      v.fromBufferAttribute(points, i);
      close(v.length(), 1, 1e-7);
      if (i < catalog.length) {
        const [a, b] = catalog[i];
        close(v.distanceTo(equatorial(a, b)), 0, 1e-7);
      } else if (Math.abs(v.dot(galacticNorth)) < Math.sin(Math.PI / 18))
        band++;
    }
    // The ±10° band occupies 17.4% of the sky by solid angle.
    assert.ok(band / (points.count - catalog.length) > 0.35);
    stars.geometry.dispose();
    stars.material.dispose();
  }
});
