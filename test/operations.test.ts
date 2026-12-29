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
