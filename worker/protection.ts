import {
  control,
  json,
  validSegment,
  validSlot,
  notFound,
  unavailable,
  inputOf,
  type ApiBindings,
  type Database,
} from "./core.ts";
import {
  nonce,
  validNonce,
  digest,
  caseTag,
  seal,
  unseal,
  authentic,
} from "./private.ts";

const reasons = new Set([
  "privacy",
  "abuse",
  "threat",
  "impersonation",
  "spam",
  "rights",
  "other",
]);
const day = 86_400_000;
export const retention = 90 * day;

const invalid = () => json({ error: "invalid_request" }, 400);
const conflict = () => json({ error: "conflict" }, 409);
const hiddenState = (db: Database, segment: number, slot: number) =>
  db.all(
    "SELECT state FROM protection WHERE segment=? AND slot=?",
    segment,
    slot,
  )[0]?.state;
function present(db: Database, s: number, k: number) {
  return (
    db.all(
      `SELECT 1 FROM ribbons WHERE segment=? AND slot=?
    UNION ALL SELECT 1 FROM extra WHERE segment=? AND slot=?
    UNION ALL SELECT 1 FROM handwriting WHERE segment=? AND slot=? LIMIT 1`,
      s,
      k,
      s,
      k,
      s,
      k,
    ).length > 0
  );
}

export function cleanPrivateData(db: Database, now: number) {
  return db.atomic(() => {
    let remains = false;
    for (const table of [
      "private_cases",
      "review_flags",
      "review_audit",
      "erase_requests",
    ]) {
      // Each range is indexed. Retain only minimal position reservations.
      db.run(
        "DELETE FROM " + table + " WHERE created<=?",
        now - (table === "erase_requests" ? day : retention),
      );
      if (db.all("SELECT 1 FROM " + table + " LIMIT 1").length) remains = true;
    }
    return remains;
  });
}

export async function privateRequest(
  request: Request,
  path: string,
  env: ApiBindings,
) {
  if (path === "/api/admin") return moderate(request, env);
  const key = env.REPORT_KEY;
  if (!validNonce(key)) return unavailable();
  const input = await inputOf(request);
  if (input instanceof Response) return input;
  const db = env.DB;
  if (path === "/api/reports") {
    const { segment, slot, reason } = input;
    if (
      !validSegment(segment) ||
      !validSlot(slot) ||
      typeof reason !== "string" ||
      !reasons.has(reason) ||
      Object.keys(input).length !== 3
    )
      return invalid();
    const receipt = nonce(),
      hash = await digest(receipt);
    const [cipher, tag] = await Promise.all([
      seal(key, hash, { segment, slot, reason }),
      caseTag(key, segment, slot),
    ]);
    await env.scheduleCleanup?.();
    return db.atomic(() => {
      if (!present(db, segment, slot)) return notFound();
      db.run(
        "INSERT INTO private_cases (receipt,sealed,target,created,state) VALUES(?,?,?,?,'pending')",
        hash,
        cipher,
        tag,
        Date.now(),
      );
      return json({ receipt }, 201);
    });
  }

  if (Object.keys(input).length !== 1 || !validNonce(input.receipt))
    return invalid();
  const id = await digest(input.receipt);
  const readCase = () =>
    db.all(
      "SELECT sealed,state,decision,appealed FROM private_cases WHERE receipt=? AND created>?",
      id,
      Date.now() - retention,
    )[0];
  const row = readCase();
  if (!row) return notFound();
  const report = await unseal(key, id, String(row.sealed));
  return db.atomic(() => {
    const current = readCase();
    if (!current) return notFound();
    const reason = current.decision || report.reason;
    const canAppeal =
      current.appealed === 0 &&
      (current.state === "hidden" || current.state === "visible");
    if (path === "/api/appeals") {
      if (!canAppeal) return conflict();
      db.run(
        "UPDATE private_cases SET state='appealed',appealed=1 WHERE receipt=?",
        id,
      );
      return json({ state: "appealed", reason, canAppeal: false });
    }
    return json({ state: current.state, reason, canAppeal });
  });
}

