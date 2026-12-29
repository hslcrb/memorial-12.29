import type { Database, ApiBindings } from "../worker/index.ts";
import type { TestContext } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import worker from "../worker/index.ts";

const endpoint = "https://memorial.example/api/ribbons";
const ribbon = {
  segment: -2,
  slot: 0,
  color: "#83cdf2",
  message: "잊지 않겠습니다.",
};

function setup(t: TestContext) {
  const sqlite = new DatabaseSync(":memory:");
  t.after(() => sqlite.close());
  sqlite.exec(
    readFileSync(
      new URL("../migrations/0001_ribbons.sql", import.meta.url),
      "utf8",
    ),
  );

  sqlite.exec(
    readFileSync(
      new URL("../migrations/0002_extra.sql", import.meta.url),
      "utf8",
    ),
  );
  sqlite.exec(
    readFileSync(
      new URL("../migrations/0003_handwriting.sql", import.meta.url),
      "utf8",
    ),
  );
  // Exercise the migration and the Worker's actual SQL behind the D1 methods it uses.
  const DB: Database = {
    prepare(sql) {
      const statement = sqlite.prepare(sql);
      return {
        bind(...values) {
          return {
            async run() {
              return { success: true, meta: statement.run(...values) };
            },
            async all() {
              return { success: true, results: statement.all(...values) };
            },
          };
        },
      };
    },
  };
  const env: ApiBindings = { DB };
  const request = (
    suffix: string,
    options?: RequestInit & { duplex?: "half" },
  ) => worker.fetch(new Request(endpoint + suffix, options), env);
  const post = (body: unknown, headers: Record<string, string> = {}) =>
    request("", {
      method: "POST",
      headers: { "Content-Type": "application/json", ...headers },
      body: JSON.stringify(body),
    });
  return { request, post, sqlite, env };
}

test("빈 구간을 읽고 기존 리본과 새 리본에 쓴 글을 위치순으로 불러온다", async (t) => {
  const { request, post } = setup(t);
  const get = () => request("?from=-2&to=0");
  assert.deepEqual(await (await get()).json(), { ribbons: [] });
  const added = {
    segment: 0,
    slot: 47,
    color: "#ffeedd",
    message: "기억할게요 🤍",
  };
  for (const entry of [added, ribbon]) {
    const response = await post(entry);
    assert.equal(response.status, 201);
    assert.deepEqual(await response.json(), { ribbon: entry });
  }
  const response = await get();
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { ribbons: [ribbon, added] });
  assert.deepEqual(await (await request("?from=0&to=0")).json(), {
    ribbons: [added],
  });
});

test("같은 자리에 동시에 글을 남기면 하나만 기록하고 나머지는 409로 알린다", async (t) => {
  const { request, post } = setup(t);
  const entries = Array.from({ length: 12 }, (_, i) => ({
    ...ribbon,
    message: "기억합니다 " + i,
  }));
  const results = await Promise.all(entries.map((entry) => post(entry)));
  assert.equal(results.filter((r) => r.status === 201).length, 1);
  const winner = entries[results.findIndex((r) => r.status === 201)];
  for (const response of results.filter((r) => r.status !== 201)) {
    assert.equal(response.status, 409);
    assert.deepEqual(await response.json(), { error: "occupied" });
  }
  assert.deepEqual(await (await request("?from=-2&to=-2")).json(), {
    ribbons: [winner],
  });
});

test("데이터베이스에서도 수정, 삭제, 같은 자리의 교체를 막는다", async (t) => {
  const { sqlite, post } = setup(t);
  assert.equal((await post(ribbon)).status, 201);
  assert.throws(
    () => sqlite.exec("UPDATE ribbons SET message = '수정'"),
    /append-only/,
  );
  assert.throws(() => sqlite.exec("DELETE FROM ribbons"), /append-only/);
  sqlite.exec(
    "INSERT OR REPLACE INTO ribbons (segment, slot, color, message) VALUES (-2, 0, '#83cdf2', '교체')",
  );
  assert.equal(
    sqlite.prepare("SELECT message FROM ribbons").get()?.message,
    ribbon.message,
  );
});

