import test from "node:test";
import assert from "node:assert/strict";
import { displayBudget, pixelRatio } from "../src/display-budget.ts";
import { createTrial, type PhoneReport } from "../src/trial.ts";

test("작은 기기에서는 첫 장부터 낮은 설정을 쓰고 짧은 정체에는 크기를 바꾸지 않는다", () => {
  assert.equal(displayBudget(false, 2, 2).level, 0);
  assert.equal(displayBudget(true, 8, 2).level, 2);
  assert.equal(displayBudget(true, 4, undefined).level, 2);
  assert.equal(displayBudget(true).level, 1);
  const screen = displayBudget(true, 8, 8);
  assert.equal(screen.update(0.1), false);
  for (let i = 0; i < 20; i++) screen.update(1 / 60);
  for (let i = 0; i < 17; i++) assert.equal(screen.update(0.05), false);
  assert.equal(screen.update(0.05), true);
  assert.equal(screen.level, 2);
  for (let i = 0; i < 7; i++) assert.equal(screen.update(0.1), false);
  assert.equal(screen.update(0.1), true);
  assert.equal(screen.pressure, true);
  for (let i = 0; i < 209; i++) assert.equal(screen.update(1 / 60), false);
  assert.equal(screen.update(1 / 60), true);
  assert.equal(screen.pressure, false);
  for (let i = 0; i < 210; i++) screen.update(0.016);
  assert.equal(screen.level, 1);
});
test("가로·세로 전환과 높은 배율에서도 그리는 화소 수가 한도를 넘지 않는다", () => {
  for (const [w, h] of [
    [390, 844],
    [844, 390],
    [1280, 1024],
    [320, 568],
    [0, 0],
  ]) {
    for (const pressure of [true, false]) {
      const scale = pixelRatio(2, pressure, w, h, 3);
      assert.ok(Number.isFinite(scale) && scale > 0 && scale <= 0.95);
      assert.ok(scale * scale * w * h <= (pressure ? 210000 : 315000) + 0.1);
    }
  }
});
test("시간이 불규칙한 단말도 밀집 구간과 반환점을 건너뛰지 않고 대기 시간을 포함한다", () => {
  let report: PhoneReport | undefined,
    failures = 0;
  const trial = createTrial({
    finish: (r) => (report = r),
    fail: () => failures++,
  });
  let t = 0;
  const positions: number[] = [];
  for (let n = 0; n < 64 && !report; n++) {
    positions.push(trial.x);
    trial.rendered(t, 1.4 + trial.gust, 2, false, 370, 801, 576);
    t += n % 3 === 0 ? 5800 : 25;
  }
  assert.ok(report);
  assert.equal(failures, 0);
  assert.ok(report.duration >= 18);
  assert.equal(report.p95, 5800);
  assert.ok(report.dense.every((n) => n > 0));
  assert.ok(report.wind > 1.9);
  assert.ok(
    Math.abs(Math.max(...positions) - Math.min(...positions) - 14.58) < 1e-6,
  );
  assert.equal(positions.at(-1), positions[0]);
});
test("모든 매듭을 검사하지 못한 실행은 성공으로 표시하지 않는다", () => {
  let failures = 0;
  const trial = createTrial({
    finish: () => assert.fail(),
    fail: () => failures++,
  });
  for (let i = 0; i < 20; i++)
    trial.rendered(i * 4500, 1.4, 2, false, 370, 801, i === 5 ? 575 : 576);
  assert.equal(failures, 1);
});