// Metadata, not verdicts. A common condolence never triggers a takedown.
export function reviewHint(message: string) {
  const m = message.normalize("NFKC");
  if (
    /\b01[016789][\s().-]*\d{3,4}[\s.-]*\d{4}\b|[\w.+-]+@[\w.-]+|\b\d{6}[- ]?[1-8]\d{6}\b/.test(
      m,
    )
  )
    return "privacy";
  if (/죽여|죽이겠|찾아가서|폭파하/.test(m)) return "threat";
  if (/죽어라|잘[ ]*죽|벌레들|혐오한다|죽을[ ]*만/.test(m)) return "abuse";
  if (/유가족[ ]*대표|공식[ ]*모금|유족[ ]*계좌/.test(m))
    return "impersonation";
  if (/(.{2,8})\1{4,}|(.)\2{11,}/u.test(m)) return "spam";
  return "";
}

function audit(
  db: Database,
  action: string,
  reason: string,
  s?: number,
  k?: number,
) {
  if (s === undefined || k === undefined)
    db.run(
      "INSERT INTO review_audit (action,reason,created) VALUES(?,?,?)",
      action,
      reason,
      Date.now(),
    );
  else
    db.run(
      "INSERT INTO review_audit (segment,slot,action,reason,created) VALUES(?,?,?,?,?)",
      s,
      k,
      action,
      reason,
      Date.now(),
    );
}

// Call only in an approved atomic transaction or in an isolated recovery.
// Reserve first. Any SQL error, including a trigger violation, rolls it back.
export function protect(
  db: Database,
  s: number,
  k: number,
  state: "erased" | "hidden",
) {
  const old = hiddenState(db, s, k);
  if (old === "erased") return;
  if (!old) db.run("INSERT INTO protection VALUES(?,?,?)", s, k, state);
  else if (state === "erased")
    db.run(
      "UPDATE protection SET state='erased' WHERE segment=? AND slot=?",
      s,
      k,
    );
  if (state === "erased") {
    for (const table of ["ribbons", "extra", "handwriting"])
      db.run("DELETE FROM " + table + " WHERE segment=? AND slot=?", s, k);
    db.run("DELETE FROM review_flags WHERE segment=? AND slot=?", s, k);
  }
}

