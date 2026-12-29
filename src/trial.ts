import { anchors, CAPACITY, key, SKY } from "./slots.ts";
import type { Ribbon } from "./shared.ts";
import { encodeInk, type Stroke } from "./hand.ts";

export const trialModes = [6, 7, 5] as const;
export type TrialMode = (typeof trialModes)[number];
export const trialNames = {
  6: "별이 뜬 밤",
  7: "눈 내리는 밤",
  5: "강풍과 폭우",
} as const;
export type PhoneReport = {
  mode: TrialMode;
  duration: number;
  frames: number;
  fps: number;
  p50: number;
  p95: number;
  maxMs: number;
  over50: number;
  over100: number;
  tiers: string[];
  width: number;
  height: number;
  ties: number;
  dense: [number, number];
  knotsPerMetre: number;
  wind: number;
  warmMs: number;
  warmMaxMs: number;
  denseP95: number;
  milestonesMs: number[];
};
export type TrialObserver = {
  // The single storm is also used by the previous replay and its regression tests.
  allWeather?: boolean;
  rounds?: 1 | 3;
  phase?: (mode: TrialMode, ready: boolean, round: number) => void;
  finish: (result: PhoneReport, reports: PhoneReport[]) => void;
  fail: (message: string) => void;
};

// Original test samples. Never use a visitor inscription or handwriting
// for a replay. Vary stroke shape, placement and phrase length across pegs.
function inscriptions() {
  const lines = [
    "기억하겠습니다",
    "함께할게요",
    "고요한 안식을 빕니다",
    "마음을 모아 오래도록 기억합니다",
    "다시 이 길을 걸으며 마음을 보탭니다",
    "우리의 마음은 여기에",
    "잊지 않겠습니다",
    "잊지 않고 함께 걷겠습니다",
    "기억과 연대",
    "늘 기억할게요",
    "한 사람 한 사람의 삶을 기억하겠습니다",
    "이 바다 앞에 다시 서서 함께 걸어갈 것을 다짐합니다",
    "함께 기억합니다",
  ];
  // 기억 and a small hand-drawn ribbon, in the normal 1024 × 256 pen space.
  const strokes: Stroke[] = [
    [
      [190, 51],
      [281, 49],
      [279, 77],
      [255, 133],
      [227, 166],
      [189, 192],
    ],
    [
      [358, 32],
      [361, 117],
      [359, 219],
    ],
    [
      [487, 53],
      [465, 46],
      [438, 59],
      [429, 87],
      [443, 113],
      [468, 119],
      [496, 109],
      [506, 81],
      [494, 56],
      [482, 51],
    ],
    [
      [527, 88],
      [578, 86],
    ],
    [
      [578, 25],
      [580, 129],
    ],
    [
      [447, 151],
      [579, 151],
      [579, 218],
    ],
    [
      [707, 215],
      [749, 162],
      [785, 108],
      [805, 72],
      [798, 51],
      [781, 41],
      [752, 39],
      [729, 53],
      [728, 77],
      [755, 126],
      [798, 180],
      [822, 210],
    ],
  ];
  const sample = (n: number) =>
    encodeInk(
      strokes.map((stroke, i) =>
        stroke.map(([x, y], j) => [
          Math.round(
            480 +
              (x - 480) * (0.83 + 0.02 * (n % 19)) +
              Math.sin(n + i + j) * 3,
          ),
          Math.round(
            y + Math.sin(x / 180 + n) * 9 + Math.cos(n * 0.613 + j) * 3,
          ),
        ]),
      ),
      n % 3 !== 0,
    );
  return { lines, sample };
}

// Same positions for the on-device route and the USB Chrome replay. The
// nearest three sections always contain all 576 pegs, including new ties.
export function trialFixture() {
  const line = Array.from({ length: 21 }, (_, i) => i - 10)
    .flatMap(anchors)
    .sort((a, b) => a.x - b.x);
  let count = 0,
    center = 0;
  const messages = new Map<string, Ribbon>();
  const { lines, sample } = inscriptions();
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
      ...(slot % 2
        ? { message: "손글씨", ink: sample(i) }
        : { message: lines[i % lines.length] + " · " + (i + 1) }),
    });
  }
  return { center, count, messages };
}

function p95(sorted: number[]) {
  return sorted[Math.ceil(sorted.length * 0.95) - 1];
}

