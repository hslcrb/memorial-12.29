import { CAPACITY, type Anchor } from "./slots.ts";
import {
  loom,
  poseColumns,
  ROWS,
  type PoseTexture,
  type Pattern,
  type PoseBuffer,
} from "./cloth.ts";
export type Layout = { spots: Anchor[]; center: number };
export type PoseReply = { revision: number; buffer: PoseBuffer };
export type PoseRequest = PoseReply &
  Partial<Layout> & {
    patterns: ReturnType<typeof profiles> | null;
    wind: number;
    time: number;
  };
import { profiles, createContacts } from "./contact.ts";

// Two resident poses for display, plus a transfer buffer for the one job
// in flight. Swap the sampler bindings rather than re-uploading both poses.
export function simulation(
  patterns: Pattern[],
  invalidate: () => void,
  compact: boolean,
) {
  const shapes = profiles(patterns);
  const columns = compact ? poseColumns : 1;
  const current = { value: loom(columns).texture };
  const prior = { value: loom(columns).texture };
  const needed = new Uint8Array((3 * CAPACITY) / poseColumns);
  let sentCurrent = new Uint8Array(needed.length),
    sentPrior = new Uint8Array(needed.length);
  function stage(texture: PoseTexture, sent: Uint8Array) {
    let changed = false;
    const count = poseColumns * ROWS * 8;
    for (let i = 0; i < needed.length; i++) {
      if (!needed[i] || sent[i]) continue;
      texture.addUpdateRange(i * count, count);
      sent[i] = 1;
      changed = true;
    }
    if (changed) texture.needsUpdate = true;
  }
  // A turn between solver ticks may reveal previously unseen rows. Send
  // both endpoint poses for them before interpolating their vertices.
  function publish() {
    if (!compact) return;
    stage(current.value, sentCurrent);
    if (fraction.value < 1) stage(prior.value, sentPrior);
    needed.fill(0);
  }
  const fraction = { value: 1 };
  let other = new Float32Array(current.value.image.data.length);
  let clock = -1,
    received = -1,
    interval = 0,
    firstSlice = 0;
  let reset = true;
  let worker: Worker | null = null,
    local: ReturnType<typeof createContacts> | undefined,
    busy = false,
    started = false,
    arrangement: Layout | undefined;
  let revision = 0,
    sent = -1,
    drawn = -1,
    finished = -1;
  let rate = compact ? 24 : 36;
  function setBudget(value: number) {
    rate = compact ? (value === 2 ? 18 : 24) : 36;
  }
  let lastTime = -1,
    lastWind = 0;
  function fallback() {
    worker?.terminate();
    worker = null;
    busy = false;
    sent = finished = -1;
    other = new Float32Array(current.value.image.data.length);
    reset = true;
    local = createContacts(shapes);
    invalidate();
  }
  if (typeof Worker !== "undefined") {
    try {
      worker = new Worker("/cloth.worker.js", {
        type: "module",
      });
      worker.onerror = fallback;
      worker.onmessage = ({ data }: MessageEvent<PoseReply>) => {
        busy = false;
        other = data.buffer;
        finished = data.revision;
        invalidate();
      };
    } catch {
      fallback();
    }
  } else fallback();
  function arrange(spots: Anchor[], center: number) {
    const last = arrangement;
    if (
      last &&
      center === last.center &&
      spots.length === last.spots.length &&
      spots.every((a, i) => a === last.spots[i])
    )
      return;
    arrangement = { spots, center };
    revision++;
  }
  function advance(time: number, wind: number) {
    if (!arrangement) return false;
    let changed = false;
    // Use the same clock as the solver. A paused clock freezes the mix.
    const elapsed = clock < 0 ? 0 : time - clock;
    clock = time;
    if (interval > 0)
      fraction.value = Math.min(
        1,
        Math.max(0, (time - received + firstSlice) / interval),
      );
    function exchange() {
      // A handoff can race a worker reply. Keep the last step of the
      // currently drawn span, so retained cloth does not skip a sweep.
      // Never apply the reply to a different occupant of a recycled row.
      if (finished < 0 || (finished !== revision && finished !== drawn)) return;
      const target = prior.value;
      prior.value = current.value;
      current.value = target;
      const spare = target.image.data;
      target.image.data = other;
      other = spare;
      if (compact) {
        const sent = sentPrior;
        sentPrior = sentCurrent;
        sentCurrent = sent;
        sentCurrent.fill(0);
        target.clearUpdateRanges();
      } else target.needsUpdate = true;
      changed = drawn !== finished;
      // Submit the first display slice immediately. At 60 Hz, a pose
      // arriving every three frames is shown at 1/3, 2/3, 1. No backlog
      // after a stall, no mixing a recycled address with its old owner.
      const gap = time - received;
      interval =
        changed || reset || elapsed <= 0 || gap <= elapsed || gap > 2 / rate
          ? 0
          : gap;
      firstSlice = elapsed;
      fraction.value = interval > 0 ? Math.min(1, elapsed / interval) : 1;
      received = time;
      reset = false;
      drawn = finished;
      finished = -1;
    }
    exchange();
    if (
      !busy &&
      (sent !== revision ||
        time - lastTime >= 1 / rate - 0.0001 ||
        (time === lastTime && lastWind !== wind))
    ) {
      const next = sent !== revision;
      sent = revision;
      lastTime = time;
      lastWind = wind;
      if (worker) {
        busy = true;
        worker.postMessage(
          {
            revision,
            time,
            wind,
            buffer: other,
            ...(next ? arrangement : {}),
            patterns: started ? null : shapes,
          } satisfies PoseRequest,
          [other.buffer],
        );
        started = true;
      } else if (local) {
        if (next) local.arrange(arrangement.spots, arrangement.center);
        local.advance(time, wind, other);
        finished = revision;
        exchange();
      }
    }
    return changed;
  }
  return {
    arrange,
    needed,
    publish,
    advance,
    setBudget,
    current,
    prior,
    fraction,
    dispose() {
      worker?.terminate();
      current.value.dispose();
      prior.value.dispose();
    },
  };
}
