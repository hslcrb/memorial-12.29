// Recovery runs against an isolated SQLite copy with no HTTP listener.
// This module has no production binding, URL, token or automatic CLI action.
import {
  validSegment,
  validSlot,
  control,
  type Database,
} from "../worker/core.ts";
import { protect } from "../worker/protection.ts";

export interface Decision {
  segment: number;
  slot: number;
  state: "erased" | "hidden";
}
export interface Checkpoint {
  revision: number;
  total: number;
  locations: Decision[];
}
export async function latestDecisions(
  page: (after?: Pick<Decision, "segment" | "slot">) => Promise<Checkpoint>,
): Promise<Checkpoint> {
  const first = await page();
  const latest = {
    revision: first.revision,
    total: first.total,
    locations: [...first.locations],
  };
  if (!Number.isSafeInteger(latest.total) || latest.total < 0)
    throw Error("Invalid checkpoint");
  while (latest.locations.length < latest.total) {
    const prev = latest.locations.at(-1);
    if (!prev) throw Error("Incomplete checkpoint");
    const more = await page({ segment: prev.segment, slot: prev.slot });
    if (
      !more.locations.length ||
      more.revision !== latest.revision ||
      more.total !== latest.total
    )
      throw Error("Changed or incomplete checkpoint");
    latest.locations.push(...more.locations);
  }
  return latest;
}

// Supply an independently checked live revision. The backup alone is
// insufficient. Never auto-open after recovery, including after failure.
export function recoverOffline(
  isolated: Database,
  latest: Checkpoint,
  verifiedRevision: number,
) {
  if (
    !Number.isSafeInteger(verifiedRevision) ||
    verifiedRevision < 0 ||
    latest.revision !== verifiedRevision ||
    latest.total !== latest.locations.length ||
    verifiedRevision < control(isolated).revision
  )
    throw Error("Stale or incomplete checkpoint");
  const known = new Set<string>();
  for (const { segment, slot, state } of latest.locations) {
    const id = segment + "/" + slot;
    if (
      !validSegment(segment) ||
      !validSlot(slot) ||
      !["erased", "hidden"].includes(state) ||
      known.has(id)
    )
      throw Error("Invalid protection decision");
    known.add(id);
  }
  return isolated.atomic(() => {
    isolated.run(
      "UPDATE shore_control SET revision=?,paused=1 WHERE id=1",
      verifiedRevision + 1,
    );
    // Never revive an old proposal, receipt, review or stale audit record.
    // Current case files must remain under separate retention controls.
    for (const table of [
      "private_cases",
      "review_audit",
      "review_flags",
      "erase_requests",
    ])
      isolated.run("DELETE FROM " + table);
    for (const { segment, slot, state } of latest.locations)
      protect(isolated, segment, slot, state);
    const { revision } = control(isolated);
    isolated.run("UPDATE segment_changes SET revision=?", revision);
    for (const { segment, slot, state } of latest.locations) {
      const row = isolated.all(
        "SELECT state FROM protection WHERE segment=? AND slot=?",
        segment,
        slot,
      )[0];
      if (!row || (state === "erased" && row.state !== "erased"))
        throw Error("Unprotected recovery");
      if (state === "erased")
        for (const table of ["ribbons", "extra", "handwriting"])
          if (
            isolated.all(
              "SELECT 1 FROM " + table + " WHERE segment=? AND slot=?",
              segment,
              slot,
            ).length
          )
            throw Error("Body survived recovery");
    }
    return { revision, paused: true, decisions: latest.total };
  });
}
