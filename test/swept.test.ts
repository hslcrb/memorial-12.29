import test from "node:test";
import assert from "node:assert/strict";
import { Vector3 } from "three";
import { sweptPair } from "../scripts/swept-ccd.ts";

const plane = [new Vector3(), new Vector3(1, 0, 0), new Vector3(0, 1, 0)];
const small = (x: number) => [
  new Vector3(x, 0.49, -1),
  new Vector3(x, 0.51, -1),
  new Vector3(x, 0.5, 1),
];
const fixed = (triangle: Vector3[]) => ({ from: triangle, to: triangle });
const floor = fixed(plane);

test("both poses and the midpoint are clear but a fast pass crosses the sheet", () => {
  const moving = { from: small(-30), to: small(70) };
  for (const x of [-30, 20, 70])
    assert.equal(sweptPair(floor, fixed(small(x))), null);
  const witness = sweptPair(floor, moving);
  assert.ok(typeof witness === "number" && witness > 0.3 && witness < 0.306);
  assert.equal(sweptPair(moving, floor), witness);
});
test("disjoint trajectories despite overlapping swept spatial envelopes", () => {
  const moved = plane.map((v) => v.clone().add(new Vector3(10, 0, 0)));
  assert.equal(
    sweptPair(
      { from: plane, to: moved },
      { from: small(0.7), to: small(10.7) },
    ),
    null,
  );
});
test("an arrival is tested only at the specified instant", () => {
  const moving = { from: small(0.3), to: small(5) };
  assert.equal(sweptPair(floor, moving, 1, 1), null);
  assert.equal(sweptPair(floor, moving, 0, 0), 0);
});
test("coplanar separation passes, an ambiguous contact cannot pass", () => {
  const adjacent = plane.map((v) => v.clone().add(new Vector3(0.51, 0.51, 0)));
  assert.equal(sweptPair(floor, fixed(adjacent)), null);
  assert.equal(sweptPair(floor, floor, 1, 1), "unresolved");
});
