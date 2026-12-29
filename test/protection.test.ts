import test, { type TestContext } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, mkdtempDisposableSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { DatabaseSync } from "node:sqlite";
import worker, { type ApiBindings } from "../worker/index.ts";
import { sqliteDatabase } from "../worker/local.ts";
import { Metrics } from "../worker/core.ts";
import { nonce } from "../worker/private.ts";
import {
  retention,
  reviewHint,
  cleanPrivateData,
} from "../worker/protection.ts";
import {
  recoverOffline,
  latestDecisions,
} from "../scripts/protection-restore.ts";

const host = "https://memorial.example/api/";
const address = { segment: 1, slot: 33 };
const color = "#84aaff";
const fixture = { ...address, color, ink: "1AFF___._-A" };
const report = { ...address, reason: "privacy" };
function setup(t: TestContext) {
  const sqlite = new DatabaseSync(":memory:");
  t.after(() => sqlite.close());
  for (const name of [
    "0001_ribbons",
    "0002_extra",
    "0003_handwriting",
    "0004_protection",
  ])
    sqlite.exec(
      readFileSync(
        new URL("../migrations/" + name + ".sql", import.meta.url),
        "utf8",
      ),
    );
  const { DB, ...keys } = {
    DB: sqliteDatabase(sqlite),
    ADMIN_TOKEN: nonce(),
    APPROVER_TOKEN: nonce(),
    REPORT_KEY: nonce(),
  };
  const env: ApiBindings = { DB, ...keys, metrics: new Metrics() };
  const post = (
    path: string,
    body: unknown,
    token?: string,
    extra: Record<string, string> = {},
  ) =>
    worker.fetch(
      new Request(host + path, {
        method: "POST",
        body: JSON.stringify(body),
        headers: {
          "Content-Type": "application/json",
          Origin: new URL(host).origin,
          ...(token ? { Authorization: "Bearer " + token } : {}),
          ...extra,
        },
      }),
      env,
    );
  const read = (tag?: string, from = 1, to = 1, e = env) =>
    worker.fetch(
      new Request(host + "ribbons?from=" + from + "&to=" + to, {
        headers: tag ? { "If-None-Match": tag } : {},
      }),
      e,
    );
  const admin = (
    action: string,
    params: Record<string, unknown> = {},
    token = keys.ADMIN_TOKEN,
  ) => post("admin", { action, ...params }, token);
  return { DB, keys, sqlite, post, read, admin, env };
}

test("changing publication status reserves the exact location, invalidates reads, and never leaks the body or original colour", async (t) => {
  const { read, post, admin, DB, env } = setup(t);
  const written = await post("ribbons", fixture);
  assert.equal(written.status, 201);
  const before = await read();
  const tag = before.headers.get("ETag")!;
  assert.equal((await before.json()).ribbons[0].ink, fixture.ink);
  assert.equal(
    (await post("ribbons", { ...fixture, segment: 20 })).status,
    201,
  );
  let bodies = 0;
  const all = DB.all;
  DB.all = (query, ...params) => {
    if (query.includes("FROM handwriting")) bodies++;
    return all(query, ...params);
  };
  const same = await read(tag);
  assert.equal(same.status, 304);
  assert.equal(same.headers.get("Cache-Control"), "no-store");
  assert.equal(await same.text(), "");
  assert.equal(bodies, 0);
  assert.equal((await read(tag, 0, 1)).status, 200);
  assert.equal((await admin("hide", report)).status, 200);
  const after = await read(tag);
  assert.equal(after.status, 200);
  assert.notEqual(after.headers.get("ETag"), tag);
  const { ribbons, revision } = await after.json();
  assert.deepEqual(ribbons, [
    { ...address, hidden: true, message: "비공개 리본", color: "#83cdf2" },
  ]);
  assert.equal(revision, 3);
  assert.equal(
    (await post("ribbons", { ...address, color, message: "다른 시험" })).status,
    409,
  );
  assert.equal((await admin("show", report)).status, 200);
  const restored = await (await read(after.headers.get("ETag")!)).json();
  assert.equal(restored.revision, 4);
  assert.equal(restored.ribbons[0].ink, fixture.ink);
  assert.equal(env.metrics?.read.notModified, 1);
});

