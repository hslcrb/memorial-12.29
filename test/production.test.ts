import assert from "node:assert/strict";
import { mkdtempDisposableSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { Miniflare, convertV4MiniflareOptions } from "miniflare";
import { bundleWorker } from "../scripts/worker.ts";

test("로그인 확인 문서는 저장과 프록시 스크립트 삽입을 금지한다", async (t) => {
  const runtime = new Miniflare(
    convertV4MiniflareOptions({
      script: await bundleWorker(),
      modules: true,
      cf: false,
      compatibilityDate: "2026-01-15",
    }),
  );
  t.after(() => runtime.dispose());
  const url = "https://memorial1229.kr/api/mesh/check";
  for (const suffix of ["", "?mesh=guest", "?mesh=ready"]) {
    const res = await runtime.dispatchFetch(url + suffix);
    assert.equal(res.status, 200);
    const directives = res.headers.get("cache-control")?.split(/,\s*/);
    for (const key of ["private", "no-store", "no-transform"])
      assert.ok(directives?.includes(key));
    const nonce = res.headers.get("content-security-policy")?.match(/script-src 'nonce-([\w-]{43})'/)?.[1];
    assert.ok(nonce);
    const html = await res.text();
    assert.deepEqual(html.match(/<script\b[^>]*>/g), ['<script nonce="' + nonce + '">']);
  }
});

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

test("배포용 SQLite에서 구버전 글·손글씨를 유지하고 숨김, 영수증과 예외 파기를 재시작에도 적용한다", async (t) => {
  const { readFileSync } = await import("node:fs");
  const { nonce } = await import("../worker/private.ts");
  const dir = mkdtempDisposableSync(join(tmpdir(), "memorial-protected-"));
  const admin = nonce(),
    approver = nonce(),
    reportKey = nonce();
  const boot = (script: string) =>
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
        bindings: {
          ADMIN_TOKEN: admin,
          APPROVER_TOKEN: approver,
          REPORT_KEY: reportKey,
        },
        ratelimits: {
          READ_LIMITER: {
            namespace_id: "31",
            simple: { limit: 20, period: 60 },
          },
          WRITE_LIMITER: {
            namespace_id: "32",
            simple: { limit: 5, period: 60 },
          },
          REPORT_LIMITER: {
            namespace_id: "33",
            simple: { limit: 20, period: 60 },
          },
          ADMIN_LIMITER: {
            namespace_id: "34",
            simple: { limit: 30, period: 60 },
          },
        },
      }),
    );
  const migrations = ["0001_ribbons", "0002_extra", "0003_handwriting"]
    .map((name) =>
      readFileSync(
        new URL("../migrations/" + name + ".sql", import.meta.url),
        "utf8",
      ),
    )
    .join("\n");
  // A pre-protection database with synthetic fixtures, never a live export.
  let runtime = boot(`
    import {DurableObject} from "cloudflare:workers";
    export class MemorialRibbons extends DurableObject {
      fetch(){
        this.ctx.storage.sql.exec(${JSON.stringify(migrations)});
        this.ctx.storage.sql.exec("INSERT INTO handwriting VALUES(2,43,'#123456','1ABC')");
        this.ctx.storage.sql.exec("INSERT INTO extra VALUES(2,111,'#83cdf2','fixture')");
        return new Response(null,{status:201});
      }
    }
    export default{fetch(r,e){return e.RIBBONS.get(e.RIBBONS.idFromName("shore-v1")).fetch(r)}};
  `);
  t.after(async () => {
    try {
      await runtime.dispose();
    } finally {
      dir.remove();
    }
  });
  const root = "https://memorial.example/api/";
  assert.equal((await runtime.dispatchFetch(root + "ribbons")).status, 201);
  await runtime.dispose();
  const script = await bundleWorker();
  runtime = boot(script);
  const request = (path: string, body: unknown, token?: string) =>
    runtime.dispatchFetch(root + path, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        ...(token ? { Authorization: "Bearer " + token } : {}),
      },
      body: JSON.stringify(body),
    });
  const read = async (etag?: string) =>
    runtime.dispatchFetch(root + "ribbons?from=2&to=2", {
      headers: etag ? { "If-None-Match": etag } : {},
    });
  const position = { segment: 2, slot: 43, reason: "rights" };
  const before = await read();
  assert.equal(before.status, 200);
  const tag = before.headers.get("etag")!;
  const first = (await before.json()) as {
    ribbons: { ink?: string; message: string }[];
  };
  assert.equal(first.ribbons[0].ink, "1ABC");
  assert.equal(first.ribbons[1].message, "fixture");
  assert.equal((await read(tag)).status, 304);
  const submission = await request("reports", position);
  assert.equal(submission.status, 201);
  const ticket = (await submission.json()) as { receipt: string };
  assert.equal(
    (await request("admin", { ...position, action: "hide" }, admin)).status,
    200,
  );
  assert.equal((await read(tag)).status, 200);
  await runtime.dispose();
  runtime = boot(script);
  const after = await read();
  const answer = (await after.json()) as {
    ribbons: { ink?: string; hidden?: boolean }[];
    revision: number;
  };
  assert.equal(answer.ribbons[0].hidden, true);
  assert.equal(answer.ribbons[0].ink, undefined);
  assert.equal(answer.revision, 1);
  const status = await request("status", ticket);
  assert.deepEqual(await status.json(), {
    state: "hidden",
    reason: "rights",
    canAppeal: true,
  });
  const requestDelete = await request(
    "admin",
    { ...position, action: "propose" },
    admin,
  );
  assert.equal(requestDelete.status, 201);
  const proposal = (await requestDelete.json()) as { proposal: string };
  const approve = { action: "approve", ...position, ...proposal };
  assert.equal((await request("admin", approve, admin)).status, 404);
  assert.equal((await request("admin", approve, approver)).status, 200);
  await runtime.dispose();
  runtime = boot(script);
  assert.equal(
    (
      await request("ribbons", {
        ...position,
        color: "#83cdf2",
        message: "다른 글",
      })
    ).status,
    409,
  );
  assert.equal(
    (await request("admin", { ...position, action: "inspect" }, admin)).status,
    404,
  );
  assert.equal((await read(after.headers.get("etag")!)).status, 200);
  assert.deepEqual(await (await request("status", ticket)).json(), {
    state: "erased",
    reason: "rights",
    canAppeal: false,
  });
});
