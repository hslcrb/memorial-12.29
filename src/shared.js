import { key } from "./slots.js";

// Share inscriptions, never an avatar, camera pose, or visitor ID. The API sees
// a window of fence sections, changing in four-section (24 m) increments.
export function sharedRibbons({
  messages,
  active,
  refresh,
  failed,
  request = fetch,
}) {
  const loaded = new Set();
  let center,
    complete = false,
    pending;

  async function read(mid, radius) {
    const from = mid - radius,
      to = mid + radius;
    const response = await request("/api/ribbons?from=" + from + "&to=" + to, {
      signal: AbortSignal.timeout(10000),
      credentials: "omit",
    });
    if (!response.ok) throw new Error("ribbons");
    const { ribbons } = await response.json();
    let changed = false;
    // An earlier GET can finish after a successful POST. Inscriptions are
    // immutable, so an older snapshot must never replace the local collection.
    for (const entry of ribbons) {
      const id = key(entry);
      if (Math.abs(entry.segment - center) > 14 || messages.has(id)) continue;
      changed = true;
      messages.set(id, entry);
    }
    for (let i = from; i <= to; i++)
      if (Math.abs(i - center) <= 14) loaded.add(i);
    if (changed) refresh();
  }

  function poll() {
    if (pending || center === undefined || !active()) return pending;
    const mid = center;
    // The camera stays within two sections of mid. An extra two sections
    // cover all selectable ribbons, eight cover the distant blue cloth.
    pending = read(mid, complete ? 4 : 10)
      .then(() => {
        if (mid === center) complete = true;
      })
      .catch(() => {
        if (mid === center && active()) failed();
      })
      .finally(() => {
        pending = undefined;
        if (mid !== center) poll();
      });
    return pending;
  }

  function move(section) {
    if (center !== undefined && Math.abs(section - center) <= 2) return;
    center = Math.max(-999990, Math.min(999990, Math.round(section / 4) * 4));
    complete = false;
    for (const i of loaded) if (Math.abs(i - center) > 14) loaded.delete(i);
    for (const [id, entry] of messages)
      if (Math.abs(entry.segment - center) > 14) messages.delete(id);
    poll();
  }

  // A 409 needs a snapshot started *after* the rejected write.
  return { loaded, move, poll, reload: () => read(center, 4) };
}