test("담당자 설정 전에도 신고만 접수하고 원문은 자동으로 가리지 않는다", async (t) => {
  const { post, admin, env, read, keys } = setup(t);
  env.ADMIN_TOKEN = undefined;
  const text = { ...address, color, message: "시험 +82 61 000 0000" };
  assert.equal((await post("ribbons", text)).status, 201);
  const reportResult = await post("reports", report);
  assert.equal(reportResult.status, 201);
  const receipt = await reportResult.json();
  assert.equal((await (await post("status", receipt)).json()).state, "pending");
  assert.equal((await admin("hide", report)).status, 404);
  assert.deepEqual((await (await read()).json()).ribbons, [text]);

  env.ADMIN_TOKEN = keys.ADMIN_TOKEN;
  const { items } = await (await admin("flags")).json();
  assert.equal(items.length, 1);
  assert.equal(items[0].code, "privacy");
  assert.ok(!JSON.stringify(items).includes(text.message));
});

test("only a receipt holder sees status, private intake has no free text and an appeal requires another human decision", async (t) => {
  const { post, admin, env, DB } = setup(t);
  assert.equal((await post("reports", report)).status, 404);
  await post("ribbons", fixture);
  assert.equal(
    (await post("reports", { ...report, content: "extra" })).status,
    400,
  );
  assert.equal(
    (await post("reports", { ...report, reason: "unknown" })).status,
    400,
  );
  assert.equal(
    (
      await post("reports", report, undefined, {
        Origin: "https://elsewhere.example",
      })
    ).status,
    403,
  );
  assert.equal((await post("reports?reason=privacy", report)).status, 400);
  const entry = await post("reports", report);
  assert.equal(entry.status, 201);
  assert.equal(entry.headers.get("Cache-Control"), "no-store");
  const ticket = await entry.json();
  assert.match(ticket.receipt, /^[0-9a-f]{64}$/);
  const stored = JSON.stringify(DB.all("SELECT * FROM private_cases"));
  for (const item of [ticket.receipt, fixture.ink, report.reason])
    assert.ok(!stored.includes(item));
  assert.equal((await post("status", { receipt: nonce() })).status, 404);
  assert.deepEqual(await (await post("status", ticket)).json(), {
    state: "pending",
    reason: "privacy",
    canAppeal: false,
  });
  assert.equal((await post("appeals", ticket)).status, 409);
  const queue = await (await admin("queue")).json();
  assert.equal(queue.items.length, 1);
  assert.equal(queue.items[0].slot, address.slot);
  assert.equal(queue.items[0].reason, report.reason);
  assert.ok(!JSON.stringify(queue).includes(ticket.receipt));
  await admin("show", { ...report, reason: "other" });
  assert.deepEqual(await (await post("status", ticket)).json(), {
    state: "visible",
    reason: "other",
    canAppeal: true,
  });
  const appeal = await post("appeals", ticket);
  assert.equal(appeal.status, 200);
  assert.deepEqual(await appeal.json(), {
    state: "appealed",
    reason: "other",
    canAppeal: false,
  });
  assert.equal((await (await post("status", ticket)).json()).canAppeal, false);
  assert.equal(
    (await (await admin("queue")).json()).items[0].state,
    "appealed",
  );
  await admin("hide", report);
  assert.equal((await post("appeals", ticket)).status, 409);
  assert.deepEqual(await (await post("status", ticket)).json(), {
    state: "hidden",
    reason: "privacy",
    canAppeal: false,
  });
  env.REPORT_KEY = undefined;
  assert.equal((await post("reports", report)).status, 503);
  assert.equal((await post("status", ticket)).status, 503);
  assert.equal(cleanPrivateData(DB, Date.now() + retention + 1), false);
  assert.equal(DB.all("SELECT 1 FROM private_cases").length, 0);
  assert.equal(DB.all("SELECT 1 FROM review_audit").length, 0);
  assert.equal(DB.all("SELECT 1 FROM protection").length, 1);
});

