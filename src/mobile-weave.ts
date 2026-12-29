import type { Pattern } from "./cloth.ts";
// art/air.py emits row-major grids. Keep the original vertices, UVs, normals
// and cloth solver stations for rendering, shadow casting and picking alike.
export function simplifyPattern(pattern: Pattern) {
  const { geometry } = pattern;
  const { position: p, seam, uv } = geometry.attributes;
  const longStart = seam.array.indexOf(1);
  const shortStart = seam.array.indexOf(26);
  if (
    (longStart !== 210 && longStart !== 275) ||
    shortStart !== longStart + 7 * 25 ||
    p.count !== shortStart + 5 * 19
  )
    return pattern;
  const indices: number[] = [];
  const sq = (x: number) => x * x;
  function error(i: number, a: number, b: number, t: number) {
    return (
      sq(p.getX(i) - ((1 - t) * p.getX(a) + t * p.getX(b))) +
      sq(p.getY(i) - ((1 - t) * p.getY(a) + t * p.getY(b))) +
      sq(p.getZ(i) - ((1 - t) * p.getZ(a) + t * p.getZ(b)))
    );
  }

  // Keep both selvages and the spine. Where the crown departs from the
  // chord by more than 1.5 mm, spend a fourth sample on the strongest fold.
  function crossSection(base: number, width: number) {
    const mid = (width - 1) / 2;
    let peak = sq(0.0015),
      extra = -1;
    for (let i = 1; i < width - 1; i++) {
      if (i === mid) continue;
      const a = i < mid ? base : base + mid;
      const e = error(base + i, a, a + mid, (base + i - a) / mid);
      if (e > peak) {
        peak = e;
        extra = base + i;
      }
    }
    const row = [base, base + mid, base + width - 1];
    if (extra !== -1) row.splice(extra < base + mid ? 1 : 2, 0, extra);
    return row;
  }

  function grid(start: number, width: number, rows: number, knot = false) {
    let prev: number[] | undefined;
    for (let j = 0; j < rows; j++) {
      const base = start + j * width;
      if (knot && prev && base - prev[0] === width && j < rows - 1) {
        // Only remove a knot station when both outer silhouettes stay
        // within 1.8 mm. The hanging ends always retain all 25 + 19 rows.
        const end = base + width - 1;
        if (
          error(base, base - width, base + width, 0.5) < sq(0.0018) &&
          error(end, end - width, end + width, 0.5) < sq(0.0018)
        )
          continue;
      }
      const next = crossSection(base, width);
      if (prev) {
        // Stitch unequal rows in UV order. At equal U take the lower row
        // first, matching Blender's diagonal and winding in art/air.py.
        let i = 0,
          k = 0;
        while (i + 1 < prev.length || k + 1 < next.length) {
          const lower =
            k + 1 < next.length &&
            (i + 1 === prev.length ||
              uv.getX(next[k + 1]) <= uv.getX(prev[i + 1]));
          indices.push(prev[i], next[k], lower ? next[++k] : prev[++i]);
        }
      }
      prev = next;
    }
  }
  grid(0, 7, 15, true);
  grid(105, 7, 15, true);
  if (longStart === 275) grid(210, 5, 13, true);
  grid(longStart, 7, 25);
  grid(shortStart, 5, 19);
  geometry.setIndex(indices);
  return pattern;
}
