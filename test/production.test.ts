import assert from "node:assert/strict";
import { mkdtempDisposableSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { Miniflare, convertV4MiniflareOptions } from "miniflare";
import { bundleWorker } from "../scripts/worker.ts";

test("운영 번들에서 한 자리의 글을 지키고 Durable Object 재시작 뒤에도 읽는다", async (t) => {
  const script = await bundleWorker();
  const dir = mkdtempDisposableSync(join(tmpdir(), "memorial-"));
  const boot = () =>
    new Miniflare(
      convertV4MiniflareOptions({
        script,
        modules: true,
        cf: false,
        compatibilityDate: "2026-01-15",
        resourcePersistencePath: dir.path,
        durableObjects: {
          RIBBONS: { className: "MemorialRibbons", useSQLite: true },
        },
        ratelimits: {
          WRITE_LIMITER: {
            namespace_id: "1229",
            simple: { limit: 3, period: 60 },
          },
        },
        serviceBindings: {
          ASSETS: (request) => new Response(new URL(request.url).pathname),
        },
      }),
    );
  const url = "https://memorial.example/api/ribbons";
  let runtime = boot();
  t.after(async () => {
    try {
      await runtime.dispose();
    } finally {
      dir.remove();
    }
  });
  const post = (message: string, ip = "192.0.2.1") =>
    runtime.dispatchFetch(url, {
      method: "POST",
      headers: {
        "CF-Connecting-IP": ip,
        Origin: new URL(url).origin,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        segment: -1,
        slot: 32,
        color: "#ff0baa",
        message,
      }),
    });
  const read = async () =>
    (await runtime.dispatchFetch(url + "?from=-1&to=1")).json();
  const asset = await runtime.dispatchFetch(new URL("/coast.glb", url).href);
  assert.equal(await asset.text(), "/coast.glb");
  const foreign = await runtime.dispatchFetch(url + "?from=0&to=0", {
    headers: { Origin: "https://other.example" },
  });
  assert.equal(foreign.status, 403);
  assert.deepEqual(await read(), { ribbons: [], revision: 0 });
  const race = await Promise.all([post("시험 A"), post("시험 B")]);
  assert.deepEqual(race.map((r) => r.status).sort(), [201, 409]);
  const { ribbon } = (await race.find((r) => r.status === 201)!.json()) as {
    ribbon: { segment: number; slot: number; color: string; message: string };
  };
  assert.ok(["시험 A", "시험 B"].includes(ribbon.message));
  assert.deepEqual(await read(), { ribbons: [ribbon], revision: 1 });
  assert.equal((await post("🤍".repeat(81))).status, 400);
  assert.equal((await post("시험 C")).status, 429);
  const extra = { ...ribbon, slot: 191, color: "#83cdf2" };
  assert.equal(
    (
      await runtime.dispatchFetch(url, {
        method: "POST",
        headers: {
          "CF-Connecting-IP": "192.0.2.3",
          "Content-Type": "application/json",
        },
        body: JSON.stringify(extra),
      })
    ).status,
    201,
  );
  const pen = { segment: -1, slot: 190, color: "#83cdf2", ink: "1AFF___.AAA" };
  const draw = (payload: unknown) =>
    runtime.dispatchFetch(url, {
      method: "POST",
      headers: {
        "CF-Connecting-IP": "192.0.2.4",
        "Content-Type": "application/json",
      },
      body: JSON.stringify(payload),
    });
  assert.equal((await draw({ ...pen, slot: 191 })).status, 409);
  assert.equal((await draw(pen)).status, 201);
  await runtime.dispose();
  runtime = boot();
  assert.equal((await draw({ ...extra, slot: 190 })).status, 409);
  assert.deepEqual(await read(), {
    ribbons: [ribbon, { ...pen, message: "손글씨" }, extra],
    revision: 3,
  });
  // The emulated rate limiter also persists. Check the slot from a second address.
  assert.equal((await post("시험 D", "192.0.2.2")).status, 409);
});