test("구간 번호는 양 끝을 포함해 최대 21개까지 정수로 지정한다", async (t) => {
  const { request } = setup(t);
  for (const query of [
    "from=-1000000&to=-999980",
    "from=1000000&to=1000000",
    "from=-10&to=10",
  ]) {
    assert.equal((await request("?" + query)).status, 200, query);
  }
  for (const query of [
    "",
    "to=5",
    "from=5",
    "from=&to=0",
    "from=1&to=0",
    "from=-10&to=11",
    "from=-1000001&to=-1000000",
    "from=1000000&to=1000001",
    "from=0&to=0.5",
    "from=1e2&to=101",
    "from=0&from=1&to=1",
    "from=0&to=0&to=0",
  ]) {
    const response = await request("?" + query);
    assert.equal(response.status, 400, query);
    assert.deepEqual(await response.json(), { error: "invalid_range" });
  }
});

test("기존 리본은 하늘색만, 새 리본은 여섯 자리 색상값을 허용한다", async (t) => {
  const { post } = setup(t);
  for (const invalid of [
    null,
    {},
    [],
    { ...ribbon, segment: "-2" },
    { ...ribbon, segment: -1000001 },
    { ...ribbon, segment: 1000001 },
    { ...ribbon, segment: 0.1 },
    { ...ribbon, slot: null },
    { ...ribbon, slot: "0" },
    { ...ribbon, slot: -1 },
    { ...ribbon, slot: 192 },
    { ...ribbon, slot: 96, color: "#ffffff" },
    { ...ribbon, slot: 48, color: "#ffffff" },
    { ...ribbon, slot: 0.5 },
    { ...ribbon, slot: 31, color: "#ffffff" },
    { ...ribbon, slot: 32, color: "white" },
    { ...ribbon, slot: 32, color: "#fff" },
    { ...ribbon, slot: 32, color: "#00000z" },
    { ...ribbon, color: ["#83cdf2"] },
  ]) {
    const response = await post(invalid);
    assert.equal(response.status, 400, JSON.stringify(invalid));
    assert.deepEqual(await response.json(), { error: "invalid_ribbon" });
  }
  for (const entry of [
    { ...ribbon, segment: -1000000, slot: 31, color: "#83CDF2" },
    { ...ribbon, segment: 1000000, slot: 32, color: "#FF00AB" },
    { ...ribbon, segment: 2, slot: 95, color: "#83cdf2" },
  ]) {
    const response = await post(entry);
    assert.equal(response.status, 201);
    assert.deepEqual((await response.json()).ribbon, {
      ...entry,
      color: entry.color.toLowerCase(),
    });
  }
});

test("공백을 정리하고 유니코드 코드 포인트 단위로 80자까지 보관한다", async (t) => {
  const { post } = setup(t);
  for (const message of [
    "",
    "  ",
    null,
    123,
    "\u3164",
    "\u200d\ufe0f",
    "\ud800",
    "🤍".repeat(81),
    "기억\u0000합니다",
    "기억\n합니다",
    "기억\u202e합니다",
    "기억\u2028합니다",
    "https://example.org",
    "WWW.example.net",
    "광고 example.com/경로",
    "ｈｔｔｐ：／／example.org",
  ]) {
    const response = await post({ ...ribbon, message });
    assert.equal(response.status, 400, JSON.stringify(message));
    assert.deepEqual(await response.json(), { error: "invalid_message" });
  }
  const message = "🤍".repeat(80);
  const response = await post({ ...ribbon, message: "  " + message + "  " });
  assert.equal(response.status, 201);
  assert.equal((await response.json()).ribbon.message, message);
  const text = "12.29 · '기억하겠습니다' 🕊️";
  assert.equal((await post({ ...ribbon, slot: 1, message: text })).status, 201);
});

