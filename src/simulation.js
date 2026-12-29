import { profiles, createContacts } from "./contact.js";

// Two pose buffers, one queued task at most. The renderer keeps the last
// complete, contact-resolved pose for hit tests while the next is in flight.
export function simulation(patterns, texture, invalidate, compact) {
  const shapes = profiles(patterns);
  let other = new Float32Array(texture.image.data.length);
  let worker,
    local,
    busy = false,
    started = false,
    arrangement;
  let revision = 0,
    sent = -1,
    drawn = -1,
    finished = -1;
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
      worker = new Worker(new URL("./contact.worker.js", import.meta.url), {
        type: "module",
      });
      worker.onerror = fallback;
      worker.onmessage = ({ data }) => {
        busy = false;
        other = data.buffer;
        finished = data.revision;
        invalidate();
      };
    } catch {
      fallback();
    }
  } else fallback();
  function arrange(spots, center) {
    if (
      arrangement &&
      center === arrangement.center &&
      spots.length === arrangement.spots.length &&
      spots.every((a, i) => a === arrangement.spots[i])
    )
      return;
    arrangement = { spots, center };
    revision++;
  }
  function advance(time, wind) {
    let changed = false;
    function exchange() {
      if (finished !== revision) return;
      const previous = texture.image.data;
      texture.image.data = other;
      other = previous;
      texture.needsUpdate = true;
      changed = drawn !== revision;
      drawn = revision;
      finished = -1;
    }
    exchange();
    if (
      !busy &&
      (sent !== revision ||
        time - lastTime >= 1 / (compact ? 24 : 36) - 0.0001 ||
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
          },
          [other.buffer],
        );
        started = true;
      } else {
        if (next) local.arrange(arrangement.spots, arrangement.center);
        local.advance(time, wind, other);
        finished = revision;
        exchange();
      }
    }
    return changed;
  }
  return { arrange, advance };
}
