// All occupied near-field triangles, every consecutive pose. This is an
// independent geometry check, not a count of the solver's own contacts.
import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { Mesh, Quaternion, Vector3 } from "three";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import {
  anchors,
  key,
  segmentAt,
  CAPACITY,
  type Anchor,
} from "../src/slots.ts";
import {
  cutPattern,
  bend,
  makeTie,
  loom,
  ROWS,
  type Pattern,
  type Tie,
} from "../src/cloth.ts";
import { profiles, createContacts } from "../src/contact.ts";
import { simplifyPattern } from "../src/mobile-weave.ts";
import { climateAt, spring, windLoad } from "../src/weather.ts";

import { sweptPair } from "./swept-ccd.ts";

// Index the faces by the pair of adjacent Blender rows they bridge.
// Keep a separate group for each knot. Positions are rebuilt from the
// indexed geometry and actual pose, independently of the collision grid.
function topology(pattern: Pattern) {
  const { geometry } = pattern;
  const { position, seam } = geometry.attributes;
  const index = geometry.index.array;
  const strips = Array.from({ length: ROWS }, () => [] as number[]);
  const points = Array.from({ length: ROWS }, () => [] as number[]);
  const used = new Set<number>();
  for (let i = 0; i < index.length; i += 3) {
    const a = index[i],
      b = index[i + 1],
      c = index[i + 2];
    const row = Math.max(seam.getX(a), seam.getX(b), seam.getX(c));
    strips[row].push(a, b, c);
    for (const id of [a, b, c])
      if (!used.has(id)) {
        points[seam.getX(id)].push(id);
        used.add(id);
      }
  }
  const groups = strips
    .map((faces, row) => ({ row, faces, vertices: [...new Set(faces)] }))
    .filter((v) => v.faces.length);
  assert.ok(points.every((row) => row.length > 0));
  assert.equal(groups.length, 1 + 24 + 18);
  const local = Array.from({ length: position.count }, (_, i) =>
    new Vector3().fromBufferAttribute(position, i),
  );
  return { groups, points, local };
}
type Shape = ReturnType<typeof topology>;

function bounds() {
  return { lx: 0, hx: 0, ly: 0, hy: 0, lz: 0, hz: 0 };
}
type Box = ReturnType<typeof bounds>;
const empty = () => ({ old: bounds(), now: bounds() });
type Region = ReturnType<typeof empty>;
function ribbon(tie: Tie, shape: Shape) {
  const origin = tie.root.clone();
  origin.x += tie.a.segment * 6;
  const previous = new Float64Array(shape.local.length * 3);
  const world = new Float64Array(previous.length);
  const address = key(tie.a);
  const faces = shape.groups.map(({ faces, vertices, row }) => ({
    address,
    row,
    side: row === 0 ? 0 : row < 26 ? 1 : 2,
    from: previous,
    to: world,
    faces,
    vertices,
    old: bounds(),
    now: bounds(),
    stamp: -1,
    retained: false,
  }));
  return { origin, world, previous, faces, tie, shape, retained: false };
}
type Ribbon = ReturnType<typeof ribbon>;
type Group = Ribbon["faces"][number];
const q = new Quaternion(),
  pivot = new Vector3(),
  v = new Vector3();
function transform(r: Ribbon, data: Float32Array, solved: boolean) {
  const spare = r.previous;
  r.previous = r.world;
  r.world = spare;
  for (let i = 0; i < ROWS; i++) {
    const at = 8 * (ROWS * r.tie.row + i);
    pivot.fromArray(data, at).add(r.origin);
    q.fromArray(data, at + 4);
    for (const id of r.shape.points[i]) {
      v.copy(r.shape.local[id]).multiplyScalar(r.tie.width).applyQuaternion(q);
      if (solved && i !== 0) v.z *= data[at + 3];
      v.add(pivot).toArray(r.world, id * 3);
    }
  }
  for (const g of r.faces) {
    const old = g.from;
    g.from = g.to;
    g.to = old;
    const box = g.old;
    g.old = g.now;
    g.now = box;
    g.retained = r.retained;
    extent(g.now, g.to, g.vertices, 0, g.vertices.length);
    if (!r.retained) {
      Object.assign(g.old, g.now);
    }
  }
  if (!r.retained) r.previous.set(r.world);
  r.retained = true;
}
function extent(
  out: Box,
  coords: Float64Array,
  indices: number[],
  begin: number,
  end: number,
) {
  let lx = Infinity,
    hx = -Infinity,
    ly = Infinity,
    hy = -Infinity,
    lz = Infinity,
    hz = -Infinity;
  for (let i = begin; i < end; i++) {
    const k = 3 * indices[i],
      x = coords[k],
      y = coords[k + 1],
      z = coords[k + 2] + 0.27 * y;
    lx = Math.min(lx, x);
    hx = Math.max(hx, x);
    ly = Math.min(ly, y);
    hy = Math.max(hy, y);
    lz = Math.min(lz, z);
    hz = Math.max(hz, z);
  }
  out.lx = lx;
  out.hx = hx;
  out.ly = ly;
  out.hy = hy;
  out.lz = lz;
  out.hz = hz;
}

