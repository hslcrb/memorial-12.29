import assert from "node:assert/strict";
import test from "node:test";
import { encodeInk, decodeInk, drawInk } from "../src/hand.js";

test("18-bit coordinates, short taps and stroke boundaries round-trip", () => {
  const paths = [
    [
      [0, 0],
      [1023, 255],
    ],
    [[514, 133]],
  ];
  const code = encodeInk(paths, true);
  assert.match(code, /^1AAA___\.[a-zA-Z0-9_-]{3}$/);
  assert.deepEqual(decodeInk(code), paths);
  assert.equal(encodeInk(paths, false), "0" + code.slice(1));
  assert.equal(encodeInk([], true), "");
});

test("a long pen trace retains each stroke and its endpoints under the shared budget", () => {
  const paths = Array.from({ length: 128 }, (_, j) =>
    Array.from({ length: 106 }, (_, i) => [
      i * 9,
      Math.round(125 + 120 * Math.cos(i * 0.2 + j)),
    ]),
  );
  const code = encodeInk(paths, true);
  assert.ok(code.length <= 4628);
  const result = decodeInk(code);
  assert.equal(result.length, 128);
  for (let i = 0; i < paths.length; i++) {
    assert.deepEqual(result[i][0], paths[i][0]);
    assert.deepEqual(result[i].at(-1), paths[i].at(-1));
  }
});

test("damaged or oversized data is not rendered", () => {
  for (const invalid of [
    null,
    "",
    "23",
    "0AAA.",
    "0!\n!",
    "1AAA..BBB",
    "1" + "A".repeat(4503),
    "0" + Array(129).fill("AAA").join("."),
  ]) {
    assert.deepEqual(decodeInk(invalid), []);
    assert.doesNotThrow(() => drawInk({}, invalid, 0, 0, 10, 10, "#000"));
  }
});
