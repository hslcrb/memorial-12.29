import assert from "node:assert/strict";
import test from "node:test";
import { sharedRibbons, type Ribbon } from "../src/shared.ts";

const a = { segment: 0, slot: 4, color: "#83cdf2", message: "오래 기억합니다" };
function setup(signal?: AbortSignal) {
  const queue: {
    path: string;
    send: (ribbons: Ribbon[], status?: number, revision?: number) => void;
  }[] = [];
  const events: string[] = [];
  const messages = new Map<string, Ribbon>();
  let active = true;
  const shared = sharedRibbons({
    messages,
    signal,
    active: () => active,
    refresh: () => events.push("refresh"),
    failed: () => events.push("failed"),
    request: (path) =>
      new Promise((resolve) =>
        queue.push({
          path,
          send: (ribbons, status = 200, revision) =>
            resolve(Response.json({ ribbons, revision }, { status })),
        }),
      ),
  });
  return {
    shared,
    messages,
    events,
    queue,
    setActive: (v: boolean) => (active = v),
  };
}

test("이동 경로 대신 묶인 철망 범위만 읽고, 머무는 동안에는 가까운 글만 확인한다", async () => {
  const { shared, queue, events } = setup();
  shared.move(0);
  const first = shared.poll();
  for (const section of [1, 2, 1, 0, -1, -2]) shared.move(section);
  assert.equal(queue.length, 1);
  assert.equal(queue[0].path, "/api/ribbons?from=-10&to=10");
  queue[0].send([]);
  await first;
  assert.equal(shared.loaded.size, 21);
  const next = shared.poll();
  assert.equal(queue[1].path, "/api/ribbons?from=-4&to=4");
  queue[1].send([a]);
  await next;
  const last = shared.poll();
  queue[2].send([a]);
  await last;
  assert.deepEqual(events, ["refresh"]);
});

test("늦은 응답이 도착하면 가장 최근 범위만 이어 읽고 멀리 떠난 글은 비운다", async () => {
  const { shared, queue, messages } = setup();
  shared.move(0);
  const first = shared.poll();
  shared.move(3);
  shared.move(7);
  shared.move(17);
  assert.equal(queue.length, 1);
  queue[0].send([a]);
  await first;
  assert.equal(queue[1].path, "/api/ribbons?from=6&to=26");
  const next = shared.poll();
  queue[1].send([{ ...a, segment: 16 }]);
  await next;
  assert.equal(messages.has("0:4"), false);
  assert.equal(messages.has("16:4"), true);
  assert.ok(!shared.loaded.has(0));
});

test("숨겨진 탭은 조회를 쉬고 실패한 구간은 다음번에 넓게 다시 읽는다", async () => {
  const { shared, queue, setActive, events } = setup();
  setActive(false);
  shared.move(999990);
  await shared.poll();
  assert.equal(queue.length, 0);
  setActive(true);
  const first = shared.poll();
  assert.equal(queue[0].path, "/api/ribbons?from=999980&to=1000000");
  queue[0].send([], 503);
  await first;
  assert.deepEqual(events, ["failed"]);
  const second = shared.poll();
  assert.equal(queue[1].path, queue[0].path);
  queue[1].send([]);
  await second;
  assert.ok(shared.loaded.has(999990));
});

test("글을 쓰기 전 시작한 응답이 경합 후 새로 읽은 글을 지우지 않는다", async () => {
  const { shared, messages, queue, events } = setup();
  shared.move(0);
  const first = shared.poll();
  const conflict = shared.reload();
  queue[1].send([a]);
  await conflict;
  queue[0].send([]);
  await first;
  assert.deepEqual(messages.get("0:4"), a);
  assert.deepEqual(events, ["refresh"]);
});

test("돌아선 화면에서 늦게 도착한 조회는 글과 DOM을 갱신하지 않는다", async () => {
  const controller = new AbortController();
  const { shared, messages, queue, events } = setup(controller.signal);
  shared.move(0);
  const pending = shared.poll();
  controller.abort();
  queue[0].send([a]);
  await pending;
  shared.move(7);
  assert.equal(queue.length, 1);
  assert.equal(messages.size, 0);
  assert.equal(shared.loaded.size, 0);
  assert.deepEqual(events, []);
});

