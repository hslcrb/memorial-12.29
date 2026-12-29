import assert from "node:assert/strict";
import test from "node:test";
import { CameraMotion } from "../src/camera-motion.ts";

const start = () => ({ x: 0, y: 1.63, z: 1.44 });
const close = (a: number, b: number) =>
  assert.ok(Math.abs(a - b) < 1e-8, `${a} ≠ ${b}`);

test("걸음과 시점 회전의 시작과 정지는 화면 주사율에 의존하지 않는다", () => {
  for (const fps of [20, 30, 60, 90, 120]) {
    const motion = new CameraMotion(0),
      p = start();
    motion.keys.add("arrowright").add("e");
    motion.advance(p, 1 / fps, false);
    assert.ok(p.x > 0 && p.x < 1.62 / fps);
    for (let i = 1; i < fps; i++) motion.advance(p, 1 / fps, false);
    close(p.x, 1.62 * (1 - 0.052 * (1 - Math.exp(-1 / 0.052))));
    close(motion.yaw, 1 - 0.018);
    const x = p.x;
    motion.keys.clear();
    motion.advance(p, 1 / fps, false);
    assert.ok(p.x > x && p.x < x + 1.62 / fps);
    for (let i = 1; i < fps; i++) motion.advance(p, 1 / fps, false);
    close(p.x, 1.62);
    close(p.y, 1.63);
    close(motion.yaw, 1);
  }
});

test("터치와 마우스의 짧은 입력도 남은 이동량을 버리거나 초과하지 않는다", () => {
  const motion = new CameraMotion(0),
    p = start();
  motion.look(0.05, 0.1);
  motion.look(0.04, 0.1);
  motion.pan(0.28, 0.06);
  motion.advance(p, 1 / 60, false);
  assert.ok(motion.yaw > 0 && motion.yaw < 0.09 && p.x > 0 && p.x < 0.28);
  motion.destination = { x: 1.405, z: 1.638 };
  for (let i = 0; i < 100; i++) {
    const x = p.x;
    motion.advance(p, [0.016, 0.028, 0.021, 0.065][i % 4], false);
    assert.ok(x <= p.x && p.x <= 1.405 + 1e-8);
  }
  close(motion.yaw, 0.09);
  close(motion.pitch, -0.025);
  close(p.x, 1.405);
  close(p.z, 1.638);
  assert.equal(motion.destination, null);
  motion.destination = { x: p.x + 0.001, z: p.z };
  for (let i = 0; i < 30; i++) motion.advance(p, 1 / 60, false);
  close(p.x, 1.406);
});

test("대각선과 같은 방향의 중복 입력에도 속도가 일정하고 움직임 줄이기는 즉시 멈춘다", () => {
  const motion = new CameraMotion(0),
    p = start();
  motion.keys.add("d").add("arrowright").add("w").add("arrowup");
  motion.advance(p, 0.1, true);
  close(Math.hypot(p.x, p.z - 1.44), 0.162);
  close(p.y, 1.63);
  motion.keys.clear();
  motion.look(0.4, 10);
  motion.pan(0.6, 0);
  const x = p.x;
  motion.advance(p, 0.02, true);
  close(motion.yaw, 0.4);
  close(motion.pitch, 1.12);
  close(p.x, x + 0.6);
  motion.advance(p, 0.02, true);
  close(p.x, x + 0.6);
});

test("철망 앞에서 더 밀고 있어도 움직이지 않으며 창을 떠났을 때 입력이 남지 않는다", () => {
  const motion = new CameraMotion(0),
    p = { ...start(), z: 0.62 };
  motion.keys.add("w");
  for (let i = 0; i < 120; i++) motion.advance(p, 1 / 60, false);
  close(p.y, 1.63);
  close(p.z, 0.62);
  motion.keys.clear();
  motion.keys.add("s");
  motion.advance(p, 1 / 60, false);
  assert.ok(p.z > 0.62);
  const z = p.z;
  motion.look(0.4, 0.1);
  motion.pan(0.6, 0);
  motion.destination = { x: 4, z: 2 };
  motion.stop();
  motion.advance(p, 1 / 20, false);
  close(motion.yaw, 0);
  close(p.x, 0);
  close(p.z, z);
  assert.equal(motion.destination, null);
});