// For a linear vertex path the interpolated endpoint minima are lower
// bounds (likewise maxima are upper bounds). Intersect six time windows.
// A slightly padded gap retains boundary cases for the narrow phase.
let lo = 0,
  hi = 1;
function clip(left: number, right: number) {
  left += 1e-11;
  right += 1e-11;
  if (left < 0) {
    if (right < 0) return false;
    lo = Math.max(lo, left / (left - right));
  } else if (right < 0) hi = Math.min(hi, left / (left - right));
  return lo <= hi;
}
function overlaps(a: Region, b: Region, start: number, end: number) {
  const x = a.old,
    y = b.old,
    p = a.now,
    q = b.now;
  lo = start;
  hi = end;
  return (
    clip(x.hz - y.lz, p.hz - q.lz) &&
    clip(y.hz - x.lz, q.hz - p.lz) &&
    clip(x.hx - y.lx, p.hx - q.lx) &&
    clip(y.hx - x.lx, q.hx - p.lx) &&
    clip(x.hy - y.ly, p.hy - q.ly) &&
    clip(y.hy - x.ly, q.hy - p.ly)
  );
}
const faceA = empty(),
  faceB = empty();
function triangle(box: Region, g: Group, i: number) {
  extent(box.old, g.from, g.faces, i, i + 3);
  extent(box.now, g.to, g.faces, i, i + 3);
}
function facet() {
  return {
    from: [new Vector3(), new Vector3(), new Vector3()],
    to: [new Vector3(), new Vector3(), new Vector3()],
  };
}
const sampleA = facet(),
  sampleB = facet();
function copyTriangle(sample: ReturnType<typeof facet>, g: Group, i: number) {
  for (let k = 0; k < 3; k++) {
    const at = g.faces[i + k] * 3;
    sample.from[k].fromArray(g.from, at);
    sample.to[k].fromArray(g.to, at);
  }
}
let triangleCandidates = 0;
function narrow(a: Group, b: Group, start: number, end: number) {
  let uncertain = false;
  for (let i = 0; i < a.faces.length; i += 3) {
    triangle(faceA, a, i);
    if (!overlaps(faceA, b, start, end)) continue;
    const t0 = lo,
      t1 = hi;
    for (let j = 0; j < b.faces.length; j += 3) {
      triangle(faceB, b, j);
      if (!overlaps(faceA, faceB, t0, t1)) continue;
      triangleCandidates++;
      copyTriangle(sampleA, a, i);
      copyTriangle(sampleB, b, j);
      const hit = sweptPair(sampleA, sampleB, lo, hi);
      if (typeof hit === "number") return hit;
      uncertain ||= hit === "unresolved";
    }
  }
  return uncertain ? "unresolved" : null;
}