test("구간 번호가 늦은 답과 등록 응답에서 비공개 글을 되살리지 않는다", async () => {
  const pending: ((r: Response) => void)[] = [];
  const messages = new Map<string, Ribbon>();
  const send = (r: Ribbon, revision: number) =>
    Response.json({ revision, ribbons: [r] });
  const shared = sharedRibbons({
    messages,
    active: () => true,
    refresh() {},
    failed() {},
    request: () => new Promise((resolve) => pending.push(resolve)),
  });
  shared.move(0);
  const first = shared.poll();
  const body = { ...a, ink: "1AAA" };
  pending.shift()!(send(body, 1));
  await first;
  assert.equal(messages.get("0:4")?.ink, body.ink);
  const old = shared.poll(),
    fresh = shared.reload();
  pending[1](send({ ...body, hidden: true }, 2));
  await fresh;
  pending[0](send(body, 1));
  await old;
  assert.equal(shared.register(body, 1), false);
  const hidden = messages.get("0:4")!;
  assert.deepEqual(hidden, {
    segment: 0,
    slot: 4,
    message: "비공개 리본",
    color: a.color,
    hidden: true,
  });
  const restored = shared.reload();
  pending[2](send(body, 3));
  await restored;
  assert.deepEqual(messages.get("0:4"), body);
});

test("같은 범위의 ETag만 재사용하고 복귀 직후 다시 확인한다", async () => {
  const requests: string[] = [];
  const messages = new Map<string, Ribbon>();
  const shared = sharedRibbons({
    messages,
    active: () => true,
    refresh() {},
    failed() {},
    request: async (url, opts) => {
      const t = new Headers(opts.headers).get("If-None-Match") ?? "";
      requests.push(t);
      return t
        ? new Response(null, { status: 304 })
        : Response.json(
            { revision: 1, ribbons: [a] },
            { headers: { etag: '"' + url + '"' } },
          );
    },
  });
  shared.move(0);
  await shared.poll();
  await shared.poll();
  await shared.poll();
  shared.resume();
  await shared.poll();
  assert.deepEqual(requests, [
    "",
    "",
    '"/api/ribbons?from=-4&to=4"',
    '"/api/ribbons?from=-10&to=10"',
  ]);
  assert.equal(messages.get("0:4")?.message, a.message);
});

test("오프라인일 때 자리를 열어 주지 않고 다음 조회에서 복구한다", async () => {
  let ok = true;
  const messages = new Map<string, Ribbon>();
  const shared = sharedRibbons({
    messages,
    active: () => true,
    refresh() {},
    failed() {},
    request: async () =>
      ok
        ? Response.json({ revision: 1, ribbons: [a] })
        : Response.json({}, { status: 503 }),
  });
  shared.move(0);
  await shared.poll();
  ok = false;
  await shared.poll();
  assert.equal(messages.size, 0);
  assert.ok(!shared.loaded.has(0));
  ok = true;
  await shared.poll();
  assert.equal(messages.size, 1);
  assert.ok(shared.loaded.has(0));
});

test("변화가 없을 때 대기 시간을 흩어 놓고 429 대기 시간을 지킨다", async () => {
  const { nextInterval } = await import("../src/shared.ts");
  assert.deepEqual(
    [0, 1, 2, 10].map((n) => nextInterval(n, 0, 0, 1)),
    [10000, 20000, 30000, 30000],
  );
  assert.equal(nextInterval(2, 0, 0, 0), 27000);
  assert.equal(nextInterval(0, 2, 58, 0), 58000);
  assert.equal(nextInterval(0, 7, 0, 1), 120000);
});

test("등록 전에 보낸 조건부 요청의 304가 뒤늦게 와도 새 글과 가림은 남는다", async () => {
  const pending: ((r: Response) => void)[] = [];
  const sent: (string | null)[] = [];
  const messages = new Map<string, Ribbon>();
  let errors = 0;
  const shared = sharedRibbons({
    messages,
    active: () => true,
    refresh() {},
    failed() {
      errors++;
    },
    request: (_, init) => {
      sent.push(new Headers(init.headers).get("If-None-Match"));
      return new Promise((resolve) => pending.push(resolve));
    },
  });
  const snapshot = (revision: number, ribbons: Ribbon[]) =>
    Response.json(
      { revision, ribbons },
      { headers: { etag: '"' + revision + '"' } },
    );
  shared.move(0);
  const initial = shared.poll();
  pending.shift()!(snapshot(1, [a]));
  await initial;
  const near = shared.poll();
  pending.shift()!(snapshot(1, [a]));
  await near;
  const earlier = shared.poll();
  assert.equal(sent.at(-1), '"1"');
  const b = { ...a, slot: 5, message: "가상 문구 둘" };
  assert.ok(shared.register(b, 2));
  const fresh = shared.reload(0);
  pending[1](snapshot(3, [{ ...a, hidden: true }, b]));
  await fresh;
  pending[0](new Response(null, { status: 304 }));
  await earlier;
  assert.equal(errors, 0);
  assert.equal(messages.get("0:4")?.hidden, true);
  assert.deepEqual(messages.get("0:5"), b);
  assert.ok(shared.loaded.has(0));
  const next = shared.poll();
  assert.equal(sent.at(-1), '"3"');
  pending[2](new Response(null, { status: 304 }));
  await next;
});