test("the second role can only approve a distinct current proposal, never an ordinary delete or replacement", async (t) => {
  const { post, admin, env, sqlite, keys, read } = setup(t);
  const second = keys.APPROVER_TOKEN;
  await post("ribbons", fixture);
  assert.equal(
    (await post("admin", { action: "hide", ...report })).status,
    404,
  );
  assert.equal((await admin("queue", {}, second)).status, 404);
  assert.equal((await admin("propose", report)).status, 409);
  await admin("hide", report);
  assert.throws(() => sqlite.exec("DELETE FROM handwriting"), /append-only/);
  env.APPROVER_TOKEN = env.ADMIN_TOKEN;
  assert.equal((await admin("propose", report)).status, 409);
  env.APPROVER_TOKEN = second;
  const pending = await (await admin("propose", report)).json();
  assert.equal((await admin("approve", { ...report, ...pending })).status, 404);
  assert.equal(
    (await admin("approve", { ...report, ...pending, reason: "other" }, second))
      .status,
    409,
  );
  env.ADMIN_TOKEN = "rotated-" + keys.ADMIN_TOKEN;
  assert.equal(
    (await admin("approve", { ...report, ...pending }, second)).status,
    409,
  );
  env.ADMIN_TOKEN = keys.ADMIN_TOKEN;
  env.APPROVER_TOKEN = "rotated-" + second;
  assert.equal(
    (await admin("approve", { ...report, ...pending }, env.APPROVER_TOKEN))
      .status,
    409,
  );
  env.APPROVER_TOKEN = second;
  await admin("show", report);
  await admin("hide", report);
  assert.equal(
    (await admin("approve", { ...report, ...pending }, second)).status,
    409,
  );
  const decision = await (await admin("propose", report)).json();
  assert.equal(
    (await admin("approve", { ...report, ...decision }, second)).status,
    200,
  );
  assert.equal((await admin("show", report)).status, 404);
  assert.equal((await admin("inspect", report)).status, 404);
  assert.equal(sqlite.prepare("SELECT * FROM handwriting").get(), undefined);
  assert.equal((await post("ribbons", fixture)).status, 409);
  assert.equal(
    (await post("ribbons", { ...address, color, message: "거절" })).status,
    409,
  );
  assert.throws(() => sqlite.exec("DELETE FROM protection"), /permanent/);
  assert.throws(
    () =>
      sqlite.exec("INSERT OR REPLACE INTO protection VALUES(1,33,'hidden')"),
    /permanent/,
  );
  assert.equal((await (await read()).json()).ribbons[0].hidden, true);
});

test("a pre-decision offline backup cannot re-expose an erased drawing or hidden text, including omitted or stale checkpoints", async (t) => {
  const { post, admin, sqlite, read, env, keys } = setup(t);
  await post("ribbons", fixture);
  const other = {
    segment: 1,
    slot: 144,
    color: "#83cdf2",
    message: "가릴 시험",
  };
  const keep = { ...other, slot: 11, message: "보존할 시험" };
  await post("ribbons", other);
  await post("ribbons", keep);
  const dir = mkdtempDisposableSync(join(tmpdir(), "memorial-drill-"));
  t.after(() => dir.remove());
  const file = join(dir.path, "virtual.sqlite");
  sqlite.prepare("VACUUM INTO ?").run(file);
  const copy = new DatabaseSync(file);
  t.after(() => copy.close());
  const offline = sqliteDatabase(copy);
  await admin("hide", report);
  const pending = await (await admin("propose", report)).json();
  const decision = await admin(
    "approve",
    { ...report, ...pending },
    keys.APPROVER_TOKEN,
  );
  assert.equal(decision.status, 200);
  await admin("hide", { ...report, slot: other.slot });
  const ledger = await latestDecisions(
    async (cursor) => await (await admin("checkpoint", cursor)).json(),
  );
  const current = (await (await admin("status")).json()).revision;
  assert.throws(() => recoverOffline(offline, ledger, current + 1), /Stale/);
  assert.throws(
    () => recoverOffline(offline, { ...ledger, locations: [] }, current),
    /incomplete/,
  );
  const result = recoverOffline(offline, ledger, current);
  assert.ok(result.paused && result.revision > current);
  const replay = await read(undefined, 1, 1, { ...env, DB: offline });
  const recovered = await replay.json();
  assert.equal(recovered.ribbons.length, 3);
  assert.equal(recovered.ribbons[0].message, keep.message);
  assert.equal(recovered.ribbons[1].hidden, true);
  assert.equal(recovered.ribbons[2].hidden, true);
  assert.ok(!JSON.stringify(recovered).includes(fixture.ink));
  assert.ok(!JSON.stringify(recovered).includes(other.message));
  assert.equal(offline.all("SELECT 1 FROM handwriting").length, 0);
});

