import test from "node:test";
import assert from "node:assert/strict";
import {
  createTrial,
  trialModes,
  type TrialMode,
  type PhoneReport,
} from "../src/trial.ts";
import { Seasons } from "../src/season.ts";

test("세 날씨가 모두 완성된 후 같은 매듭 576장 사이를 왕복하며 긴 간격도 남긴다", () => {
  const weather = new Seasons();
  const events: string[] = [];
  const completed: PhoneReport[][] = [];
  const trial = createTrial({
    allWeather: true,
    phase: (mode, ready) => events.push(mode + (ready ? " 걷기" : " 준비")),
    finish: (last, reports) => {
      assert.equal(last, reports.at(-1));
      completed.push(reports);
    },
    fail: assert.fail,
  });
  assert.equal(trial.messages.size, 21 * 192);
  const fixture = [...trial.messages.values()];
  assert.equal(
    new Set(fixture.filter((r) => r.ink).map((r) => r.ink)).size,
    2016,
  );
  assert.equal(
    new Set(fixture.filter((r) => !r.ink).map((r) => r.message)).size,
    2016,
  );
  const start = trial.x;
  let now = 0,
    time = 0;
  const maxGust: Record<TrialMode, number> = { 5: 0, 6: 0, 7: 0 };
  for (let i = 0; i < 5000 && !completed.length; i++) {
    const mode = trial.mode;
    const w = weather.sample(time, time, mode, false);
    const gust = trial.gust;
    maxGust[mode] = Math.max(gust, maxGust[mode]);
    const force = mode === 5 ? 1.4 + gust : 0.33;
    trial.rendered(
      now,
      force,
      2,
      i > 150,
      370,
      801,
      576,
      w[5] + w[6],
      w[6],
      w[4],
    );
    const delta = i % 109 === 0 ? 272 : 20;
    now += delta;
    time += Math.min(0.1, delta * 0.001);
  }
  assert.deepEqual(events, [
    "6 준비",
    "6 걷기",
    "7 준비",
    "7 걷기",
    "5 준비",
    "5 걷기",
  ]);
  assert.equal(completed.length, 1);
  const reports = completed[0];
  assert.deepEqual(
    reports.map((r) => r.mode),
    trialModes,
  );
  assert.equal(trial.x, start);
  assert.equal(maxGust[6] + maxGust[7], 0);
  assert.ok(maxGust[5] > 0.54);
  for (const report of reports) {
    assert.ok(report.duration >= 18);
    assert.ok(report.fps === report.frames / report.duration);
    assert.equal(report.ties, 576);
    assert.equal(report.knotsPerMetre, 52);
    assert.equal(report.dense.length, 2);
    assert.ok(report.dense.every((n) => n > 0));
    assert.ok(report.denseP95 >= 20);
    assert.ok(report.over100 > 0);
    assert.equal(report.maxMs, 272);
    assert.equal(report.p95, 20);
    assert.equal(report.milestonesMs.length, 4);
    assert.ok(report.milestonesMs.every((v, i) => v >= 4500 * (i + 1)));
    if (report.mode !== 6) assert.ok(report.warmMs >= 1350);
  }
  assert.deepEqual(reports[0].tiers, ["저사양", "저사양 절전"]);
  assert.deepEqual(reports[1].tiers, ["저사양 절전"]);
  assert.ok(reports[2].wind > 1.94);
  trial.fail("already finished");
  assert.equal(completed.length, 1);
});

test("별밤에서 다른 날씨로 바뀌거나 중단되면 미완성 표본을 내보내지 않는다", () => {
  let failed = 0;
  const trial = createTrial({
    allWeather: true,
    finish: () => assert.fail(),
    fail: () => failed++,
  });
  for (let n = 0; n < 5; n++)
    trial.rendered(n * 18, 0.7, 1, false, 400, 810, 576, 1, 0, 0);
  trial.rendered(100, 0.7, 1, false, 400, 810, 576, 0.9, 0.1, 0);
  trial.fail("again");
  assert.equal(failed, 1);
});

