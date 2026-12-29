import { Mesh } from "three";
import { readFileSync } from "node:fs";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { cutPattern, styleOf, loom } from "../src/cloth.ts";
import { profiles, createContacts } from "../src/contact.ts";
import { simplifyPattern } from "../src/mobile-weave.ts";
import { trialFixture } from "../src/trial.ts";
import { anchors, segmentAt } from "../src/slots.ts";
import assert from "node:assert/strict";
const { center } = trialFixture();
const bytes = readFileSync("public/air.glb");
const { scene } = await new GLTFLoader().parseAsync(
  bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength),
  "",
);
const patterns = Array.from({ length: 16 }, (_, i) => {
  const m = scene.getObjectByName("Ribbon" + (i || ""));
  assert.ok(m instanceof Mesh);
  return cutPattern(m.geometry);
});
patterns.forEach(simplifyPattern);
const dense = profiles(patterns);
// The pre-1.9.1 profile retained all static vertices, with zeroes for the tails.
const original = dense.map((p, i) => {
  const {
    attributes: { position, seam },
    index,
  } = patterns[i].geometry;
  const fixed = new Float32Array(position.count * 3),
    knot: number[] = [];
  for (let j = 0; j < position.count; j++)
    if (!seam.getX(j))
      fixed.set([position.getX(j), position.getY(j), position.getZ(j)], 3 * j);
  const ids = index.array;
  for (let j = 0; j < ids.length; j += 3)
    if (!seam.getX(ids[j])) knot.push(ids[j], ids[j + 1], ids[j + 2]);
  return { ...p, knot: new Uint16Array(knot), fixed };
});
const mid = segmentAt(center);
const layouts = [mid - 1, mid, mid + 1].map((id) => {
  const list = [id - 1, id, id + 1].flatMap((i) => {
    // As in shore.refresh, give each texture row its spatial rank while
    // iterating the strands in their original order within each span.
    const rows = anchors(i);
    rows
      .slice()
      .sort((a, b) => a.x - b.x)
      .forEach((row, rank) => {
        row.slot = rank;
      });
    return rows;
  });
  console.log({
    id,
    ties: list.length,
    counts: [original, dense].map((h) =>
      list.reduce((s, a) => s + h[styleOf(a)].fixed.length / 3, 0),
    ),
  });
  return { id, list };
});
console.log(
  "fixed bytes",
  [original, dense].map((h) => h.reduce((n, p) => n + p.fixed.byteLength, 0)),
);
const work = [original, dense].map((h) => ({
  solver: createContacts(h),
  data: loom().data,
  ms: [] as number[],
  cpu: [] as number[],
}));
const seq = [0, 1, 2, 1];
for (let i = 0; i < 12; i++) {
  const { id, list } = layouts[seq[i % 4]];
  const results = work.map(({ solver, data }) => {
    solver.arrange(list, id);
    return solver.advance(i / 18, 1.48 + Math.sin(i) * 0.2, data);
  });
  assert.deepEqual(results[0], results[1]);
  assert.deepEqual(work[0].data, work[1].data);
}
console.log("12 solver frames and stats identical, 576 ties");
function run(item: (typeof work)[number], k: number) {
  const t = performance.now(),
    cpu = process.threadCpuUsage();
  for (let n = 0; n < 4; n++) {
    const { id, list } = layouts[seq[(k + n) % 4]];
    item.solver.arrange(list, id);
  }
  const c = process.threadCpuUsage(cpu);
  return { ms: (performance.now() - t) / 4, cpu: (c.user + c.system) / 4000 };
}
for (let k = 0; k < 28; k++) {
  const order = k % 2 ? [1, 0] : [0, 1];
  for (const ix of order) {
    const r = run(work[ix], 0);
    if (k >= 4) {
      work[ix].ms.push(r.ms);
      work[ix].cpu.push(r.cpu);
    }
  }
}
function summary(list: number[]) {
  let a = list.slice().sort((x, y) => x - y);
  return {
    count: a.length,
    min: a[0],
    p50: (a[11] + a[12]) / 2,
    p95: a[22],
    max: a.at(-1),
  };
}
console.log(
  process.version,
  work.map(({ ms, cpu }) => ({ wall: summary(ms), thread: summary(cpu) })),
);
