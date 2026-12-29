import { test } from "node:test";
import assert from "node:assert/strict";
import { Matrix3, Vector3 } from "three";
import { orientNight } from "../src/night.ts";
import {
  equatorial,
  galacticCenter,
  galacticNorth,
} from "../src/constellations.ts";

test("the winter galaxy and the star catalogue stay registered across the clock wrap", () => {
  const local = new Matrix3(),
    galaxy = new Matrix3();
  for (const t of [
    0,
    112,
    439.5,
    14400 - 2910 - 0.01,
    14400 - 2910,
    580 * 71,
  ]) {
    orientNight(t, local, galaxy);
    for (const [ray, aim] of [
      [galacticCenter, new Vector3(1, 0, 0)],
      [galacticNorth, new Vector3(0, 0, 1)],
      [
        new Vector3().crossVectors(galacticNorth, galacticCenter),
        new Vector3(0, 1, 0),
      ],
    ]) {
      assert.ok(
        ray.clone().applyMatrix3(local).applyMatrix3(galaxy).distanceTo(aim) <
          1e-10,
      );
    }
  }
});

test("Orion and Sirius are above the sea when looking up from the gate", () => {
  const local = new Matrix3(),
    galaxy = new Matrix3();
  for (const t of [0, 112, 275]) {
    orientNight(t, local, galaxy);
    for (const dir of [
      equatorial(5.6035, -1.202),
      equatorial(6.7525, -16.716),
    ]) {
      dir.applyMatrix3(local);
      assert.ok(dir.y > 0.24 && dir.z < 0);
      assert.ok(Math.abs(Math.atan2(dir.x, -dir.z) - 0.915) < 0.53);
    }
  }
});