const bins: Group[][] = [];
const active: Group[][] = [];
let stamp = 0;
function scan(ribbons: Ribbon[], data: Float32Array, solved: boolean) {
  for (const bin of active) bin.length = 0;
  active.length = 0;
  triangleCandidates = 0;
  const check = {
    triangles: 0,
    movingTriangles: 0,
    triangleCandidates: 0,
    retainedTies: 0,
    overlaps: 0,
    distinct: 0,
    oppositeTails: 0,
    unresolved: 0,
  };
  const examples: string[] = [];
  for (const r of ribbons) {
    if (r.retained) check.retainedTies++;
    transform(r, data, solved);
    for (const g of r.faces) {
      ++stamp;
      check.triangles += g.faces.length / 3;
      if (g.retained) check.movingTriangles += g.faces.length / 3;
      const a = g.old,
        b = g.now;
      const x0 = Math.floor(Math.min(a.lx, b.lx) * 20),
        x1 = Math.floor(Math.max(a.hx, b.hx) * 20);
      const y0 = Math.floor(Math.min(a.ly, b.ly) * 20),
        y1 = Math.floor(Math.max(a.hy, b.hy) * 20);
      for (let y = y0; y <= y1; y++)
        for (let x = x0; x <= x1; x++) {
          const id = (y + 15) * 1024 + x + 512;
          const bin = bins[id] ?? (bins[id] = []);
          if (bin.length === 0) active.push(bin);
          for (const o of bin) {
            if (o.stamp === stamp) continue;
            o.stamp = stamp;
            const own = g.address === o.address;
            if (own && (!g.side || !o.side || g.side === o.side)) continue;
            if (!overlaps(g, o, g.retained && o.retained ? 0 : 1, 1)) continue;
            check.overlaps++;
            const hit = narrow(g, o, lo, hi);
            if (hit === null) continue;
            if (hit === "unresolved") check.unresolved++;
            else if (own) check.oppositeTails++;
            else check.distinct++;
            if (examples.length < 8)
              examples.push(
                g.address +
                  "@" +
                  g.row +
                  "/" +
                  o.address +
                  "@" +
                  o.row +
                  " t=" +
                  hit,
              );
          }
          bin.push(g);
        }
    }
  }
  check.triangleCandidates = triangleCandidates;
  return { check, examples };
}
const quick = process.argv.includes("--quick");

const file = readFileSync("public/air.glb");
const { scene } = await new GLTFLoader().parseAsync(
  file.buffer.slice(file.byteOffset, file.byteOffset + file.byteLength),
  "",
);
const places = new Map<number, Anchor[]>();
function filled(section: number) {
  let a = places.get(section);
  if (!a) {
    a = anchors(section);
    places.set(section, a);
  }
  return a;
}

// Pick the most crowded sliding metre near the entrance without rounding
// to a particular section. Include the sixteen optional ties in each span.
const search = Array.from({ length: 21 }, (_, i) => i - 10)
  .flatMap(filled)
  .sort((a, b) => a.x - b.x);
let denseX = 0,
  maxAnchors = 0;
for (let i = 0, j = 0; i < search.length; i++) {
  while (j < search.length && search[j].x - search[i].x <= 1) j++;
  if (j - i > maxAnchors) {
    maxAnchors = j - i;
    denseX = search[i].x + 0.5;
  }
}
const period = 18,
  speed = 1.62,
  fullRain = 508;
const climate = climateAt(fullRain);
assert.equal(climate.start, 4);
assert.equal(climate.mix, 0);

