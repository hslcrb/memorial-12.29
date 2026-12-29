import type { Box3 } from "three";
import { ROWS } from "./cloth.ts";
import { CAPACITY } from "./slots.ts";

// Only positions enter these bounds. Keep the two most recent solver
// samples in the same order as the two textures. Do not keep a reference
// to the worker buffers, which rotate and can be detached and reused.
export function poseBounds() {
  const size = 3 * CAPACITY;
  function table() {
    return { values: new Float32Array(6 * size), valid: new Uint8Array(size) };
  }
  let current = table(),
    previous = table();
  function scan(
    cache: ReturnType<typeof table>,
    tile: number,
    data: Float32Array,
  ) {
    if (cache.valid[tile]) return;
    const start = tile * ROWS * 8;
    // Include the fixed knot at the local origin and both moving tails.
    let xl = 0,
      yl = 0,
      zl = 0,
      xh = 0,
      yh = 0,
      zh = 0;
    for (let k = start + 8; k < start + ROWS * 8; k += 8) {
      const x = data[k],
        y = data[k + 1],
        z = data[k + 2];
      xl = Math.min(xl, x);
      xh = Math.max(xh, x);
      yl = Math.min(yl, y);
      yh = Math.max(yh, y);
      zl = Math.min(zl, z);
      zh = Math.max(zh, z);
    }
    const out = cache.values,
      i = tile * 6;
    out[i] = xl;
    out[i + 1] = yl;
    out[i + 2] = zl;
    out[i + 3] = xh;
    out[i + 4] = yh;
    out[i + 5] = zh;
    cache.valid[tile] = 1;
  }
  return {
    advance() {
      const swap = previous;
      previous = current;
      current = swap;
      current.valid.fill(0);
    },
    measure(tile: number, data: Float32Array, prior: Float32Array, box: Box3) {
      scan(current, tile, data);
      const i = tile * 6,
        v = current.values;
      if (data === prior) {
        box.min.fromArray(v, i);
        box.max.fromArray(v, i + 3);
        return;
      }
      // A previously off-camera span may not have been measured yet.
      scan(previous, tile, prior);
      const p = previous.values;
      box.min.set(
        Math.min(v[i], p[i]),
        Math.min(v[i + 1], p[i + 1]),
        Math.min(v[i + 2], p[i + 2]),
      );
      box.max.set(
        Math.max(v[i + 3], p[i + 3]),
        Math.max(v[i + 4], p[i + 4]),
        Math.max(v[i + 5], p[i + 5]),
      );
    },
  };
}
