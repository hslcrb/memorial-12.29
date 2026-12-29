import { test } from "node:test";
import assert from "node:assert/strict";
import { Box3, Vector3 } from "three";
import { poseBounds } from "../src/pose-bounds.ts";
import { ROWS } from "../src/cloth.ts";
import { CAPACITY } from "../src/slots.ts";
const size = CAPACITY * 3;
const step = ROWS * 8;
function reference(tile: number, a: Float32Array, b: Float32Array) {
  const box = new Box3(new Vector3(), new Vector3());
  for (let i = 8; i < step; i += 8) {
    box.expandByPoint(new Vector3().fromArray(a, tile * step + i));
    box.expandByPoint(new Vector3().fromArray(b, tile * step + i));
  }
  return box;
}
test("이전 자세와 현재 자세를 함께 감싼 범위는 매번 모든 단면을 읽는 결과와 일치한다", () => {
  const cache = poseBounds(),
    box = new Box3();
  const writes = Array.from({ length: 3 }, () => new Float32Array(size * step));
  let last = writes[2];
  for (let frame = 0; frame < 15; frame++) {
    const current = writes[frame % 3];
    for (let i = 0; i < current.length; i++)
      current[i] = Math.sin((i + 1) * (frame + 1) * 0.013) + frame * 0.04;
    cache.advance();
    for (let tile = 0; tile < size; tile++) {
      if ((tile + frame) % 5 === 1) continue;
      const prior = frame % 4 === 0 ? current : last;
      cache.measure(tile, current, prior, box);
      assert.deepEqual(box, reference(tile, current, prior));
      cache.measure(tile, current, current, box);
      assert.deepEqual(box, reference(tile, current, current));
    }
    last = current;
  }
});
test("엇갈려 들어온 이전 자세는 한 번만 읽고 재사용한 줄은 다시 계산한다", () => {
  const cache = poseBounds(),
    box = new Box3();
  const current = new Float32Array(step).fill(1),
    old = new Float32Array(step).fill(-2);
  function watched(raw: Float32Array) {
    let reads = 0;
    const view = new Proxy(raw, {
      get(target, k) {
        reads++;
        return Reflect.get(target, k);
      },
    });
    return { view, count: () => reads };
  }
  const a = watched(current),
    b = watched(old);
  cache.advance();
  cache.measure(0, a.view, a.view, box);
  assert.equal(a.count(), 3 * (ROWS - 1));
  cache.advance();
  cache.measure(0, b.view, a.view, box);
  cache.measure(0, b.view, a.view, box);
  assert.equal(a.count(), 3 * (ROWS - 1));
  assert.equal(b.count(), 3 * (ROWS - 1));
  assert.deepEqual(box, reference(0, current, old));
  current.fill(4);
  cache.advance();
  cache.measure(0, a.view, b.view, box);
  assert.equal(a.count(), 6 * (ROWS - 1));
  assert.equal(b.count(), 3 * (ROWS - 1));
  assert.deepEqual(box, reference(0, current, old));
});
