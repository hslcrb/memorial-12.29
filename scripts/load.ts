// Disposable loopback only. No accepted host, fixture file or production bindings.
import assert from "node:assert/strict";
import { preview } from "./preview.ts";
import type { WriteLimit } from "../worker/core.ts";
function budget(max: number): WriteLimit {
  let used = 0;
  return {
    async limit() {
      return { success: ++used <= max };
    },
  };
}
async function run(shared: boolean) {
  const site = await preview(
    0,
    ":memory:",
    shared ? { READ_LIMITER: budget(240), WRITE_LIMITER: budget(5) } : {},
  );
  try {
    const list = site.url + "/api/ribbons?from=-4&to=4";
    const post = (slot: number, n: number) =>
      fetch(site.url + "/api/ribbons", {
        method: "POST",
        headers: { "Content-Type": "application/json", Origin: site.url },
        body: JSON.stringify({
          segment: 0,
          slot,
          color: "#83cdf2",
          ...(n % 2
            ? { ink: "1" + "AAZ".repeat(80) }
            : { message: "가상 문구 " + n }),
        }),
      });
    async function volley(
      label: string,
      total: number,
      start: (n: number) => Promise<Response>,
      expected: Record<number, number>,
    ) {
      const times: number[] = [];
      const counts: Record<number, number> = {};
      let bytes = 0;
      await Promise.all(
        Array.from({ length: total }, async (_, n) => {
          const at = performance.now();
          const result = await start(n);
          bytes += (await result.arrayBuffer()).byteLength;
          times.push(performance.now() - at);
          counts[result.status] = (counts[result.status] ?? 0) + 1;
        }),
      );
      times.sort((a, b) => a - b);
      const ms = (p: number) =>
        Number(times[Math.ceil(p * times.length) - 1].toFixed(1));
      console.log(
        JSON.stringify({
          label,
          counts,
          bytes,
          p50: ms(0.5),
          p95: ms(0.95),
          max: ms(1),
        }),
      );
      assert.deepEqual(counts, expected);
    }
    if (shared) {
      await volley("shared read", 241, () => fetch(list), { 200: 240, 429: 1 });
      await volley("shared write", 6, (n) => post(n, n), { 201: 5, 429: 1 });
      return;
    }
    await volley("fill", 191, (n) => post(n, n), { 201: 191 });
    await volley("contest", 100, (n) => post(191, n), { 201: 1, 409: 99 });
    const check = await fetch(list);
    const etag = check.headers.get("ETag");
    assert.ok(etag);
    assert.equal((await check.json()).ribbons.length, 192);
    await volley("full", 100, () => fetch(list), { 200: 100 });
    await volley(
      "unchanged",
      100,
      () => fetch(list, { headers: { "If-None-Match": etag } }),
      { 304: 100 },
    );
  } finally {
    await site.close();
  }
}
await run(false);
await run(true);
