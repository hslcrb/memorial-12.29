import { Uint16BufferAttribute, type BufferGeometry } from "three";

// Blender exports a rectangular mesh whose coordinates already spread out
// away from the beach. Decimate along those rows rather than a second ocean.
// Both versions keep the first and last row and the same world-space horizon.
export function tideIndices(geometry: BufferGeometry, level: number) {
  const { position: p } = geometry.attributes;
  const stride = 181;
  if (
    p.count !== stride * 113 ||
    p.getX(stride) !== p.getX(0) ||
    p.getZ(stride) === p.getZ(0)
  ) {
    // Leave an edited, unstructured replacement mesh alone.
    return geometry.index;
  }
  function line(last: number, getStep: (value: number) => number) {
    const keep = [];
    for (let i = 0; i < last; i += getStep(i)) keep.push(i);
    keep.push(last);
    return keep;
  }
  const middle = (stride - 1) / 2;
  const right = line(middle, (i) => {
    const x = p.getX(middle + i);
    if (x < (level === 1 ? 13 : 6)) return 1;
    if (x < (level === 1 ? 42 : 25)) return 2;
    return level === 1 ? 5 : 8;
  });
  const xs = [
    ...right
      .slice(1)
      .reverse()
      .map((i) => middle - i),
    ...right.map((i) => middle + i),
  ];
  const zs = line(112, (j) => {
    const z = p.getZ(j * stride);
    if (z > 0) return 4; // submerged under the path, except where the cliff breaks
    if (z > (level === 1 ? -18 : -8)) return 1;
    if (z > (level === 1 ? -55 : -24)) return 2;
    return level === 1 ? 4 : 6;
  });
  const indices = [];
  for (let j = 1; j < zs.length; j++) {
    const top = zs[j - 1] * stride,
      bottom = zs[j] * stride;
    for (let i = 1; i < xs.length; i++) {
      const l = xs[i - 1],
        r = xs[i];
      indices.push(
        top + l,
        bottom + l,
        bottom + r,
        top + l,
        bottom + r,
        top + r,
      );
    }
  }
  return new Uint16BufferAttribute(indices, 1);
}

export function shadowCadence(budget: number, rain = 0) {
  // For a low-angle sun prefer a slightly stale map to losing the moving
  // outline of the reeds. A new inscription or jump forces a fresh map.
  // When rain blocks almost all the direct sunlight, the very faint
  // shadows on wet soil do not need to track every drop or cloth ripple.
  if (budget && rain > 0.9) return budget === 1 ? 1 / 9 : 1 / 6;
  return [0, 1 / 24, 1 / 14][budget];
}

export function shadowSize(budget: number) {
  return [2048, 1024, 768][budget];
}