test("탭을 숨기면 공개 내용부터 내리고 복귀 시 늦은 조회를 기다리지 않고 다시 확인한다", async () => {
  let active = true;
  const pending: ((r: Response) => void)[] = [];
  const tags: (string | null)[] = [];
  const messages = new Map<string, Ribbon>();
  const drawing = { ...a, slot: 5, message: "손글씨", ink: "1ABC" };
  const reserved = { ...a, slot: 6, hidden: true };
  let refreshes = 0;
  const shared = sharedRibbons({
    messages,
    active: () => active,
    refresh: () => refreshes++,
    failed: () => assert.fail("이전 탭의 응답으로 오류를 표시했다"),
    request: (_, init) => {
      tags.push(new Headers(init.headers).get("If-None-Match"));
      return new Promise((resolve) => pending.push(resolve));
    },
  });
  const initial = () =>
    Response.json(
      { revision: 3, ribbons: [a, drawing, reserved] },
      { headers: { etag: '"initial"' } },
    );
  shared.move(0);
  const first = shared.poll();
  pending.shift()!(initial());
  await first;
  const delayed = shared.poll();
  active = false;
  shared.resume();
  assert.equal(refreshes, 2);
  assert.equal(shared.loaded.size, 0);
  assert.deepEqual([...messages.keys()], ["0:6"]);
  assert.ok(messages.get("0:6")?.hidden);
  assert.equal(shared.register(drawing, 3), false);
  await assert.rejects(shared.reload(0));
  assert.equal(pending.length, 1);

  active = true;
  shared.resume();
  const returning = shared.poll();
  assert.equal(pending.length, 2);
  assert.equal(tags.at(-1), null);
  assert.equal(shared.loaded.size, 0);
  assert.equal(shared.register(a, 3), false);
  pending[1](
    Response.json({
      revision: 4,
      ribbons: [a, { ...drawing, hidden: true }, reserved],
    }),
  );
  await returning;
  assert.ok(shared.loaded.has(0));
  assert.deepEqual(messages.get("0:4"), a);
  assert.ok(messages.get("0:5")?.hidden);
  pending[0](initial());
  await delayed;
  assert.equal(refreshes, 3);
  assert.equal(pending.length, 2);
  assert.equal(messages.get("0:5")?.ink, undefined);
  assert.equal(shared.register(drawing, 3), false);
});

test("옆자리 등록과 조회의 변경 번호가 같아도 더 최근의 공개 결정을 반영한다", async () => {
  const messages = new Map<string, Ribbon>();
  const b = { ...a, slot: 5, message: "먼저 도착한 등록 응답" };
  const tags: (string | null)[] = [];
  const shared = sharedRibbons({
    messages,
    active: () => true,
    refresh() {},
    failed: () => assert.fail("조회 실패"),
    request: async (_, init) => {
      tags.push(new Headers(init.headers).get("If-None-Match"));
      if (tags.length === 1)
        return Response.json({
          revision: 1,
          ribbons: [{ ...a, hidden: true }],
        });
      if (tags.length === 2)
        return Response.json(
          { revision: 3, ribbons: [a, b] },
          { headers: { etag: '"3"' } },
        );
      return new Response(null, { status: 304 });
    },
  });
  shared.move(0);
  await shared.poll();
  assert.ok(messages.get("0:4")?.hidden);
  assert.equal(shared.register(a, 2), false);
  assert.ok(shared.register(b, 3));
  await shared.reload(0);
  assert.deepEqual(messages.get("0:4"), a);
  assert.deepEqual(messages.get("0:5"), b);
  await shared.poll();
  assert.equal(tags.at(-1), '"3"');
  assert.deepEqual(messages.get("0:4"), a);
});

test("옆자리의 더 새 등록이 지연된 비공개 결정을 막지 않으며 같은 번호로 공개하지 않는다", async () => {
  const { shared, messages, queue } = setup();
  shared.move(0);
  const first = shared.poll();
  queue[0].send([a]);
  await first;
  const delayed = shared.poll();
  const b = { ...a, slot: 5, message: "옆 매듭" };
  assert.ok(shared.register(b, 3));
  queue[1].send([{ ...a, hidden: true }], 200, 2);
  await delayed;
  assert.ok(messages.get("0:4")?.hidden);
  assert.deepEqual(messages.get("0:5"), b);
  const same = shared.reload(0);
  queue[2].send([a], 200, 2);
  await same;
  assert.ok(messages.get("0:4")?.hidden);
  assert.equal(shared.register(a, 2), false);
});