test("잘못된 JSON과 UTF-8, 다른 콘텐츠 유형 및 2 KiB 초과 스트림을 거절한다", async (t) => {
  const { request } = setup(t);
  const raw = (body: BodyInit, headers = {}) =>
    request("", {
      method: "POST",
      headers: {
        "Content-Type": "application/json; charset=utf-8",
        ...headers,
      },
      body,
      duplex: "half",
    });
  assert.equal((await raw("{}", { "Content-Type": "text/plain" })).status, 415);
  assert.equal((await raw('{"message":')).status, 400);
  const encoded = new TextEncoder().encode(JSON.stringify(ribbon));
  const malformed = encoded.slice();
  malformed[encoded.length - 3] = 0xff;
  assert.equal((await raw(malformed)).status, 400);
  assert.equal((await raw(encoded, { "Content-Length": "2049" })).status, 413);
  const stream = new ReadableStream({
    start(controller) {
      controller.enqueue(encoded);
      controller.enqueue(new Uint8Array(2049 - encoded.length).fill(32));
      controller.close();
    },
  });
  assert.equal((await raw(stream)).status, 413);
  assert.equal(
    (await raw(JSON.stringify(ribbon) + " ".repeat(2048 - encoded.length)))
      .status,
    201,
  );
});

test("정적 파일은 ASSETS에 넘기고 리본 API에서는 조회와 등록만 받는다", async (t) => {
  const { request, post, env } = setup(t);
  env.ASSETS = { fetch: (req) => new Response(new URL(req.url).pathname) };
  const asset = await worker.fetch(
    new Request("https://memorial.example/coast.glb"),
    env,
  );
  assert.equal(await asset.text(), "/coast.glb");
  for (const method of ["PUT", "PATCH", "DELETE", "OPTIONS"]) {
    const response = await request("", { method });
    assert.equal(response.status, 405);
    assert.equal(response.headers.get("Allow"), "GET, POST");
  }
  for (const headers of [
    { Origin: "https://other.example" },
    { Origin: "null" },
    { "Sec-Fetch-Site": "cross-site" },
  ] as Record<string, string>[]) {
    assert.equal((await post(ribbon, headers)).status, 403);
    assert.equal((await request("?from=0&to=0", { headers })).status, 403);
  }
  const response = await post(ribbon, {
    Origin: new URL(endpoint).origin,
    "Sec-Fetch-Site": "same-origin",
  });
  assert.equal(response.status, 201);
  assert.equal(response.headers.get("Cache-Control"), "no-store");
  assert.equal(response.headers.get("Access-Control-Allow-Origin"), null);
});

test("등록 요청에만 Cloudflare 주소를 사용해 횟수를 제한하고 거절된 글을 저장하지 않는다", async (t) => {
  const { env, post, request } = setup(t);
  const calls: { key: string }[] = [];
  env.WRITE_LIMITER = {
    async limit(options) {
      calls.push(options);
      return { success: calls.length > 1 };
    },
  };
  const headers = {
    "CF-Connecting-IP": "192.0.2.10",
    "X-Forwarded-For": "192.0.2.11",
  };
  const denied = await post(ribbon, headers);
  assert.equal(denied.status, 429);
  assert.deepEqual(await denied.json(), { error: "rate_limited" });
  assert.deepEqual(await (await request("?from=-2&to=-2")).json(), {
    ribbons: [],
  });
  const allowed = await post(ribbon, headers);
  assert.equal(allowed.status, 201);
  assert.deepEqual(await allowed.json(), { ribbon });
  assert.deepEqual(calls, [{ key: "192.0.2.10" }, { key: "192.0.2.10" }]);
});

