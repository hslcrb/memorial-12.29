import { key, SKY, type Address } from "./slots.ts";

export type Ribbon = Address & {
  color: string;
  message: string;
  ink?: string;
  hidden?: boolean;
};

interface SharedOptions {
  messages: Map<string, Ribbon>;
  active: () => boolean;
  refresh: () => void;
  failed: () => void;
  request?: (url: string, init: RequestInit) => Promise<Response>;
  signal?: AbortSignal;
  auto?: boolean;
}

export function nextInterval(
  quiet: number,
  failures: number,
  retry: number,
  random = Math.random(),
) {
  const base = failures
    ? Math.min(120, 10 * 2 ** Math.min(4, failures - 1))
    : Math.min(30, 10 + 10 * quiet);
  return Math.max(Math.min(300, retry), base * (0.9 + 0.1 * random)) * 1000;
}

// Never trust a private response to have stripped every possible field.
// Build its marker only from the public address. It remains occupied.
function marker({ segment, slot }: Address): Ribbon {
  return { segment, slot, color: SKY, hidden: true, message: "비공개 리본" };
}

export function sharedRibbons({
  messages,
  active,
  refresh,
  failed,
  request = fetch,
  signal,
  auto = false,
}: SharedOptions) {
  const loaded = new Set<number>();
  // A POST confirms one address. Only a complete GET observes the other
  // slots in that segment, including decisions to restore a hidden ribbon.
  const versions = new Map<number, number>();
  const writes = new Map<string, { segment: number; revision: number }>();
  const tags = new Map<string, string>();
  let center: number | undefined,
    complete = false,
    pending: Promise<void> | undefined;
  let quiet = 0,
    failures = 0,
    retry = 0,
    timer: ReturnType<typeof setTimeout> | undefined;
  let epoch = 0;
  const live = () => !signal?.aborted && active();
  const cancel = () => clearTimeout(timer);
  signal?.addEventListener("abort", cancel, { once: true });
  function schedule() {
    cancel();
    if (auto && live())
      timer = setTimeout(poll, nextInterval(quiet, failures, retry));
  }
  function merge(entry: Ribbon, rev: number) {
    if (rev < (versions.get(entry.segment) ?? -1)) return false;
    const id = key(entry);
    const write = writes.get(id);
    if (write && rev < write.revision) return false;
    if (write) writes.delete(id);
    const old = messages.get(id);
    // Stale or legacy rows can never reveal a hidden slot. A human
    // reinstatement needs a strictly newer server decision.
    if (
      old?.hidden &&
      !entry.hidden &&
      rev <= (versions.get(entry.segment) ?? 0)
    )
      return false;
    if (old && !!old.hidden === !!entry.hidden) return false;
    messages.set(id, entry.hidden ? marker(entry) : entry);
    return true;
  }
  // The write response can be overtaken by a moderation decision.
  function register(entry: Ribbon, revision: number) {
    const id = key(entry);
    if (
      !live() ||
      !loaded.has(entry.segment) ||
      entry.hidden ||
      messages.get(id)?.hidden ||
      !Number.isSafeInteger(revision) ||
      revision < 0 ||
      revision < (versions.get(entry.segment) ?? -1) ||
      revision < (writes.get(id)?.revision ?? -1)
    )
      return false;
    tags.clear();
    if (!messages.has(id)) messages.set(id, entry);
    writes.set(id, { segment: entry.segment, revision });
    return true;
  }
  function mask(from = -Infinity, to = Infinity) {
    let changed = false;
    tags.clear();
    for (const i of loaded) if (i >= from && i <= to) loaded.delete(i);
    for (const [id, r] of messages) {
      if (r.segment < from || r.segment > to || r.hidden) continue;
      // Local uncertainty is not a moderation decision. Until a fresh
      // snapshot arrives neither publish the content nor reopen its slot.
      messages.delete(id);
      changed = true;
    }
    if (changed) refresh();
  }
  async function read(mid: number, radius: number, force = false) {
    if (signal?.aborted) return false;
    const at = epoch,
      from = mid - radius,
      to = mid + radius;
    const path = "/api/ribbons?from=" + from + "&to=" + to;
    const tag = force ? undefined : tags.get(path);
    const timeout = AbortSignal.timeout(10000);
    const response = await request(path, {
      credentials: "omit",
      cache: "no-store",
      headers: tag ? { "If-None-Match": tag } : {},
      signal:
        signal && AbortSignal.any
          ? AbortSignal.any([signal, timeout])
          : timeout,
    });
    if (at !== epoch || signal?.aborted || center === undefined) return false;
    // A later registration or refresh may already have replaced the validator.
    // A 304 for the earlier request must never mask that newer snapshot.
    if (response.status === 304 && tag) return false;
    if (!response.ok) {
      if (response.status === 429 || response.status === 503)
        retry = Math.max(
          retry,
          Number(response.headers.get("Retry-After")) || 0,
        );
      throw Error("ribbon read failed");
    }
    const { ribbons, revision = 0 }: { ribbons: Ribbon[]; revision?: number } =
      await response.json();
    if (signal?.aborted || at !== epoch) return false;
    if (
      !Array.isArray(ribbons) ||
      !Number.isSafeInteger(revision) ||
      revision < 0 ||
      ribbons.some(
        (r) =>
          !r ||
          !Number.isInteger(r.segment) ||
          r.segment < from ||
          r.segment > to ||
          !Number.isInteger(r.slot) ||
          r.slot < 0 ||
          r.slot >= 192 ||
          (!r.hidden &&
            (typeof r.message !== "string" || typeof r.color !== "string")),
      )
    )
      throw Error("incomplete snapshot");
    let changed = false;
    for (const r of ribbons) {
      if (Math.abs(r.segment - center) > 14) continue;
      if (merge(r, revision)) changed = true;
    }
    let fresh = true;
    for (let i = from; i <= to; i++) {
      if (revision < (versions.get(i) ?? -1)) {
        fresh = false;
        continue;
      }
      if (Math.abs(i - center) > 14) continue;
      loaded.add(i);
      versions.set(i, revision);
    }
    const etag = response.headers.get("ETag");
    // A snapshot taken before a confirmed write can still carry a new
    // decision for a neighbour. Don't reuse its validator for the range.
    if (fresh && etag) {
      for (const { segment } of writes.values())
        if (segment >= from && segment <= to) fresh = false;
      if (fresh) tags.set(path, etag);
    }
    if (changed) refresh();
    return changed;
  }
  function poll(): Promise<void> | undefined {
    cancel();
    if (pending || center === undefined || !live()) return pending;
    const mid = center,
      at = epoch,
      wide = !complete;
    const request = read(mid, wide ? 10 : 4)
      .then((changed) => {
        if (at !== epoch || mid !== center) return;
        quiet = wide || changed ? 0 : Math.min(2, quiet + 1);
        failures = retry = 0;
        complete = true;
      })
      .catch(() => {
        if (!signal?.aborted && at === epoch && mid === center && live()) {
          complete = false;
          quiet = 0;
          failures++;
          mask(mid - 10, mid + 10);
          failed();
        }
      })
      .finally(() => {
        if (pending !== request) return;
        pending = undefined;
        if (mid !== center || at !== epoch) poll();
        else schedule();
      });
    pending = request;
    return pending;
  }
  function move(section: number) {
    if (
      signal?.aborted ||
      (center !== undefined && Math.abs(section - center) <= 2)
    )
      return;
    center = Math.max(-999990, Math.min(999990, Math.round(section / 4) * 4));
    epoch++;
    complete = false;
    tags.clear();
    for (const i of loaded) if (Math.abs(i - center) > 14) loaded.delete(i);
    for (const i of versions.keys())
      if (Math.abs(i - center) > 14) versions.delete(i);
    for (const [id, r] of messages)
      if (Math.abs(r.segment - center) > 14) messages.delete(id);
    for (const [id, r] of writes)
      if (Math.abs(r.segment - center) > 14) writes.delete(id);
    if (failures && auto) schedule();
    else poll();
  }
  function resume() {
    if (signal?.aborted) return;
    epoch++;
    complete = false;
    quiet = 0;
    if (!live()) {
      // Clear the reading sheet and ink before suspending the tab. A late
      // poll from that visit must not hold up revalidation on return.
      cancel();
      pending = undefined;
      mask();
      return;
    }
    poll();
  }
  // Force a new snapshot for a 409, a confirmed commit or a missing ACK.
  async function reload(segment?: number) {
    if (center === undefined || !live()) throw Error("No active section");
    const mid =
      segment === undefined || Math.abs(segment - center) <= 4
        ? center
        : segment;
    const radius = Math.min(4, 1_000_000 - Math.abs(mid));
    const at = epoch;
    try {
      await read(mid, radius, true);
      if (at !== epoch || signal?.aborted) throw Error("view changed");
      quiet = failures = retry = 0;
    } catch (e) {
      if (at === epoch && !signal?.aborted) {
        failures++;
        complete = false;
        mask(mid - radius, mid + radius);
        failed();
      }
      throw e;
    } finally {
      if (!pending) schedule();
    }
  }
  return { loaded, move, poll, resume, reload, register };
}