// The clock is sampled only after actual render submissions. Never discard
// a slow interval or interpolate missing frames. Transition and warm-up delays
// are retained separately from the steady-weather walk.
export function createTrial(observer: TrialObserver) {
  const { center, count, messages } = trialFixture();
  // Keep a single fixture, renderer, adaptive budget and physics worker for
  // every lap. The older storm-only replay is always a single pass.
  const rounds = observer.allWeather && observer.rounds === 3 ? 3 : 1;
  const sequence: readonly TrialMode[] = observer.allWeather ? trialModes : [5];
  const reports: PhoneReport[] = [];
  const start = center - 7.29,
    legMs = 4500;
  const gaps: number[] = [],
    crowded: number[] = [];
  let round = 1,
    mode = sequence[0],
    tiers: string[] = [],
    dense: [number, number] = [0, 0],
    milestonesMs: number[] = [],
    warm = 0,
    loading = -1,
    warmMaxMs = 0,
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
  observer.phase?.(mode, false, round);
  return {
    messages,
    get mode() {
      return mode;
    },
    get gust() {
      return mode !== 5 || progress <= 2
        ? 0
        : 0.55 * Math.sin((progress - 2) * 1.5 * Math.PI) ** 2;
    },
    get x() {
      return start + 7.29 * (2 - Math.abs(progress - 2));
    },
    fail,
    rendered(
      now: number,
      force: number,
      level: number,
      pressure: boolean,
      width: number,
      height: number,
      occupied: number,
      night = 0,
      snow = 0,
      rain = 1,
    ) {
      if (done || now <= last) return;
      // A selection takes 1.35 scene seconds to blend. Check the actual
      // uniform weights instead of guessing wall time on a slow device.
      const settled =
        mode === 5
          ? rain === 1
          : mode === 6
            ? night === 1 && snow === 0
            : night === 1 && snow === 1;
      if (first < 0) {
        if (loading < 0) loading = now;
        if (last >= 0) warmMaxMs = Math.max(warmMaxMs, now - last);
        last = now;
        warm = settled ? warm + 1 : 0;
        if (warm < 3 || (mode === 5 && force < 1.2)) return;
        first = now;
        wind = force;
        ties = occupied;
        observer.phase?.(mode, true, round);
        return;
      }
      if (!settled)
        return fail("날씨가 바뀌어 측정을 멈췄습니다. 다시 측정해 주세요.");
      const delta = now - last;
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
      if (Math.abs(this.x - center) <= 0.5) {
        dense[progress < 2 ? 0 : 1]++;
        crowded.push(delta);
      }
      if (progress === milestonesMs.length + 1) milestonesMs.push(now - first);
      if (progress < 4) {
        // Every quarter ends on a mandatory draw (both crossings, the
        // turn, and the return). Under load the walk takes a little longer.
        progress = Math.min(progress + delta / legMs, Math.floor(progress) + 1);
        return;
      }
      if (
        ties !== 3 * CAPACITY ||
        !dense[0] ||
        !dense[1] ||
        milestonesMs.length !== 4
      ) {
        fail("밀집 구간을 끝까지 그리지 못했습니다. 다시 측정해 주세요.");
        return;
      }
      const duration = (now - first) / 1000,
        frames = gaps.length;
      gaps.sort((a, b) => a - b);
      crowded.sort((a, b) => a - b);
      const report: PhoneReport = {
        mode,
        duration,
        frames,
        fps: frames / duration,
        p50: (gaps[(frames - 1) >> 1] + gaps[frames >> 1]) / 2,
        p95: p95(gaps),
        maxMs: gaps[frames - 1],
        over50: gaps.filter((t) => t > 50).length,
        over100: gaps.filter((t) => t > 100).length,
        tiers,
        width,
        height,
        ties,
        dense,
        knotsPerMetre: count,
        wind,
        warmMs: first - loading,
        warmMaxMs,
        denseP95: p95(crowded),
        milestonesMs,
      };
      reports.push(report);
      if (reports.length === rounds * sequence.length) {
        done = true;
        observer.finish(report, reports);
        return;
      }
      // Keep the same WebGL context, thermal state and adaptive display
      // budget. Do not recreate the shore or reset ongoing cloth motion.
      round = 1 + Math.floor(reports.length / sequence.length);
      mode = sequence[reports.length % sequence.length];
      gaps.length = crowded.length = 0;
      tiers = [];
      dense = [0, 0];
      milestonesMs = [];
      warm = progress = warmMaxMs = 0;
      loading = now;
      first = -1;
      observer.phase?.(mode, false, round);
    },
  };
}
