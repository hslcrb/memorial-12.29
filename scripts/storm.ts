// All occupied near-field triangles, every consecutive pose. This is an
// independent geometry check, not a count of the solver's own contacts.
import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { Mesh, Ray, Quaternion, Vector3 } from "three";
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
  const local = Array.from({ length: position.count }, (_, i) =>
    new Vector3().fromBufferAttribute(position, i),
  );
  return { groups, points, local };
}
type Shape = ReturnType<typeof topology>;

function ribbon(tie: Tie, shape: Shape) {
  const origin = tie.root.clone();
  origin.x += tie.a.segment * 6;
  const world = shape.local.map(() => new Vector3());
  const faces = shape.groups.map(({ faces, vertices, row }) => ({
    address: key(tie.a),
    row,
    triangles: faces.map((i) => world[i]),
    points: vertices.map((i) => world[i]),
    minX: 0,
    maxX: 0,
    minY: 0,
    maxY: 0,
    minZ: 0,
    maxZ: 0,
    startX: 0,
    startY: 0,
  }));
  return { origin, world, faces, tie, shape };
}
type Ribbon = ReturnType<typeof ribbon>;
type Group = Ribbon["faces"][number];

const q = new Quaternion(),
  pivot = new Vector3();
function transform(r: Ribbon, data: Float32Array, solved: boolean) {
  for (let i = 0; i < ROWS; i++) {
    const at = (ROWS * r.tie.row + i) * 8;
    pivot.fromArray(data, at).add(r.origin);
    q.fromArray(data, at + 4);
    for (const id of r.shape.points[i]) {
      const v = r.world[id];
      v.copy(r.shape.local[id]).multiplyScalar(r.tie.width).applyQuaternion(q);
      if (solved && i !== 0) v.z *= data[at + 3];
      v.add(pivot);
    }
  }
}

// Project depth onto a sloped axis to prune tilted but disjoint sheets.
// It does not replace any triangle test for overlapping intervals.
function box(g: Group) {
  let minX = Infinity,
    minY = Infinity,
    minZ = Infinity,
    maxX = -Infinity,
    maxY = -Infinity,
    maxZ = -Infinity;
  for (const v of g.points) {
    minX = Math.min(minX, v.x);
    maxX = Math.max(maxX, v.x);
    minY = Math.min(minY, v.y);
    maxY = Math.max(maxY, v.y);
    const z = v.z + 0.19 * v.y;
    minZ = Math.min(minZ, z);
    maxZ = Math.max(maxZ, z);
  }
  g.minX = minX;
  g.maxX = maxX;
  g.minY = minY;
  g.maxY = maxY;
  g.minZ = minZ;
  g.maxZ = maxZ;
  g.startX = Math.floor(minX * 20);
  g.startY = Math.floor(minY * 20);
}

const ray = new Ray(),
  hit = new Vector3();
// A touch at a vertex is allowed. Look for an edge going through the
// opposing face in either direction. Tangency and coplanar contact do
// not count as piercing.
function pierces(a: Vector3, b: Vector3, p: Vector3, q: Vector3, r: Vector3) {
  ray.origin.copy(a);
  ray.direction.subVectors(b, a);
  if (!ray.intersectTriangle(p, q, r, false, hit)) return false;
  return (
    hit.distanceToSquared(a) > 1e-18 &&
    hit.distanceToSquared(a) < ray.direction.lengthSq() - 1e-18
  );
}
function narrow(a: Group, b: Group) {
  const xs = a.triangles,
    ys = b.triangles;
  for (let i = 0; i < xs.length; i += 3) {
    const p = xs[i],
      q = xs[i + 1],
      r = xs[i + 2];
    const lx = Math.min(p.x, q.x, r.x),
      hx = Math.max(p.x, q.x, r.x);
    const ly = Math.min(p.y, q.y, r.y),
      hy = Math.max(p.y, q.y, r.y);
    if (lx > b.maxX || hx < b.minX || ly > b.maxY || hy < b.minY) continue;
    const lz = Math.min(p.z, q.z, r.z),
      hz = Math.max(p.z, q.z, r.z);
    for (let k = 0; k < ys.length; k += 3) {
      const u = ys[k],
        v = ys[k + 1],
        w = ys[k + 2];
      if (
        lx > Math.max(u.x, v.x, w.x) ||
        hx < Math.min(u.x, v.x, w.x) ||
        ly > Math.max(u.y, v.y, w.y) ||
        hy < Math.min(u.y, v.y, w.y) ||
        lz > Math.max(u.z, v.z, w.z) ||
        hz < Math.min(u.z, v.z, w.z)
      )
        continue;
      if (
        pierces(p, q, u, v, w) ||
        pierces(q, r, u, v, w) ||
        pierces(r, p, u, v, w) ||
        pierces(u, v, p, q, r) ||
        pierces(v, w, p, q, r) ||
        pierces(w, u, p, q, r)
      )
        return true;
    }
  }
  return false;
}

