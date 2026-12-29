import assert from "node:assert/strict";
import test from "node:test";
import { sharedRibbons, type Ribbon } from "../src/shared.ts";

const a = { segment: 0, slot: 4, color: "#83cdf2", message: "오래 기억합니다" };
function setup(signal?: AbortSignal) {
  const queue: {
    path: string;
    send: (ribbons: Ribbon[], status?: number) => void;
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
          send: (ribbons, status = 200) =>
            resolve(Response.json({ ribbons }, { status })),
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
