import assert from "node:assert/strict";
import test from "node:test";
import {
  encodeInk,
  decodeInk,
  drawInk,
  type InkContext,
  type Stroke,
} from "../src/hand.ts";

function recorder(points: number[][]): InkContext {
  const noop = () => {};
  return {
    save: noop,
    restore: noop,
    translate: noop,
    scale: noop,
    beginPath: noop,
    stroke: noop,
    fill: noop,
    lineJoin: "round",
    lineCap: "round",
    strokeStyle: "#222",
    fillStyle: "#222",
    lineWidth: 7,
    moveTo: (...p) => points.push(p),
    lineTo: (...p) => points.push(p),
    quadraticCurveTo: (...p) => points.push(p),
    arc: (x, y, r) => points.push([x, y, r]),
  };
}

test("18-bit coordinates, short taps and stroke boundaries round-trip", () => {
  const paths: Stroke[] = [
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
  const paths: Stroke[] = Array.from({ length: 128 }, (_, j) =>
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
    const points: number[][] = [];
    drawInk(recorder(points), invalid, 0, 0, 10, 10, "#000");
    assert.deepEqual(points, []);
  }
});

test("smoothing steadies a shaky line while preserving endpoints and distinct corners", () => {
  function trace(path: Stroke, neat: boolean) {
    const points: number[][] = [];
    const ctx = recorder(points);
    drawInk(ctx, encodeInk([path], neat), 0, 0, 1024, 256, "#222");
    return points;
  }
  const line: Stroke = [
    [50, 30],
    [54, 51],
    [49, 100],
    [53, 140],
    [52, 194],
  ];
  assert.deepEqual(trace(line, false), line);
  assert.deepEqual(trace(line, true), [line[0], line.at(-1)]);
  const corner: Stroke = [
    [50, 30],
    [200, 30],
    [201, 200],
  ];
  const result = trace(corner, true);
  assert.deepEqual(result[0], corner[0]);
  assert.deepEqual(result.at(-1), corner.at(-1));
  assert.ok(result.some((p) => p.length === 4 && p[0] > 190 && p[1] < 40));
});
