import { test } from "node:test";
import assert from "node:assert/strict";
import { interval, summarize } from "../scripts/operations.ts";
test("separate thresholds for usage, connection failures and operator supplied budget", () => {
  const input = {
    accounts: [
      {
        edge: [{ sum: { requests: 80000, errors: 0 } }],
        db: [{ sum: { requests: 10, errors: 0, wallTime: 30000 } }],
        storage: [{ sum: { rowsRead: 4000000, rowsWritten: 2, duration: 17 } }],
      },
    ],
    zones: [
      {
        api: [
          { dimensions: { edgeResponseStatus: 429 }, count: 1 },
          { dimensions: { edgeResponseStatus: 503 }, count: 2 },
          { dimensions: { edgeResponseStatus: 304 }, count: 7 },
        ],
        fatal: [{ count: 1 }],
      },
    ],
  };
  const report = summarize(input, 10, 8);
  assert.equal(report.objectMeanWallUs, 3000);
  assert.equal(report.warnings.length, 4);
  assert.equal(report.api.failedRatio, 0.2);
  assert.equal(report.api.limitedRatio, 0.1);
  assert.equal(report.site522, 1);
  assert.equal(summarize(input).costReady, false);
  assert.throws(() => summarize({ ...input, accounts: [] }));
  assert.throws(() => summarize(input, 10, NaN));
});

function snapshot(time: string, n: number) {
  return {
    time,
    counts: {
      accounts: [
        {
          edge: [{ sum: { requests: n, errors: 0 } }],
          db: [{ sum: { requests: n, errors: 0, wallTime: 2500 * n } }],
          storage: [
            {
              sum: { rowsRead: 11 * n, rowsWritten: 2 * n, duration: n / 100 },
            },
          ],
        },
      ],
      zones: [
        {
          api: [{ count: n, dimensions: { edgeResponseStatus: 200 } }],
          fatal: [],
        },
      ],
    },
  };
}
test("five-minute differences use interval denominators and distinguish no traffic", () => {
  const old = snapshot("2026-12-29T00:00:00Z", 200);
  const next = snapshot("2026-12-29T00:05:00Z", 207);
  next.counts.zones[0].api.push(
    { count: 1, dimensions: { edgeResponseStatus: 429 } },
    { count: 2, dimensions: { edgeResponseStatus: 503 } },
  );
  next.counts.accounts[0].db[0].sum.wallTime += 700;
  const x = interval(old, next);
  assert.equal(x.state, "ok");
  assert.equal(x.seconds, 300);
  assert.equal(x.api.limitedRatio, 0.1);
  assert.equal(x.api.failedRatio, 0.2);
  assert.equal(x.rowsReadPerObjectCall, 11);
  assert.equal(x.objectMeanWallUs, 2600);
  const none = interval(old, { ...old, time: next.time });
  assert.equal(none.state, "ok");
  assert.equal(none.api.limitedRatio, null);
  assert.equal(none.objectMeanWallUs, null);
  assert.equal(none.rowsReadPerObjectCall, null);
});
test("never subtract through quota reset, delayed corrections or invalid status groups", () => {
  const old = snapshot("2026-12-29T00:00:00Z", 200);
  const now = snapshot("2026-12-29T00:05:00Z", 201);
  assert.equal(
    interval({ ...old, time: "2026-12-28T23:55:00Z" }, now).state,
    "reset",
  );
  assert.throws(() => interval(now, old));
  now.counts.zones[0].api[0].dimensions.edgeResponseStatus = 304;
  assert.equal(interval(old, now).state, "revised");
  const invalid = structuredClone(now);
  invalid.counts.zones[0].api[0].dimensions.edgeResponseStatus = 0;
  assert.throws(() => summarize(invalid.counts));
  now.counts.zones[0].api.push(now.counts.zones[0].api[0]);
  assert.throws(() => summarize(now.counts));
});

test("read, registration and confidential case series have separate denominators", () => {
  const status = (edgeResponseStatus: number, count: number) => ({
    dimensions: { edgeResponseStatus },
    count,
  });
  const example = (n: number) => ({
    ...snapshot("2026-12-29T00:00:00Z", n).counts,
    zones: [
      {
        api: [status(200, n), status(201, n), status(429, 1)],
        fatal: [],
        read: [status(200, n)],
        write: [status(201, n), status(429, 1)],
        cases: [status(503, 1)],
      },
    ],
  });
  const result = summarize(example(3));
  assert.equal(result.operations.state, "ok");
  assert.equal(result.operations.write.limitedRatio, 0.25);
  assert.equal(result.operations.read.limitedRatio, 0);
  assert.equal(result.operations.cases.failedRatio, 1);
  assert.equal(result.warnings.length, 2);
  const prev = { time: "2026-12-29T00:00:00Z", counts: example(3) };
  const next = { time: "2026-12-29T00:05:00Z", counts: example(5) };
  const recent = interval(prev, next);
  assert.equal(recent.state, "ok");
  assert.equal(recent.operations.state, "ok");
  assert.equal(recent.operations.write.total, 2);
  assert.equal(recent.operations.cases.failedRatio, null);
  next.counts.zones[0].write = [status(201, 5)];
  assert.equal(interval(prev, next).state, "revised");
});

test("a failure sampled only for reads or writes still raises a single API alarm", () => {
  for (const [method, edgeResponseStatus] of [
    ["read", 429],
    ["write", 503],
  ] as const) {
    const counts = snapshot("2026-12-29T00:00:00Z", 20).counts;
    const sample = { count: 1, dimensions: { edgeResponseStatus } };
    const zone = {
      ...counts.zones[0],
      read: method === "read" ? [sample] : [],
      write: method === "write" ? [sample] : [],
      cases: [],
    };
    const report = () => summarize({ ...counts, zones: [zone] });
    assert.equal(report().api.total, 20);
    assert.equal(report().warnings.length, 1);
    zone.api.push(sample);
    assert.equal(report().warnings.length, 1);
    assert.equal(report().api.total, 21);
  }
});

test("rounding the last bit of a duration cannot mask an otherwise valid interval", () => {
  const a = snapshot("2026-12-29T00:00:00Z", 10);
  const b = snapshot("2026-12-29T00:05:00Z", 11);
  const start = a.counts.accounts[0].storage[0].sum,
    end = b.counts.accounts[0].storage[0].sum;
  start.duration = 0.180840832;
  end.duration = 0.18084083199999998;
  const result = interval(a, b);
  assert.equal(result.state, "ok");
  assert.equal(result.usage.duration, 0);
  assert.equal(result.usage.object, 1);
  end.duration = 0.180840831;
  assert.equal(interval(a, b).state, "revised");
  end.duration = start.duration;
  b.counts.zones[0].api[0].count = 9;
  assert.equal(interval(a, b).state, "revised");
});