function inspect(rate: 18 | 24 | 36) {
  const compact = rate !== 36;
  const model = rate === 18 ? "mobile-low" : compact ? "mobile" : "desktop";
  const patterns = Array.from({ length: 16 }, (_, i) => {
    const source = scene.getObjectByName("Ribbon" + (i || ""));
    assert.ok(source instanceof Mesh);
    const p = cutPattern(source.geometry.clone());
    return compact ? simplifyPattern(p) : p;
  });
  const shapes = new Map(patterns.map((p) => [p, topology(p)]));
  const solver = createContacts(profiles(patterns)),
    { data } = loom(),
    raw = new Float32Array(data.length);
  const frames = quick ? 4 : period * rate;
  let center = Infinity;
  let ribbons: Ribbon[] = [];
  const route: number[] = [];
  const counters = {
    triangles: 0,
    overlaps: 0,
    movingTriangles: 0,
    triangleCandidates: 0,
    retainedTies: 0,
    distinct: 0,
    oppositeTails: 0,
    unresolved: 0,
    onCloth: 0,
    onWire: 0,
    held: 0,
    ownTail: 0,
    releases: 0,
  };
  const controls: { frame: number; distinct: number; oppositeTails: number }[] =
    [];
  let wind = { bend: 0.78, speed: 0 },
    peak = 0;
  const started = performance.now();
  let ordinaryPeak = 0;
  for (let frame = 0; frame < frames; frame++) {
    const time = frame / rate;
    // Travel through the peak, turn once at the 9s mark and walk back.
    const x = denseX + (period / 4 - Math.abs(time - period / 2)) * speed;
    const segment = segmentAt(x);
    if (segment !== center) {
      center = segment;
      route.push(center);
      const all = [center - 1, center, center + 1].flatMap(filled);
      assert.equal(all.length, 3 * CAPACITY);
      solver.arrange(all, center);
      const pool = new Map(ribbons.map((r) => [r.tie.a, r]));
      ribbons = all.map((a) => {
        const old = pool.get(a);
        if (old) return old;
        const tie = makeTie(a, patterns);
        return ribbon(tie, shapes.get(tie.pattern)!);
      });
    }
    // First leg uses the application's unmodified rain and spring. On
    // return add a further load above the normal weather range.
    const extra =
      time < period / 2
        ? 0
        : 0.55 * Math.sin(((time - period / 2) * Math.PI) / 3) ** 2;
    wind = spring(wind, windLoad(time, 1) + extra, 1 / rate);
    peak = Math.max(peak, wind.bend);
    if (time < period / 2) ordinaryPeak = Math.max(ordinaryPeak, wind.bend);
    const stats = solver.advance(time, wind.bend, data);
    assert.ok(data.every(Number.isFinite));
    const { check, examples } = scan(ribbons, data, true);
    for (const k of Object.keys(check) as (keyof typeof check)[])
      counters[k] += check[k];
    for (const k of [
      "onCloth",
      "onWire",
      "held",
      "releases",
      "ownTail",
    ] as const)
      counters[k] += stats[k];
    if ((frame + 1) % (rate * 3) === 0)
      console.error(
        model,
        frame + 1,
        "/",
        frames,
        "poses,",
        counters.triangles,
        "triangles,",
        counters.distinct + counters.oppositeTails + counters.unresolved,
        "intersecting pairs",
      );
    if (examples.length)
      throw Error(
        JSON.stringify({ model, frame, time, x, wind, check, examples }),
      );
    if (
      frame === 0 ||
      frame === (rate * period) / 4 ||
      frame === (rate * period * 3) / 4
    ) {
      for (const r of ribbons) bend(r.tie, time, wind.bend, raw);
      const { check: control } = scan(
        ribbons.map(({ tie, shape }) => ribbon(tie, shape)),
        raw,
        false,
      );
      assert.ok(control.distinct > 0 && control.oppositeTails > 0);
      controls.push({
        frame,
        distinct: control.distinct,
        oppositeTails: control.oppositeTails,
      });
    }
  }
  if (!quick) {
    assert.ok(route.length >= 5 && peak > 1.6);
    assert.equal(
      counters.retainedTies,
      (3 * (frames - 1) - (route.length - 1)) * CAPACITY,
    );
    assert.ok(
      counters.onWire &&
        counters.onCloth &&
        counters.held &&
        counters.releases &&
        counters.ownTail,
    );
  }
  return {
    model,
    posesPerSecond: rate,
    frames,
    transitions: frames - 1,
    route,
    peakRainWind: Number(ordinaryPeak.toFixed(6)),
    peakStressWind: Number(peak.toFixed(6)),
    ...counters,
    controls,
    executionSeconds: Number(((performance.now() - started) / 1000).toFixed(3)),
  };
}
function run(low: boolean) {
  const result = {
    command:
      "npm run check:swept -- " +
      (low ? "--low " : "") +
      (quick ? "--quick" : "--save"),
    searchSections: [-10, 10],
    denseCentreMetres: denseX,
    anchorsPerMetre: maxAnchors,
    tiesPerPose: 3 * CAPACITY,
    rainPreset: fullRain,
    rainAmount: 1,
    simulationSecondsPerModel: quick ? undefined : period,
    walkingMetresPerSecond: speed,
    turnAtSeconds: period / 2,
    extraReturnLoadPeak: 0.55,
    scope:
      "All occupied near-field faces. Different ribbons including their knots, both tails of each ribbon from their first rows. Continuous linear vertex paths between poses of retained addresses. New addresses tested at arrival. Counts are strip pair events. Excludes one tail against itself, own knot and far impostors. Unresolved intervals fail. Execution is wall time on a local CPU test host, not device FPS.",
    results: low ? [inspect(18)] : [inspect(24), inspect(36)],
  };
  if (!quick && process.argv.includes("--save"))
    writeFileSync(
      low ? "docs/swept-low.json" : "docs/swept.json",
      JSON.stringify(result, null, 2) + "\n",
    );
  return result;
}
const all = process.argv.includes("--all");
console.log(
  JSON.stringify(
    all ? [run(false), run(true)] : run(process.argv.includes("--low")),
    null,
    2,
  ),
);