test("저장소나 횟수 제한 서비스가 실패하면 상세 정보 없이 503으로 응답한다", async (t) => {
  const { env, post, request } = setup(t);
  const fail = () => {
    throw new Error("private SQL 192.0.2.10 " + ribbon.message);
  };
  env.WRITE_LIMITER = { limit: fail };
  const failedLimit = await post(ribbon);
  delete env.WRITE_LIMITER;
  env.DB = { prepare: fail };
  const read = () => request("?from=0&to=0");
  const failedRead = await read();
  const failedWrite = await post(ribbon);
  const failure = async () => ({ success: false, error: "private data" });
  env.DB = {
    prepare: () => ({ bind: () => ({ run: failure, all: failure }) }),
  };
  for (const response of [
    failedLimit,
    failedRead,
    failedWrite,
    await read(),
    await post(ribbon),
  ]) {
    assert.equal(response.status, 503);
    assert.deepEqual(await response.json(), { error: "unavailable" });
  }
});

test("96번 이후에도 원래 리본과 같은 글 보존 규칙을 적용하고 한 목록으로 읽는다", async (t) => {
  const { request, post, sqlite } = setup(t);
  const first = { ...ribbon, slot: 96 };
  const last = { ...ribbon, slot: 191 };
  for (const item of [last, ribbon, first])
    assert.equal((await post(item)).status, 201);
  assert.equal((await post({ ...last, message: "교체" })).status, 409);
  assert.throws(
    () => sqlite.exec("UPDATE extra SET message = '수정'"),
    /append-only/,
  );
  assert.throws(() => sqlite.exec("DELETE FROM extra"), /append-only/);
  sqlite.exec(
    "INSERT OR REPLACE INTO extra VALUES (-2, 96, '#83cdf2', '교체')",
  );
  assert.throws(
    () => sqlite.exec("INSERT INTO extra VALUES (-2, 95, '#83cdf2', '중복')"),
    /CHECK/,
  );
  assert.throws(
    () => sqlite.exec("INSERT INTO extra VALUES (-2, 97, '#ffffff', '색')"),
    /CHECK/,
  );
  assert.deepEqual((await (await request("?from=-2&to=0")).json()).ribbons, [
    ribbon,
    first,
    last,
  ]);
});

test("손글씨와 타이핑은 원래 매듭과 추가 영역에서 한 자리를 공유한다", async (t) => {
  const { post, request, sqlite } = setup(t);
  for (const slot of [0, 32, 96, 191]) {
    const pen = { segment: -2, slot, color: "#83cdf2", ink: "1AFF___._-A" };
    assert.equal((await post(pen)).status, 201);
    assert.equal((await post({ ...ribbon, slot })).status, 409);
    assert.equal((await post({ ...pen, ink: "0ABC" })).status, 409);
    assert.equal((await post({ ...ribbon, slot, segment: 3 })).status, 201);
    assert.equal((await post({ ...pen, segment: 3 })).status, 409);
  }
  assert.throws(() => sqlite.exec("DELETE FROM handwriting"), /append-only/);
  assert.throws(
    () => sqlite.exec("UPDATE handwriting SET ink='0AAA'"),
    /append-only/,
  );
  assert.throws(() => sqlite.exec("DELETE FROM ribbons"), /append-only/);
  const list = await (await request("?from=-2&to=-2")).json();
  assert.deepEqual(
    list.ribbons.map((r: { slot: number }) => r.slot),
    [0, 32, 96, 191],
  );
  for (const r of list.ribbons) assert.equal(r.ink, "1AFF___._-A");
});
test("좌표가 아닌 이미지나 코드, 빈 획, 무제한 점과 혼합 본문은 거부한다", async (t) => {
  const { post } = setup(t);
  const pen = { segment: 0, slot: 17, color: "#83cdf2" };
  for (const ink of [
    null,
    [],
    123,
    "0",
    "2ABC",
    "0a",
    "0a.a",
    "1abc..def",
    "1abc.",
    "1abc*de",
    "0<svg>",
    "0" + "abc".repeat(1501),
    "1" + Array(129).fill("xyz").join("."),
  ])
    assert.equal((await post({ ...pen, ink })).status, 400);
  assert.equal(
    (await post({ ...pen, ink: "1ABC", message: "글" })).status,
    400,
  );
  assert.equal(
    (await post({ ...pen, ink: "0" + "abc".repeat(1500) })).status,
    201,
  );
});
