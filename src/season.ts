// The notice, keyboard shortcuts and storm replay share these stable indices.
// Automatic time visits a clear night on both sides of the snowfall.
export const skies = [
  "늦은 오후",
  "여명",
  "푸른 하늘",
  "눈",
  "비",
  "별이 뜬 밤",
  "눈 내리는 밤",
] as const;
const sequence = [0, 5, 6, 5, 1, 2, 3, 4] as const;
const durations = [112, 86, 54, 42, 63, 82, 68, 73];
export const cycle = durations.reduce((a, b) => a + b);
function ramp(t: number) {
  t = Math.max(0, Math.min(1, t));
  return t * t * (3 - 2 * t);
}
export function climateAt(time: number) {
  time %= cycle;
  if (time < 0) time += cycle;
  let i = 0;
  while (i < sequence.length - 1 && time >= durations[i])
    time -= durations[i++];
  const transition = i === 0 || i === 3 ? 28 : 16;
  return {
    start: sequence[i],
    end: sequence[(i + 1) % sequence.length],
    mix: ramp(1 - (durations[i] - time) / transition),
  };
}

// Crossfade from the last *visible* blend, even when switching again partway
// through. Time in a modal is excluded by the caller. No wall clock timers.
export class Seasons {
  private mode = -1;
  private start = -Infinity;
  private from = new Float64Array(skies.length);
  readonly weights = new Float64Array(skies.length);

  sample(time: number, season: number, mode: number, still: boolean) {
    const output = this.weights;
    if (mode !== this.mode) {
      this.from.set(output);
      this.start = this.mode === -1 || still ? -Infinity : time;
      this.mode = mode;
    }
    if (still) this.start = -Infinity;
    output.fill(0);
    if (mode) output[mode - 1] = 1;
    else {
      const { start, end, mix } = climateAt(season);
      output[start] = 1 - mix;
      output[end] = mix;
    }
    const progress = ramp((time - this.start) / 1.35);
    if (progress < 1)
      for (let i = 0; i < output.length; i++)
        output[i] = this.from[i] * (1 - progress) + output[i] * progress;
    return output;
  }
}

// Gusts arrive in groups with long quiet gaps. Keep the established peak
// load of the rain replay. Snow after dark falls in a sheltered lull.
export function windLoad(time: number, storm: number, quietSnow = 0) {
  const gust = 0.18 * Math.sin(0.81 * time) + 0.07 * Math.sin(1.8 * time);
  const front = ramp(
    0.48 + 0.49 * Math.sin(0.139 * time) + 0.19 * Math.sin(0.073 * time + 0.44),
  );
  const clear =
    (0.26 + 0.99 * front + gust * (0.43 + 0.57 * front)) *
    (1 - 0.67 * quietSnow);
  return clear * (1 - storm) + storm * (1.31 + gust);
}

// Short capillary waves follow a new wind in under a second. Offshore
// gravity waves build over several seconds and decay more slowly.
export function seaResponse(current: number, load: number, dt: number) {
  const target = 0.24 + 1.36 * ramp((load - 0.14) / 1.26);
  return (
    current +
    (target - current) * -Math.expm1(-dt / (target > current ? 3.6 : 7.4))
  );
}