test("review clues, separate shared-address budgets, and a write hold never suppress reads or benign condolences", async (t) => {
  const { post, read, admin, env } = setup(t);
  assert.equal(reviewHint("기억하겠습니다"), "");
  assert.equal(reviewHint("연락 ０１０-００００-００００"), "privacy");
  assert.equal(reviewHint("찾아가서"), "threat");
  assert.equal(reviewHint("공식 모금"), "impersonation");
  assert.equal(reviewHint("하".repeat(13)), "spam");
  env.READ_LIMITER = { limit: async () => ({ success: false }) };
  const limited = await read();
  assert.equal(limited.status, 429);
  assert.equal(limited.headers.get("Retry-After"), "60");
  const text = { ...address, color, message: "연락 010-0000-0000" };
  assert.equal((await post("ribbons", text)).status, 201);
  const flags = await (await admin("flags")).json();
  assert.equal(flags.items[0].code, "privacy");
  assert.ok(!JSON.stringify(flags).includes(text.message));
  delete env.READ_LIMITER;
  assert.equal((await (await read()).json()).ribbons[0].message, text.message);
  await admin("pause", { reason: "other" });
  const paused = await post("ribbons", { ...fixture, slot: 35 });
  assert.equal(paused.status, 503);
  assert.equal((await paused.json()).error, "paused");
  assert.equal((await read()).status, 200);
  assert.equal((await post("reports", report)).status, 201);
  await admin("resume", { reason: "other" });
  assert.equal((await post("ribbons", { ...fixture, slot: 35 })).status, 201);
});

test("the challenge is scoped to suspicious writes, verified server-side, and never forwards inscription data", async (t) => {
  const { post, read, env } = setup(t);
  env.TURNSTILE_SECRET = nonce();
  env.TURNSTILE_SITE_KEY = "test";
  let suspicious = false,
    verified = false;
  env.CHALLENGE_LIMITER = { limit: async () => ({ success: !suspicious }) };
  t.mock.method(globalThis, "fetch", async (url: string, init: RequestInit) => {
    assert.equal(
      url,
      "https://challenges.cloudflare.com/turnstile/v0/siteverify",
    );
    assert.deepEqual(Array.from((init.body as URLSearchParams).keys()), [
      "secret",
      "response",
    ]);
    return Response.json({
      success: true,
      action: "ribbon",
      hostname: verified ? "memorial.example" : "elsewhere.example",
    });
  });
  assert.equal((await post("ribbons", { ...fixture, slot: 34 })).status, 201);
  suspicious = true;
  assert.equal((await read()).status, 200);
  const denied = await post("ribbons", fixture);
  assert.equal(denied.status, 403);
  assert.deepEqual(await denied.json(), {
    error: "challenge",
    siteKey: "test",
  });
  const send = () =>
    post("ribbons", fixture, undefined, { "X-Turnstile-Token": "sample" });
  assert.equal((await send()).status, 403);
  verified = true;
  assert.equal((await send()).status, 201);
});
