import type { Anchor } from "./slots.ts";
import type { Pattern, Tie } from "./cloth.ts";
import { CAPACITY } from "./slots.ts";
import { ROWS, makeTie, bend } from "./cloth.ts";

// The cloth hangs on one side of a fence. Resolve in fence coordinates,
// from the low/back layers to the high/front ones. This fixes the contact
// normal, so even a skipped frame cannot reverse the order of two tails.
const density = 80,
  stride = 20 * density,
  height = 2 * density,
  slope = 0.27;
const step = ROWS * 8,
  cells = stride * height;
const min = Math.min,
  max = Math.max,
  abs = Math.abs,
  sqrt = Math.sqrt;
const gap = 0.0014;
const limit = (x: number, a: number, b: number) => min(b, max(a, x));
const first = [1, 26],
  last = [25, 44];

// Rasterise the actual diamond wire profile once. Each 6m span restarts at
// the same phase. Cells inside the opening are recessed behind the strand.
function meshDepth() {
  const depth = new Float32Array(cells);
  for (let j = 0; j < height; j++)
    for (let i = 0; i < stride; i++) {
      const x = (i + 0.5) / density - 10,
        y = (j + 0.5) / density - 0.25;
      const u = (x * Math.PI) / 3;
      const w = Math.sin(u * 2) ** 2;
      const ax = (x * 46) / 3,
        ay = (y - 0.09 + 0.007 * w) / 0.08;
      const line = min(
        abs(ax + ay - 2 * Math.round((ax + ay) / 2)),
        abs(ax - ay - 2 * Math.round((ax - ay) / 2)),
      );
      const z =
        0.002 * Math.sin(11 * u + y * 14) + 0.012 * Math.sin(3 * u + 2 * y) * w;
      depth[j * stride + i] = line < 0.36 ? z + 0.013 : -0.012;
      if (
        abs(y - 1.42) < 0.034 ||
        abs(y - 0.089) < 0.012 ||
        abs(x - 3 * Math.round(x / 3)) < 0.052
      )
        depth[j * stride + i] = max(0.007, depth[j * stride + i]);
      depth[j * stride + i] += slope * y;
    }
  return depth;
}

// Build exact row support from the Blender cross sections once. Rendering
// and picking use the same row indices. Don't transfer any materials or text.
export function profiles(patterns: Pattern[]) {
  return patterns.map(({ geometry, steps }) => {
    const { position, seam } = geometry.attributes;
    const sections: number[][] = Array.from({ length: ROWS }, () => []);
    // UV vertices omitted from the mobile index cannot pierce any face.
    // Preserve every rendered vertex, including both edges of every row.
    const ids = geometry.index.array;
    const used = new Set(ids);
    // Only the knot is rigid. Give its live vertices consecutive addresses
    // so a handoff never rotates or projects the tails' unused slots.
    const remap = new Uint16Array(position.count);
    const fixed: number[] = [];
    for (let i = 0; i < seam.count; i++) {
      if (!used.has(i)) continue;
      const row = seam.getX(i);
      if (!row) remap[i] = fixed.length / 3;
      const target = row ? sections[row] : fixed;
      target.push(position.getX(i), position.getY(i), position.getZ(i));
    }
    const knot: number[] = [];
    for (let j = 0; j < ids.length; j += 3)
      if (!seam.getX(ids[j]))
        knot.push(remap[ids[j]], remap[ids[j + 1]], remap[ids[j + 2]]);
    return {
      steps,
      knot: new Uint16Array(knot),
      fixed: new Float32Array(fixed),
      sections: sections.map((xs) => new Float32Array(xs)),
    };
  });
}

type Profile = ReturnType<typeof profiles>[number];
function latch() {
  return { k: 0, age: 0, x: 0, y: 0, z: 0, lost: 0, grip: 0, who: -1, cool: 0 };
}
type HeldTie = Tie<Profile> & {
  latches: ReturnType<typeof latch>[];
  fresh: boolean;
  spans: Float32Array;
};

