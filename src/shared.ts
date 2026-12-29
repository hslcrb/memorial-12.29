import { key, type Address } from "./slots.ts";

export type Ribbon = Address & {
  color: string;
  message: string;
  ink?: string;
};

interface SharedOptions {
  messages: Map<string, Ribbon>;
  active: () => boolean;
  refresh: () => void;
  failed: () => void;
  request?: (url: string, init: RequestInit) => Promise<Response>;
  signal?: AbortSignal;
}

// Share inscriptions, never an avatar, camera pose, or visitor ID. The API sees
// a window of fence sections, changing in four-section (24 m) increments.
export function sharedRibbons({
  messages,
  active,
  refresh,
  failed,
  request = fetch,
  signal,
}: SharedOptions) {
  const loaded = new Set<number>();
  let center: number | undefined,
    complete = false,
    pending: Promise<void> | undefined;

  async function read(mid: number, radius: number) {
    if (signal?.aborted) return;
    const timeout = AbortSignal.timeout(10000);
    const from = mid - radius,
      to = mid + radius;
    const response = await request("/api/ribbons?from=" + from + "&to=" + to, {
      signal:
        signal && AbortSignal.any
          ? AbortSignal.any([signal, timeout])
          : timeout,
      credentials: "omit",
    });
    if (!response.ok) throw new Error("ribbons");
    const { ribbons }: { ribbons: Ribbon[] } = await response.json();
    if (signal?.aborted || center === undefined) return;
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

  function poll(): Promise<void> | undefined {
    if (pending || signal?.aborted || center === undefined || !active())
      return pending;
    const mid = center;
    // The camera stays within two sections of mid. An extra two sections
    // cover all selectable ribbons, eight cover the distant blue cloth.
    pending = read(mid, complete ? 4 : 10)
      .then(() => {
        if (mid === center) complete = true;
      })
      .catch(() => {
        if (!signal?.aborted && mid === center && active()) failed();
      })
      .finally(() => {
        pending = undefined;
        if (mid !== center) poll();
      });
    return pending;
  }

  function move(section: number) {
    if (signal?.aborted) return;
    if (center !== undefined && Math.abs(section - center) <= 2) return;
    center = Math.max(-999990, Math.min(999990, Math.round(section / 4) * 4));
    complete = false;
    for (const i of loaded) if (Math.abs(i - center) > 14) loaded.delete(i);
    for (const [id, entry] of messages)
      if (Math.abs(entry.segment - center) > 14) messages.delete(id);
    poll();
  }

  // A 409 needs a snapshot started *after* the rejected write.
  function reload() {
    if (center === undefined) throw new Error("No active section");
    return read(center, 4);
  }
  return { loaded, move, poll, reload };
}
