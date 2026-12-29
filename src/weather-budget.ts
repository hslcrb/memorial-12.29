import {
  PerspectiveCamera,
  Uint16BufferAttribute,
  type BufferAttribute,
  type BufferGeometry,
  type Mesh,
} from "three";

// Keep a complete index for replacement cameras and distant coordinates.
// A tier change only swaps the index. No reallocation or clipping per frame.
const exposed = new WeakMap<BufferAttribute, number>();
function partition(front: number[], covered: number[]) {
  const index = new Uint16BufferAttribute(front.concat(covered), 1);
  exposed.set(index, front.length);
  return index;
}

export function compactBackdrop(sky: Mesh, ocean: Mesh) {
  const { position: p } = ocean.geometry.attributes;
  const last = p.count - 1;
  const coast =
    p.count === 181 * 113 &&
    p.getX(0) === -492 &&
    p.getX(last) === 492 &&
    p.getZ(0) === 6 &&
    p.getZ(last) === -521 &&
    p.getX(181) === p.getX(0) &&
    p.getZ(181) < p.getZ(0);
  sky.geometry.setIndex(domeIndices(sky.geometry, coast));
  if (!coast) return;
  sky.onBeforeRender = ocean.onBeforeRender = (_, __, camera, geometry) => {
    const { x, y, z } = camera.position;
    // Includes bobbing, the replay and the sign. At the remotest spans the
    // wave shader's world-space float subtraction can lose centimetres.
    const onPath =
      camera instanceof PerspectiveCamera &&
      camera.near <= 0.1 &&
      camera.far >= 200 &&
      camera.fov <= 90 &&
      camera.aspect <= 10 &&
      Math.abs(x) <= 32768 &&
      y >= 1.5 &&
      y <= 1.75 &&
      z >= 0.5 &&
      z <= 4;
    const count =
      onPath && geometry.index ? exposed.get(geometry.index) : undefined;
    geometry.setDrawRange(0, count ?? Infinity);
  };
}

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
    if (x < (level === 1 ? 32 : 18)) return level === 1 ? 2 : 3;
    return level === 1 ? 6 : 10;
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
    if (z > 0) return 8; // submerged under the path, except where the cliff breaks
    if (z > (level === 1 ? -18 : -8)) return 1;
    if (z > (level === 1 ? -43 : -22)) return level === 1 ? 2 : 3;
    return level === 1 ? 6 : 9;
  });
  const indices: number[] = [],
    covered: number[] = [];
  for (let j = 1; j < zs.length; j++) {
    const top = zs[j - 1] * stride,
      bottom = zs[j] * stride;
    for (let i = 1; i < xs.length; i++) {
      const l = xs[i - 1],
        r = xs[i];
      // The five swell amplitudes sum to .410. Including the second
      // harmonic and maximum swell, height <= -2.7 + .410*1.16*1.6.
      // A ray to this rectangle hits the sand box (shore.ts, y=-.22)
      // before 55% of its length, within |x|<180 and z>-1.2. Leave the
      // outer columns untouched for grazing views along the entire fence.
      const buried =
        p.getZ(bottom + l) >= -2.5 &&
        p.getX(top + l) >= -320 &&
        p.getX(top + r) <= 320;
      (buried ? covered : indices).push(
        top + l,
        bottom + l,
        bottom + r,
        top + l,
        bottom + r,
        top + r,
      );
    }
  }
  return partition(indices, covered);
}

// The sky shader normalises a perspective-correct direction, not a baked
// UV. Any closed surface enclosing the camera gives the same ray per pixel.
// Subsample the exported Blender dome, welding the poles and azimuth seam.
export function domeIndices(geometry: BufferGeometry, coast = false) {
  const { position: p } = geometry.attributes;
  const row = 65,
    north = 32 * row;
  if (
    p.count !== row * 33 ||
    p.getY(0) !== -200 ||
    p.getY(north) !== 200 ||
    p.getZ(16 * row) !== -200 ||
    p.getX(16 * row + 16) !== 200
  )
    return geometry.index;
  // Row 15 is 5.625 degrees below the horizon. Every steeper downward
  // ray crosses the sand box within 22 m or leaves it on the seaward side
  // and meets even the lowest ocean trough within 60 m. Retain the cap
  // for the fallback. The upper hemisphere and panorama seam are unchanged.
  const south = coast ? 15 : 8;
  const ids: number[] = [],
    cap: number[] = [];
  for (let x = 0; x < 64; x += 8) {
    const next = (x + 8) % 64;
    cap.push(0, south * row + x, south * row + next);
    for (const [y, high] of [
      [south, 16],
      [16, 24],
    ]) {
      const a = row * y + x,
        b = row * y + next;
      ids.push(a, high * row + x, high * row + next, a, high * row + next, b);
    }
    ids.push(24 * row + x, north, 24 * row + next);
  }
  return partition(ids, cap);
}

export function shadowCadence(budget: number, rain = 0) {
  // For a low-angle sun prefer a slightly stale map to losing the moving
  // outline of the reeds. A new inscription or jump forces a fresh map.
  // When rain blocks almost all the direct sunlight, the very faint
  // shadows on wet soil do not need to track every drop or cloth ripple.
  if (budget && rain > 0.9) return budget === 1 ? 1 / 8 : 1 / 5;
  return [0, 1 / 22, 1 / 12][budget];
}

export function shadowSize(budget: number) {
  return [2048, 1024, 512][budget];
}
