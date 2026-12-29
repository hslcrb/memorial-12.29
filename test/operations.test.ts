import { test } from "node:test";
import assert from "node:assert/strict";
import { summarize } from "../scripts/operations.ts";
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