// Every group is assigned to all 5cm bins it overlaps in world space.
// Test each pair once, in the bottom-left shared bin. Padding in the
// bin key is wider than the entire 18m window plus wind displacement.
const bins = new Map<number, Group[]>();
function scan(ribbons: Ribbon[], data: Float32Array, solved: boolean) {
  for (const bin of bins.values()) bin.length = 0;
  let overlaps = 0,
    groups = 0,
    triangles = 0;
  const ids = new Set<string>();
  const examples: string[] = [];
  for (const r of ribbons) {
    transform(r, data, solved);
    for (const g of r.faces) {
      box(g);
      groups++;
      triangles += g.triangles.length / 3;
      for (let y = g.startY; y <= Math.floor(g.maxY * 20); y++) {
        for (let x = g.startX; x <= Math.floor(g.maxX * 20); x++) {
          const id = y * 4096 + x;
          let bin = bins.get(id);
          if (!bin) {
            bin = [];
            bins.set(id, bin);
          }
          for (const other of bin) {
            if (
              g.address === other.address ||
              x !== Math.max(g.startX, other.startX) ||
              y !== Math.max(g.startY, other.startY)
            )
              continue;
            if (
              g.minX > other.maxX ||
              g.maxX < other.minX ||
              g.minY > other.maxY ||
              g.maxY < other.minY ||
              g.minZ > other.maxZ ||
              g.maxZ < other.minZ
            )
              continue;
            overlaps++;
            if (narrow(g, other)) {
              ids.add(g.address + "/" + other.address);
              if (examples.length < 5)
                examples.push(
                  g.address +
                    "@" +
                    g.row +
                    "/" +
                    other.address +
                    "@" +
                    other.row,
                );
            }
          }
          bin.push(g);
        }
      }
    }
  }
  return { pairs: ids.size, examples, overlaps, groups, triangles };
}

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

function inspect(compact: boolean) {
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
  const rate = compact ? 24 : 36;
  const frames = period * rate;
  let center = Infinity;
  let ribbons: Ribbon[] = [];
  const route: number[] = [];
  const counters = {
    triangles: 0,
    overlaps: 0,
    pairs: 0,
    onCloth: 0,
    onWire: 0,
    held: 0,
    releases: 0,
  };
  const controls: { frame: number; unconstrainedPairs: number }[] = [];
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
    const check = scan(ribbons, data, true);
    counters.triangles += check.triangles;
    counters.overlaps += check.overlaps;
    counters.pairs += check.pairs;
    for (const k of ["onCloth", "onWire", "held", "releases"] as const)
      counters[k] += stats[k];
    if ((frame + 1) % (rate * 3) === 0)
      console.error(
        compact ? "mobile" : "desktop",
        frame + 1,
        "/",
        frames,
        "poses,",
        counters.triangles,
        "triangles,",
        counters.pairs,
        "intersecting pairs",
      );
    if (check.pairs)
      throw Error(JSON.stringify({ compact, frame, time, x, wind, check }));
    if (
      frame === 0 ||
      frame === (rate * period) / 4 ||
      frame === (rate * period * 3) / 4
    ) {
      for (const r of ribbons) bend(r.tie, time, wind.bend, raw);
      const control = scan(ribbons, raw, false);
      assert.ok(control.pairs > 0);
      controls.push({ frame, unconstrainedPairs: control.pairs });
    }
  }
  assert.ok(route.length >= 5 && peak > 1.6);
  assert.ok(
    counters.onWire && counters.onCloth && counters.held && counters.releases,
  );
  return {
    model: compact ? "mobile" : "desktop",
    posesPerSecond: rate,
    frames,
    route,
    peakRainWind: Number(ordinaryPeak.toFixed(6)),
    peakStressWind: Number(peak.toFixed(6)),
    ...counters,
    controls,
    executionSeconds: Number(((performance.now() - started) / 1000).toFixed(3)),
  };
}
const result = {
  command: "npm run check:storm -- --save",
  searchSections: [-10, 10],
  denseCentreMetres: denseX,
  anchorsPerMetre: maxAnchors,
  tiesPerPose: 3 * CAPACITY,
  rainPreset: fullRain,
  rainAmount: 1,
  simulationSecondsPerModel: period,
  walkingMetresPerSecond: speed,
  turnAtSeconds: period / 2,
  extraReturnLoadPeak: 0.55,
  scope:
    "Every consecutive near-field pose, all occupied sections, distinct ribbon pairs including knots. Excludes self contacts, tangencies, far impostors and unsampled time between poses. Execution times are local CPU test times, not device FPS.",
  results: [inspect(true), inspect(false)],
};
console.log(JSON.stringify(result, null, 2));
if (process.argv.includes("--save"))
  writeFileSync("docs/storm.json", JSON.stringify(result, null, 2) + "\n");