export function createContacts(patterns: Profile[]) {
  const wire = meshDepth(),
    surface = new Float32Array(cells);
  // -1 = wire, 0..575 = one of the three near spans.
  const owner = new Int16Array(cells);
  // For each cross section retain A, B in segment-local grid coordinates,
  // and B's depth interval. They survive a handoff to the adjacent span.
  const footprint = new Int16Array(ROWS * CAPACITY * 3 * 8);
  const elevation = new Float32Array(ROWS * CAPACITY * 3 * 2);
  const knotFloor = new Float32Array(cells),
    knotId = new Int16Array(cells);
  // Rasterise the fixed folds once per change of visible anchors. A higher
  // anchor's loop can hang into the free ends underneath it.
  function knots() {
    knotFloor.fill(-1);
    const vertices = new Float32Array(
      Math.max(...patterns.map((p) => p.fixed.length)),
    );
    for (const tie of ties) {
      const { fixed, knot } = tie.pattern,
        { root, width } = tie;
      const x = root.x + 6 * tie.a.segment - origin + 10,
        y = root.y + 0.25;
      const c = Math.cos(tie.tilt),
        s = Math.sin(tie.tilt);
      const u = Math.cos(tie.yaw),
        v = Math.sin(tie.yaw);
      for (let j = 0; j < fixed.length; j += 3) {
        const l = (fixed[j] * u + fixed[j + 2] * v) * width,
          m = fixed[j + 1] * width;
        const dx = l * c - m * s,
          dy = l * s + m * c,
          dz = (fixed[j + 2] * u - fixed[j] * v) * width;
        vertices[j] = Math.floor((x + dx) * density);
        vertices[j + 1] = Math.floor((y + dy) * density);
        vertices[j + 2] = root.z + dz + slope * (root.y + dy);
      }
      for (let j = 0; j < knot.length; j += 3) {
        const a = knot[j] * 3,
          b = knot[j + 1] * 3,
          c = knot[j + 2] * 3;
        const top = max(vertices[a + 2], vertices[b + 2], vertices[c + 2]);
        const l = min(vertices[a], vertices[b], vertices[c]),
          r = max(vertices[a], vertices[b], vertices[c]);
        for (
          let k = min(vertices[a + 1], vertices[b + 1], vertices[c + 1]);
          k <= max(vertices[a + 1], vertices[b + 1], vertices[c + 1]);
          k++
        ) {
          for (let p = k * stride + l; p <= k * stride + r; p++)
            if (knotFloor[p] < top) {
              knotFloor[p] = top;
              knotId[p] = tie.row;
            }
        }
      }
    }
  }
  const state = new Float32Array(step * CAPACITY * 3);
  const previous = new Float32Array(step * CAPACITY * 3);
  const owners = new Array<HeldTie | undefined>(CAPACITY * 3);
  const boxes = new Int32Array(ROWS * 4),
    required = new Float32Array(ROWS);
  const minZ = new Float32Array(ROWS),
    maxZ = new Float32Array(ROWS);

  let ties: HeldTie[] = [],
    origin = 0,
    then = -1,
    lastWind = -1;
  const stats = {
    cloth: 0,
    mesh: 0,
    held: 0,
    catches: 0,
    releases: 0,
    onWire: 0,
    onCloth: 0,
    ownTail: 0,
  };
  function arrange(spots: Anchor[], center: number) {
    origin = center * 6;
    ties = spots.map((a) => {
      const tie = makeTie(a, patterns),
        old = owners[tie.row];
      if (old?.a.segment === a.segment) return old;
      // Link lengths and cut factors stay fixed until the tie leaves the
      // active window. Avoid taking 25,344 square roots every full step.
      const spans = Float32Array.from(
        tie.pattern.steps,
        (v, row) =>
          sqrt(v.x * v.x + v.y * v.y + v.z * v.z) *
          (row < 26 ? tie.long : tie.short),
      );
      return { ...tie, latches: [latch(), latch()], fresh: true, spans };
    });
    // If an incoming span leaves a row empty, the old knot must not
    // inherit its pre-departure velocity after a later turn back.
    owners.fill(undefined);
    for (const tie of ties) owners[tie.row] = tie;
    ties.sort(
      (a, b) =>
        a.a.y - b.a.y ||
        (Math.round((a.a.x * 46) / 3) & 2) -
          (Math.round((b.a.x * 46) / 3) & 2) ||
        a.a.x - b.a.x,
    );
    knots();
  }
  function advance(time: number, wind: number, out: Float32Array) {
    const dt = limit(time - then, 1 / 90, 1 / 30);
    if (time === then && !ties.some((t) => t.fresh) && wind === lastWind) {
      out.set(previous);
      return stats;
    }
    surface.set(wire);
    owner.fill(-1);
    stats.cloth =
      stats.mesh =
      stats.held =
      stats.catches =
      stats.releases =
      stats.onWire =
      stats.ownTail =
      stats.onCloth =
        0;
    const drag = Math.exp(-dt * 14);
    for (const tie of ties) {
      const ix = tie.row * step;
      bend(tie, time, wind, out);
      const x = tie.root.x + (6 * tie.a.segment - origin),
        y = tie.root.y;
      const z = tie.root.z;
      const shift = (6 * tie.a.segment - origin) * density;
      const radius = tie.spans;
      const mass = wind * wind * tie.exposure;
      const windward =
        (1.1 - 0.83 * Math.sin(time * 2.3 - (x + origin) * 0.53 + tie.phase)) /
        30;
      // Solve the tucked end first and drape the long end over it.
      for (let side = 1; side >= 0; side--) {
        const start = first[side],
          end = last[side],
          hold = tie.latches[side];
        const lengthFactor = side ? tie.short : tie.long;
        const response =
          1 - Math.exp((-dt * (12 + 4 * tie.exposure)) / lengthFactor);
        // Damped Verlet prediction. Intrinsic folds are the rest shape.
        for (let k = start; k <= end; k++) {
          const i = ix + k * 8;
          const freedom = (k - start) / (end - start);
          if (!tie.fresh && k > start) {
            const follow = min(1, response + 0.23 * (1 - freedom));
            for (let d = i; d < i + 2; d++) {
              const speed = limit(state[d] - previous[d], -0.016, 0.016);
              out[d] =
                state[d] +
                (out[d] - state[d]) * follow +
                speed * drag * (1 - follow);
            }
            out[i + 1] -= 0.5 * 9.81 * dt * dt * freedom;
          }
          // Windward and sheltered phases alternately press the cloth
          // against the wire or peel it away. No motion at the knot.
          // This is a rest displacement, not a velocity. Pin the wind
          // phase to world space even when the camera changes spans.
          out[i + 2] -= freedom * windward;
          if (k === start) out[i + 2] = max(0.013, out[i + 2]);
        }
        // A contact may stick tangentially until tension or lift exceeds
        // static friction. Store the constraint on the actual material row.
        if (hold.k) {
          const k = hold.k,
            i = ix + k * 8;
          const tension = Math.hypot(out[i] - hold.x, out[i + 1] - hold.y);
          const peel = out[i + 2] - hold.z;
          hold.age += dt;
          if (
            peel > 0.013 ||
            tension + dt * mass * 0.18 > 0.016 + hold.grip ||
            hold.lost >= 2 ||
            hold.age > 0.25 + hold.grip * 35
          ) {
            hold.k = 0;
            hold.cool = time + 0.24;
            stats.releases++;
          } else {
            stats.held++;
            // Fold over the fixed point instead of freezing the whole tail.
            const du = hold.x - out[i],
              dv = hold.y - out[i + 1];
            for (let r = max(k - 3, start + 1); r <= min(k + 3, end); r++) {
              const p = ix + r * 8,
                w = 1 - abs(k - r) / 4;
              out[p] += du * w;
              out[p + 1] += dv * w;
              out[p + 2] += 0.011 * Math.sin((r - k) * 1.14) * w;
            }
          }
        }
        // Symmetric stretch projection followed by a forward pass from the pin.
        for (let pass = 0; pass < 2; pass++) {
          for (
            let k = pass ? start + 1 : end;
            pass ? k <= end : k > start;
            k += pass ? 1 : -1
          ) {
            const i = ix + k * 8,
              j = i - 8;
            const dx = out[i] - out[j],
              dy = out[i + 1] - out[j + 1],
              dz = out[i + 2] - out[j + 2];
            const e = 1 - radius[k] / sqrt(dx * dx + dy * dy + dz * dz + 1e-12);
            const w =
              k === start + 1 || k === hold.k + 1
                ? 0
                : k === hold.k
                  ? 1
                  : pass
                    ? 0.15
                    : 0.5;
            out[j] += dx * e * w;
            out[j + 1] += dy * e * w;
            out[j + 2] += dz * e * w;
            out[i] -= dx * e * (1 - w);
            out[i + 1] -= dy * e * (1 - w);
            out[i + 2] -= dz * e * (1 - w);
          }
        }

        let left = 0,
          right = 0,
          low = 0,
          high = 0;
        let pressure = 0.0005,
          barrier = -1,
          slot = 0;
        if (hold.k) hold.lost++;
        for (let k = start; k <= end; k++) {
          const i = ix + 8 * k;
          const fall = (k - start) * 0.01;
          // A lifted end is still below the fixed joint in the projected
          // contact solve, keeping a free tip out of the next knot above it.
          const reach = 0.012 + fall * (0.76 + fall * 10);
          out[i] = limit(out[i], -reach, reach);
          out[i + 1] = min(
            out[i + 1],
            -0.014 - min(0.14, fall) - 0.6 * min(0.35, abs(out[i])),
          );
          if (k === start) {
            out[i] = side ? -0.0105 : 0.0105;
            out[i + 1] = -0.01;
          } else if (k === start + 1) {
            out[i] = side ? -0.014 : 0.014;
            out[i + 1] = -0.022;
          } else if (k === start + 2) {
            out[i] = side ? -0.018 : 0.018;
            out[i + 1] = -0.055;
          } else {
            out[i + 1] = min(out[i + 1], -0.045 - min(0.156, fall * 1.35));
          }
          if (!tie.fresh) {
            const pace = 0.004 + fall * 0.055;
            out[i] = limit(out[i], state[i] - pace, state[i] + pace);
            out[i + 1] = limit(
              out[i + 1],
              state[i + 1] - pace,
              state[i + 1] + pace,
            );
          }
          const depthScale = 0.1 + 0.14 * min(1, fall * 10);
          out[i + 3] = depthScale;
          const a = out[i + 4],
            b = out[i + 5],
            c = out[i + 6],
            d = out[i + 7];
          const xx = 1 - 2 * (b * b + c * c),
            xy = 2 * (a * b - c * d),
            xz = 2 * (a * c + b * d);
          const yx = 2 * (a * b + c * d),
            yy = 1 - 2 * (a * a + c * c),
            yz = 2 * (b * c - a * d);
          const zx = 2 * (a * c - b * d),
            zy = 2 * (b * c + a * d),
            zz = 1 - 2 * (a * a + b * b);
          const section = tie.pattern.sections[k];
          let x0 = 0,
            x1 = 0,
            y0 = 0,
            y1 = 0,
            z0 = 0,
            z1 = 0;
          for (let p = 0; p < section.length; p += 3) {
            const l = section[p],
              m = section[p + 1],
              n = section[p + 2];
            const dx = xx * l + xy * m + xz * n,
              dy = yx * l + yy * m + yz * n,
              dz = zx * l + zy * m + zz * n;
            x0 = min(x0, dx);
            x1 = max(x1, dx);
            y0 = min(y0, dy);
            y1 = max(y1, dy);
            const h = dz * depthScale + dy * slope;
            z0 = min(z0, h);
            z1 = max(z1, h);
          }
          const size = tie.width;
          const u = tie.root.x + 10 + out[i],
            v = y + 0.25 + out[i + 1];
          // At the current tick we predict C, publish B, and cover both A→B
          // and B→C in the fence plane. On the next tick C uses B,C,D.
          // Thus a pair whose linear sweeps overlap shares cells at BOTH
          // endpoints. Ordered depth bounds there separate it for all t.
          const a0 = ((u + x0 * size) * density) | 0,
            a1 = ((u + x1 * size) * density) | 0,
            b0 = ((v + y0 * size) * density) | 0,
            b1 = ((v + y1 * size) * density) | 0;
          const depth = z + slope * (y + out[i + 1]);
          const lo = z0 * size + depth,
            hi = z1 * size + depth;
          const h = i >> 2;
          out[i + 2] = min(out[i + 2], 0.024 - slope * out[i + 1]);
          if (tie.fresh) {
            footprint[i] = footprint[i + 4] = a0;
            footprint[i + 1] = footprint[i + 5] = a1;
            footprint[i + 2] = footprint[i + 6] = b0;
            footprint[i + 3] = footprint[i + 7] = b1;
            elevation[h] = lo;
            elevation[h + 1] = hi;
            for (let j = i; j < i + 8; j++) state[j] = out[j];
          }
          const xlo = max(0, shift + min(a0, footprint[i], footprint[i + 4])),
            xhi = min(
              stride - 1,
              shift + max(a1, footprint[i + 1], footprint[i + 5]),
            ),
            ylo = max(0, min(b0, footprint[i + 2], footprint[i + 6])),
            yhi = min(height - 1, max(b1, footprint[i + 3], footprint[i + 7]));
          minZ[k] = elevation[h];
          maxZ[k] = elevation[h + 1];
          elevation[h] = lo;
          elevation[h + 1] = hi;
          footprint[i] = footprint[i + 4];
          footprint[i + 1] = footprint[i + 5];
          footprint[i + 2] = footprint[i + 6];
          footprint[i + 3] = footprint[i + 7];
          footprint[i + 4] = a0;
          footprint[i + 5] = a1;
          footprint[i + 6] = b0;
          footprint[i + 7] = b1;
          for (let j = i; j < i + 8; j++) {
            const c = out[j];
            out[j] = state[j];
            state[j] = c;
          }
          required[k] = out[i + 2];
          if (k > start) {
            // Enclose *all* triangles between consecutive edges, including
            // their long diagonal. Both rows must clear the same backing.
            const p = k * 4;
            const xMin = (boxes[p] = min(left, xlo)),
              xMax = (boxes[p + 1] = max(right, xhi));
            const yMin = (boxes[p + 2] = min(low, ylo)),
              yMax = (boxes[p + 3] = max(high, yhi));
            let floor = -1,
              who = -1;
            for (let r = yMin; r <= yMax; r++) {
              for (
                let j = r * stride + xMin, stop = r * stride + xMax;
                j <= stop;
                j++
              ) {
                if (surface[j] > floor) {
                  // The tucked end is a real obstacle even at the joint.
                  // No own-knot exemption applies to the opposite tail.
                  floor = surface[j];
                  who = owner[j];
                }
                if (knotFloor[j] > floor && knotId[j] !== tie.row) {
                  floor = knotFloor[j];
                  who = knotId[j];
                }
              }
            }
            const q = floor + gap - minZ[k];
            const load = q - out[i + 2];
            if (load > 0) {
              if (who < 0) stats.mesh++;
              else stats.cloth++;
              if (who === tie.row) stats.ownTail++;
              if (
                k === hold.k &&
                (who === hold.who || (who < 0 && hold.who < 0))
              )
                hold.lost = 0;
              if (
                load > pressure &&
                k > start + 3 &&
                k < end - 1 &&
                who !== tie.row
              ) {
                pressure = load;
                slot = k;
                barrier = who;
              }
            }
            required[k] = max(required[k], q);
            required[k - 1] = max(required[k - 1], floor + gap - minZ[k - 1]);
          }
          left = xlo;
          right = xhi;
          low = ylo;
          high = yhi;
        }
        // Spread pressure over the neighbouring links in both directions.
        for (let k = end; k > start + 1; k--)
          required[k - 1] = max(
            required[k - 1],
            required[k] - max(0.027, 1.15 * radius[k]),
          );
        for (let k = start; k <= end; k++) {
          const i = ix + k * 8;
          if (k > start)
            required[k] = max(required[k], required[k - 1] - 0.53 * radius[k]);
          out[i + 2] = required[k];
          if (k === start) continue;
          const p = k * 4;
          const top = max(required[k] + maxZ[k], required[k - 1] + maxZ[k - 1]);
          for (let r = boxes[p + 2]; r <= boxes[p + 3]; r++) {
            for (
              let j = r * stride + boxes[p], stop = r * stride + boxes[p + 1];
              j <= stop;
              j++
            )
              if (surface[j] < top) {
                surface[j] = top;
                owner[j] = tie.row;
              }
          }
        }
        if (slot && !hold.k && time >= (hold.cool || 0) && !tie.fresh) {
          const i = ix + 8 * slot;
          if (
            abs(out[i] - previous[i]) + abs(out[i + 1] - previous[i + 1]) <
            0.012
          ) {
            hold.k = slot;
            hold.who = barrier;
            hold.lost = 0;
            hold.x = out[i];
            hold.y = out[i + 1];
            hold.z = out[i + 2];
            hold.age = 0;
            hold.grip = min(0.018, pressure * 0.67);
            stats.catches++;
            if (barrier < 0) stats.onWire++;
            else stats.onCloth++;
          }
        }
      }
      tie.fresh = false;
    }
    // B is the solved frame retained for repeated samples and Verlet history.
    // The caller transfers out. State already holds the next planar sample C.
    previous.set(out);
    then = time;
    lastWind = wind;
    return stats;
  }
  return { arrange, advance };
}
