import type { Anchor } from "./slots.ts";
import type { Pattern, PoseTexture, PoseBuffer } from "./cloth.ts";
export type Layout = { spots: Anchor[]; center: number };
export type PoseReply = { revision: number; buffer: PoseBuffer };
export type PoseRequest = PoseReply &
  Partial<Layout> & {
    patterns: ReturnType<typeof profiles> | null;
    wind: number;
    time: number;
  };
import { profiles, createContacts } from "./contact.ts";

// Two pose buffers, one queued task at most. The renderer keeps the last
// complete, contact-resolved pose for hit tests while the next is in flight.
export function simulation(
  patterns: Pattern[],
  texture: PoseTexture,
  invalidate: () => void,
  compact: boolean,
) {
  const shapes = profiles(patterns);
  let other = new Float32Array(texture.image.data.length);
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
    other = new Float32Array(texture.image.data.length);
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
    function exchange() {
      // A handoff can race a worker reply. Keep the last step of the
      // currently drawn span, so retained cloth does not skip a sweep.
      // Never apply the reply to a different occupant of a recycled row.
      if (finished < 0 || (finished !== revision && finished !== drawn)) return;
      const previous = texture.image.data;
      texture.image.data = other;
      other = previous;
      texture.needsUpdate = true;
      changed = drawn !== finished;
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
  return { arrange, advance, setBudget, dispose: () => worker?.terminate() };
}
