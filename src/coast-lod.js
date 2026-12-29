import { BufferGeometry } from "three";

// Keep one GPU copy of Blender's vertex attributes. Neighbouring tiles can
// select different sets of faces without changing each other's draw calls.
function subset(source, triangles) {
  const result = new BufferGeometry();
  for (const [name, attribute] of Object.entries(source.attributes))
    result.setAttribute(name, attribute);
  result.boundingSphere = source.boundingSphere;
  result.setIndex(triangles);
  return result;
}

export function markerClearing(source) {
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
  const index = source.index.array;
  const keep = [];
  for (let i = 0; i < index.length; i += 3) {
    if (!omit.has(shoot.getX(index[i])))
      keep.push(index[i], index[i + 1], index[i + 2]);
  }
  return subset(source, keep);
}
