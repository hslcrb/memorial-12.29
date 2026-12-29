import { anchors, CAPACITY, key, SKY } from "./slots.ts";
import type { Ribbon } from "./shared.ts";

export type PhoneReport = {
  duration: number;
  frames: number;
  fps: number;
  p50: number;
  p95: number;
  over50: number;
  tiers: string[];
  width: number;
  height: number;
  ties: number;
  dense: [number, number];
  wind: number;
};
export type TrialObserver = {
  finish: (result: PhoneReport) => void;
  fail: (message: string) => void;
};

// No read of live entries, no writer, no reporting endpoint. Only the optional
// /development/phone/ route imports this fixture and the timed walk.
export function createTrial(observer: TrialObserver) {
  const line = Array.from({ length: 21 }, (_, i) => i - 10)
    .flatMap(anchors)
    .sort((a, b) => a.x - b.x);
  let count = 0,
    center = 0;
  const messages = new Map<string, Ribbon>();
  for (let i = 0, j = 0; i < line.length; i++) {
    const spot = line[i];
    while (j < line.length && line[j].x - spot.x <= 1) j++;
    if (j - i > count) {
      count = j - i;
      center = spot.x + 0.5;
    }
    const { segment, slot } = spot;
    messages.set(key(spot), {
      segment,
      slot,
      color: SKY,
      message: "기억",
      ...(slot % 2 ? { ink: "1AFF___.AAABBB" } : {}),
    });
  }
  const start = center - 7.29,
    legMs = 4500;
  const gaps: number[] = [],
    tiers: string[] = [],
    dense: [number, number] = [0, 0];
  let warm = 0,
    first = -1,
    last = -1,
    progress = 0,
    wind = 0,
    ties = Infinity,
    done = false;
  function fail(reason: string) {
    if (done) return;
    done = true;
    observer.fail(reason);
  }
  return {
    messages,
    get gust() {
      return progress <= 2
        ? 0
        : 0.55 * Math.sin((progress - 2) * 1.5 * Math.PI) ** 2;
    },
    get x() {
      return start + 7.29 * (2 - Math.abs(progress - 2));
    },
    fail,
    // Only call after the actual draw. The first warmed frame starts
    // the clock. A missed refresh stays in the measured interval.
    rendered(
      now: number,
      force: number,
      level: number,
      pressure: boolean,
      width: number,
      height: number,
      occupied: number,
    ) {
      if (done) return;
      if (first < 0) {
        if (++warm < 3 || force < 1.2) return;
        first = last = now;
        return;
      }
      const delta = now - last;
      if (delta <= 0) return;
      gaps.push(delta);
      const tier =
        level === 0
          ? "기본"
          : level === 1
            ? "모바일"
            : pressure
              ? "저사양 절전"
              : "저사양";
      if (tier !== tiers.at(-1)) tiers.push(tier);
      ties = Math.min(ties, occupied);
      last = now;
      wind = Math.max(wind, force);
      if (Math.abs(this.x - center) <= 0.5) dense[progress < 2 ? 0 : 1]++;
      if (progress < 4) {
        // Every quarter ends on a mandatory draw (both crossings, the
        // turn, and the return). On slow hardware extend the test instead
        // of moving the clock or discarding a late frame.
        progress = Math.min(progress + delta / legMs, Math.floor(progress) + 1);
        return;
      }
      if (ties !== 3 * CAPACITY || !dense[0] || !dense[1]) {
        fail("밀집 구간을 끝까지 그리지 못했습니다. 다시 측정해 주세요.");
        return;
      }
      done = true;
      const duration = (now - first) / 1000,
        frames = gaps.length;
      gaps.sort((a, b) => a - b);
      observer.finish({
        duration,
        frames,
        fps: frames / duration,
        p50: (gaps[(frames - 1) >> 1] + gaps[frames >> 1]) / 2,
        p95: gaps[Math.ceil(frames * 0.95) - 1],
        over50: gaps.filter((t) => t > 50).length,
        tiers,
        width,
        height,
        ties,
        dense,
        wind,
      });
    },
  };
}
