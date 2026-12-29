import { BufferGeometry } from "three";

// Keep one GPU copy of Blender's vertex attributes. Neighbouring tiles can
// select different sets of faces without changing each other's draw calls.
function subset(source: BufferGeometry, triangles: number[]) {
  const result = new BufferGeometry();
  for (const [name, attribute] of Object.entries(source.attributes))
    result.setAttribute(name, attribute);
  result.boundingSphere = source.boundingSphere;
  result.setIndex(triangles);
  return result;
}

export function markerClearing(source: BufferGeometry) {
  const { position: p, _shoot: shoot, _bend: bend } = source.attributes;
  const omit = new Set();
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i),
      z = p.getZ(i);
    if (Math.abs(x) > 2 || z < 2.7 || z > 5) continue;
    // The bank shader shifts the path under the vegetation. Test against
    // its final coordinates and allow room for the arcing tip in a gust.
    const drift = Math.sin(x * 0.73 + z * 0.18);
    const px = x + 0.16 * drift + 0.076 * Math.sin(x * 0.55 + z);
    const pz =
      z +
      0.24 * Math.sin(x * 0.39 + 1.8) +
      0.11 * drift +
      0.08 * Math.sin(x * 0.91);
    const h = bend.getX(i);
    if (
      Math.abs(px) < 0.85 + 0.15 * h &&
      pz > 3.22 - 0.11 * h &&
      pz < 4.36 + 0.11 * h
    )
      omit.add(shoot.getX(i));
  }
  // Each blade, stem and panicle of a plant carries one shared phase.
  // Zero belongs to loose straw spread across the entire path.
  omit.delete(0);
  if (!source.index) return source;
  const index = source.index.array;
  const keep = [];
  for (let i = 0; i < index.length; i += 3) {
    if (!omit.has(shoot.getX(index[i])))
      keep.push(index[i], index[i + 1], index[i + 2]);
  }
  return subset(source, keep);
}

// Blender's sheet() exports each blade or branch as one connected strip.
// Cull whole strips, keeping the two crossed stem faces and matching the
// retained branches across all budgets, including at the marker clearing.
function foliage(source: BufferGeometry, reeds: boolean, far: boolean) {
  const { _shoot: phase } = source.attributes;
  if (!source.index) return source;
  const index = source.index.array;
  const keep = [];
  const density = reeds ? (far ? 0.32 : 0.69) : far ? 0.24 : 0.56;
  for (let first = 0; first < index.length;) {
    let end = first + 3;
    while (
      end < index.length &&
      (index[end] === index[end - 1] || index[end] === index[end - 2])
    )
      end += 3;
    const faces = (end - first) / 3;
    const stem = reeds && (faces === 8 || faces === 4);
    const blade = index[first];
    // A golden-ratio step samples blades within each tuft. Litter (phase 0)
    // is smaller than a pixel by the time this mesh becomes visible.
    if (
      stem ||
      (phase.getX(blade) !== 0 && (blade * 0.61803398875) % 1 < density)
    )
      for (let i = first; i < end; i++) keep.push(index[i]);
    first = end;
  }
  return subset(source, keep);
}

// A distant wire needs the same diamonds but no longer resolves the four
// faces of its drawn zinc cross-section or the short knuckle between rings.
function weave(source: BufferGeometry) {
  const p = source.attributes.position;
  const strands = 92,
    rows = 17,
    ringPair = 8;
  if (p.count !== strands * rows * ringPair) return source;
  const keep = [];
  for (let start = 0; start < p.count; start += rows * ringPair) {
    let a = start,
      b = start;
    for (let row = 0; row < rows; row++) {
      const ring = start + row * ringPair;
      let left = ring,
        right = ring;
      for (let k = ring + 1; k < ring + 4; k++) {
        if (p.getX(k) < p.getX(left)) left = k;
        if (p.getX(k) > p.getX(right)) right = k;
      }
      if (row) keep.push(a, b, left, b, right, left);
      a = left;
      b = right;
    }
  }
  return subset(source, keep);
}

// Keep every row from the submerged cliff to the dune. Adjacent tiles at
// different resolutions still share every vertex on their common edge.
function ground(source: BufferGeometry, step: number) {
  const p = source.attributes.position,
    stride = 63;
  if (p.count !== stride * 49 || p.getX(0) !== -3 || p.getX(stride - 1) !== 3)
    return source;
  const keep = [];
  for (let row = stride; row < p.count; row += stride) {
    for (let x = 0; x < stride - 1; x += step) {
      const a = row + x,
        b = row + Math.min(stride - 1, x + step);
      keep.push(a - stride, a, b, a - stride, b, b - stride);
    }
  }
  return subset(source, keep);
}

export function coastLevels(
  name: string,
  source: BufferGeometry,
): BufferGeometry[] {
  if (name === "Grass" || name === "Reeds")
    return [
      source,
      foliage(source, name === "Reeds", false),
      foliage(source, name === "Reeds", true),
    ];
  if (name === "Wire") {
    const strip = weave(source);
    return [source, strip, strip];
  }
  if (name === "Ground") return [source, ground(source, 2), ground(source, 4)];
  return [source, source, source];
}