async function moderate(request: Request, env: ApiBindings) {
  // No fallback token. The approving credential can only confirm an
  // unexpired proposal. It cannot read reports, inspect, hide or publish.
  const header = request.headers.get("Authorization") || "";
  if (!header.startsWith("Bearer ")) return notFound();
  const token = header.substring(7);
  if (!env.ADMIN_TOKEN || env.ADMIN_TOKEN.length < 32) return notFound();
  const admin = await authentic(token, env.ADMIN_TOKEN);
  const approver = !admin && (await authentic(token, env.APPROVER_TOKEN));
  if (!admin && !approver) return notFound();
  const input = await inputOf(request);
  if (input instanceof Response) return input;
  const { action, segment, slot, reason } = input;
  if (typeof action !== "string") return invalid();
  if ((action === "approve") !== approver) return notFound();
  const db = env.DB;
  const now = Date.now();
  if (action === "status") {
    return json({
      ...control(db),
      metrics: env.metrics,
      reporting: validNonce(env.REPORT_KEY),
      challenge: !!(
        env.TURNSTILE_SITE_KEY &&
        env.TURNSTILE_SECRET &&
        env.CHALLENGE_LIMITER
      ),
    });
  }
  if (action === "queue" || action === "flags" || action === "audit") {
    const after = Number(input.after ?? 0);
    if (!Number.isSafeInteger(after) || after < 0) return invalid();
    if (action === "queue") {
      const secret = env.REPORT_KEY;
      if (!validNonce(secret)) return unavailable();
      const reports = db.all(
        `SELECT id,receipt,sealed,created,state FROM private_cases
        WHERE id>? AND created>? AND state IN ('pending','appealed') ORDER BY id LIMIT 25`,
        after,
        now - retention,
      );
      const items = await Promise.all(
        reports.map(async (row) => ({
          id: row.id,
          created: row.created,
          state: row.state,
          ...(await unseal(secret, String(row.receipt), String(row.sealed))),
        })),
      );
      return json({ items });
    }
    const table = action === "flags" ? "review_flags" : "review_audit";
    return json({
      items: db.all(
        "SELECT * FROM " +
          table +
          " WHERE id>? AND created>? ORDER BY id LIMIT 25",
        after,
        now - retention,
      ),
    });
  }
  if (action === "checkpoint") {
    // Paginate without returning content. Check the revision before and
    // after the entire export. A concurrent decision requires a restart.
    const s = input.segment ?? -1000001,
      k = input.slot ?? -1;
    if ((s !== -1000001 && !validSegment(s)) || (k !== -1 && !validSlot(k)))
      return invalid();
    return json({
      ...control(db),
      total: db.all("SELECT count(*) AS n FROM protection")[0].n,
      locations: db.all(
        "SELECT segment,slot,state FROM protection WHERE (segment,slot)>(?,?) ORDER BY segment,slot LIMIT 250",
        s,
        k,
      ),
    });
  }
  if (typeof reason !== "string" || !reasons.has(reason)) return invalid();
  if (action === "pause" || action === "resume") {
    await env.scheduleCleanup?.();
    return db.atomic(() => {
      db.run(
        "UPDATE shore_control SET paused=? WHERE id=1",
        action === "pause" ? 1 : 0,
      );
      audit(db, action, reason);
      return json(control(db));
    });
  }
  if (!validSegment(segment) || !validSlot(slot)) return invalid();
  if (action === "inspect") {
    await env.scheduleCleanup?.();
    // Explicit, single-address human review, also possible while hidden.
    if (hiddenState(db, segment, slot) === "erased") return notFound();
    const row = db.all(
      `SELECT message,NULL AS ink FROM ribbons WHERE segment=? AND slot=?
      UNION ALL SELECT message,NULL AS ink FROM extra WHERE segment=? AND slot=?
      UNION ALL SELECT NULL,ink FROM handwriting WHERE segment=? AND slot=?`,
      segment,
      slot,
      segment,
      slot,
      segment,
      slot,
    )[0];
    if (!row) return notFound();
    audit(db, action, reason, segment, slot);
    return json(row);
  }
  if (!["hide", "show", "propose", "approve"].includes(action))
    return invalid();
  const tag = validNonce(env.REPORT_KEY)
    ? await caseTag(env.REPORT_KEY, segment, slot)
    : undefined;
  // Changing either credential retires outstanding proposals, even if
  // the previous reviewer still has a copy of a proposal number.
  const roles =
    action === "propose" || action === "approve"
      ? await digest(JSON.stringify([env.ADMIN_TOKEN, env.APPROVER_TOKEN]))
      : "";
  await env.scheduleCleanup?.();
  return db.atomic(() => {
    const old = hiddenState(db, segment, slot);
    if (old === "erased" || !present(db, segment, slot)) return notFound();
    if (action === "propose") {
      if (
        old !== "hidden" ||
        !env.APPROVER_TOKEN ||
        env.APPROVER_TOKEN.length < 32 ||
        env.APPROVER_TOKEN === env.ADMIN_TOKEN
      )
        return conflict();
      const proposal = nonce();
      db.run(
        "INSERT OR REPLACE INTO erase_requests VALUES (?,?,?,?,?,?)",
        segment,
        slot,
        proposal,
        roles,
        reason,
        Date.now(),
      );
      audit(db, action, reason, segment, slot);
      return json({ proposal }, 201);
    }
    if (action === "approve") {
      if (old !== "hidden" || !validNonce(input.proposal)) return conflict();
      const pending = db.all(
        "SELECT initiator FROM erase_requests WHERE segment=? AND slot=? AND proposal=? AND reason=? AND created>?",
        segment,
        slot,
        input.proposal,
        reason,
        Date.now() - day,
      )[0];
      if (!pending || pending.initiator !== roles) return conflict();
      protect(db, segment, slot, "erased");
    } else if (action === "hide") protect(db, segment, slot, "hidden");
    else if (old === "hidden")
      db.run(
        "DELETE FROM protection WHERE segment=? AND slot=?",
        segment,
        slot,
      );

    db.run(
      "DELETE FROM erase_requests WHERE segment=? AND slot=?",
      segment,
      slot,
    );
    db.run(
      "DELETE FROM review_flags WHERE segment=? AND slot=?",
      segment,
      slot,
    );
    const state =
      action === "hide" ? "hidden" : action === "show" ? "visible" : "erased";
    if (tag)
      db.run(
        "UPDATE private_cases SET state=?,decision=? WHERE target=?",
        state,
        reason,
        tag,
      );
    audit(db, action, reason, segment, slot);
    return json({ state, revision: control(db).revision });
  });
}