test("느린 화면에서도 장면 전환 지연을 다음 왕복의 FPS와 따로 기록한다", () => {
  const completed: PhoneReport[] = [];
  const trial = createTrial({
    allWeather: true,
    finish: (_, r) => completed.push(...r),
    fail: assert.fail,
  });
  for (let n = 0; n < 100 && !completed.length; n++) {
    const m = trial.mode;
    trial.rendered(
      n * 5000,
      1.5,
      2,
      true,
      300,
      650,
      576,
      Number(m !== 5),
      Number(m === 7),
      Number(m === 5),
    );
  }
  assert.equal(completed.length, 3);
  for (const r of completed) {
    assert.equal(r.warmMaxMs, 5000);
    assert.equal(r.fps, 0.2);
    assert.deepEqual(r.dense, [1, 1]);
    assert.equal(r.over100, r.frames);
  }
});

test("세 바퀴의 아홉 왕복을 같은 자리로 돌아와 끝내며 회차별 지연을 따로 센다", () => {
  const weather = new Seasons();
  const finished: PhoneReport[][] = [];
  const starts: string[] = [];
  let round = 0;
  const trial = createTrial({
    allWeather: true,
    rounds: 3,
    phase(mode, ready, n) {
      round = n;
      if (ready) starts.push(n + "/" + mode);
    },
    finish(last, reports) {
      assert.equal(last, reports.at(-1));
      finished.push(reports);
    },
    fail: assert.fail,
  });
  const start = trial.x,
    first = trial.messages;
  let now = 0;
  for (let i = 0; i < 18000 && !finished.length; i++) {
    const w = weather.sample(now * 0.001, now * 0.001, trial.mode, false);
    trial.rendered(
      now,
      1.5 + trial.gust,
      2,
      round === 3,
      304,
      658,
      576,
      w[5] + w[6],
      w[6],
      w[4],
    );
    now += round === 1 ? 16 : round === 2 ? 32 : 125;
  }
  assert.equal(trial.x, start);
  assert.equal(trial.messages, first);
  assert.deepEqual(starts, [
    "1/6",
    "1/7",
    "1/5",
    "2/6",
    "2/7",
    "2/5",
    "3/6",
    "3/7",
    "3/5",
  ]);
  assert.equal(finished.length, 1);
  const rows = finished[0];
  assert.equal(rows.length, 9);
  assert.deepEqual(
    rows.map((r) => r.p95),
    [16, 16, 16, 32, 32, 32, 125, 125, 125],
  );
  assert.ok(
    rows.every(
      (r, i) =>
        r.duration >= 18 &&
        r.dense.every((x) => x > 0) &&
        r.milestonesMs.length === 4 &&
        r.over100 === (i < 6 ? 0 : r.frames),
    ),
  );
  assert.equal(new Set(rows.map((r) => r.milestonesMs)).size, 9);
  assert.ok(rows.slice(1).every((r) => r.warmMs >= 1350));
  assert.ok(rows.reduce((sum, r) => sum + r.duration, 0) >= 162);
});
test("반복 도중 가려진 화면은 앞 회차까지 포함해 완료 자료를 만들지 않는다", () => {
  let failed = 0,
    round = 1;
  const trial = createTrial({
    allWeather: true,
    rounds: 3,
    phase(_, __, n) {
      round = n;
    },
    finish: () => assert.fail(),
    fail: () => failed++,
  });
  for (let n = 0; n < 100; n++) {
    if (round === 2) trial.fail("hidden");
    trial.rendered(
      n * 5000,
      1.5,
      2,
      true,
      304,
      658,
      576,
      Number(trial.mode !== 5),
      Number(trial.mode === 7),
      Number(trial.mode === 5),
    );
  }
  assert.equal(round, 2);
  assert.equal(failed, 1);
});
