import { Vector3 } from "three";

export type Facet = { from: Vector3[]; to: Vector3[] };
export type Verdict = number | "unresolved" | null;
const points = () => Array.from({ length: 6 }, () => new Vector3());
const p = points(),
  velocity = points(),
  edge = points(),
  axis = new Vector3();
const normals = [new Vector3(), new Vector3()];
const gap = 1e-11;
const depthLimit = 21;
let budget = 0;

// Project both endpoint triangles onto ONE axis (chosen at the midpoint).
// A consistent strict order of all nine vertex pairs proves separation for
// the whole interval since each individual projected difference is affine.
let separatedAtMid = false;
function separates(n: Vector3, h: number) {
  const eps = gap * n.length();
  const a = p[0].dot(n),
    b = p[1].dot(n),
    c = p[2].dot(n);
  const x = p[3].dot(n),
    y = p[4].dot(n),
    z = p[5].dot(n);
  const left = Math.max(a, b, c) + eps < Math.min(x, y, z);
  if (!left && Math.max(x, y, z) + eps >= Math.min(a, b, c)) return false;
  separatedAtMid = true;
  if (h === 0) return true;
  const da = velocity[0].dot(n) * h,
    db = velocity[1].dot(n) * h,
    dc = velocity[2].dot(n) * h;
  const dx = velocity[3].dot(n) * h,
    dy = velocity[4].dot(n) * h,
    dz = velocity[5].dot(n) * h;
  return left
    ? Math.max(a - da, b - db, c - dc) + eps <
        Math.min(x - dx, y - dy, z - dz) &&
        Math.max(a + da, b + db, c + dc) + eps <
          Math.min(x + dx, y + dy, z + dz)
    : Math.max(x - dx, y - dy, z - dz) + eps <
        Math.min(a - da, b - db, c - dc) &&
        Math.max(x + dx, y + dy, z + dz) + eps <
          Math.min(a + da, b + db, c + dc);
}

// A strict straddle of both planes avoids counting a mere coplanar touch
// as a transverse crossing. Proximity alone never produces a passing result.
function straddles(n: Vector3, a: number, b: number) {
  const d = p[a].dot(n);
  const x = p[b].dot(n) - d,
    y = p[b + 1].dot(n) - d,
    z = p[b + 2].dot(n) - d;
  const eps = gap * n.length();
  return Math.min(x, y, z) < -eps && Math.max(x, y, z) > eps;
}
function interval(
  a: Facet,
  b: Facet,
  lo: number,
  hi: number,
  depth: number,
): Verdict {
  if (--budget < 0) return "unresolved";
  const mid = (lo + hi) * 0.5,
    h = (hi - lo) * 0.5;
  separatedAtMid = false;
  for (let k = 0; k < 3; k++) {
    p[k].copy(a.from[k]).addScaledVector(velocity[k], mid);
    p[k + 3].copy(b.from[k]).addScaledVector(velocity[k + 3], mid);
  }
  for (let k = 0; k < 6; k += 3) {
    edge[k].subVectors(p[k + 1], p[k]);
    edge[k + 1].subVectors(p[k + 2], p[k + 1]);
    edge[k + 2].subVectors(p[k], p[k + 2]);
    const n = normals[k / 3].crossVectors(edge[k], edge[k + 1]);
    if (separates(n, h)) return null;
  }
  for (let m = 0; m < 3; m++)
    for (let n = 3; n < 6; n++)
      if (separates(axis.crossVectors(edge[m], edge[n]), h)) return null;
  // In-plane axes also handle disjoint coplanar triangles.
  for (let k = 0; k < 6; k++)
    if (separates(axis.crossVectors(normals[k < 3 ? 0 : 1], edge[k]), h))
      return null;
  if (
    !separatedAtMid &&
    straddles(normals[0], 0, 3) &&
    straddles(normals[1], 3, 0)
  )
    return mid;
  if (depth === depthLimit || h === 0) return "unresolved";
  const first = interval(a, b, lo, mid, depth + 1);
  if (typeof first === "number") return first;
  const second = interval(a, b, mid, hi, depth + 1);
  return second ?? first;
}

// Returns a witness time in [0,1], null for proven separation, or an
// explicit failure if an interval could not be certified. Non-reentrant.
export function sweptPair(a: Facet, b: Facet, start = 0, end = 1): Verdict {
  budget = 4096;
  for (let k = 0; k < 3; k++) {
    velocity[k].subVectors(a.to[k], a.from[k]);
    velocity[k + 3].subVectors(b.to[k], b.from[k]);
  }
  return interval(a, b, start, end, 0);
}
