import {
  control,
  inputOf,
  json,
  unavailable,
  tooMany,
  validSegment,
  validSlot,
  type Access,
  type ApiBindings,
  type Database,
} from "./core.ts";
import { privateRequest, reviewHint } from "./protection.ts";
export type { Database, ApiBindings, WriteLimit } from "./core.ts";

const SKY_BLUE = "#83cdf2";
const LINK =
  /(?:[a-z][a-z0-9+.-]*:\/\/|https?:|www\.|(?:[\p{L}\p{N}-]+\.)+(?:[a-z]{2,}\b|한국))/iu;

function readSegment(params: URLSearchParams, name: string) {
  const values = params.getAll(name);
  return values.length === 1 && /^-?\d+$/.test(values[0])
    ? Number(values[0])
    : NaN;
}

function list(request: Request, params: URLSearchParams, db: Database) {
  const from = readSegment(params, "from"),
    to = readSegment(params, "to");
  if (!validSegment(from) || !validSegment(to) || to < from || to - from >= 21)
    return json({ error: "invalid_range" }, 400);
  const snapshot = db.atomic(() => {
    const { revision } = control(db);
    const stamp =
      db.all(
        "SELECT MAX(revision) AS last FROM segment_changes WHERE segment BETWEEN ? AND ?",
        from,
        to,
      )[0].last ?? 0;
    const etag = 'W/"shore-2:' + from + ":" + to + ":" + stamp + '"';
    const headers = {
      ETag: etag,
      "X-Ribbon-Revision": String(revision),
      "Cache-Control": "no-store",
    };
    // Only accept a validator for this exact inclusive range. Never use '*'
    // to infer that a client has already seen the latest protection decision.
    if (request.headers.get("If-None-Match") === etag) return { headers };
    const ribbons = db.all(
      `
      WITH entries AS (
        SELECT segment,slot,color,message,NULL AS ink FROM ribbons WHERE segment BETWEEN ? AND ?
        UNION ALL SELECT segment,slot,color,message,NULL AS ink FROM extra WHERE segment BETWEEN ? AND ?
        UNION ALL SELECT segment,slot,color,'손글씨' AS message,ink FROM handwriting WHERE segment BETWEEN ? AND ?
      )
      SELECT segment,slot,color,message,ink,0 AS hidden FROM entries e
      WHERE NOT EXISTS(SELECT 1 FROM protection p WHERE p.segment=e.segment AND p.slot=e.slot)
      UNION ALL
      SELECT segment,slot,'#83cdf2','비공개 리본',NULL,1 FROM protection WHERE segment BETWEEN ? AND ?
      ORDER BY segment,slot`,
      from,
      to,
      from,
      to,
      from,
      to,
      from,
      to,
    );
    return { headers, ribbons, revision };
  });
  if (!snapshot.ribbons)
    return new Response(null, { status: 304, headers: snapshot.headers });
  for (const row of snapshot.ribbons) {
    if (row.ink === null) delete row.ink;
    if (row.hidden) row.hidden = true;
    else delete row.hidden;
  }
  return json(
    { ribbons: snapshot.ribbons, revision: snapshot.revision },
    200,
    snapshot.headers,
  );
}

function validMessage(message: string) {
  return (
    [...message].length <= 80 &&
    /[^\p{White_Space}\p{Default_Ignorable_Code_Point}\p{M}\u2800]/u.test(
      message,
    ) &&
    !/[\p{Cc}\p{Cs}\p{Zl}\p{Zp}\p{Bidi_Control}\u200b\ufeff]/u.test(message) &&
    !LINK.test(message.normalize("NFKC"))
  );
}

// Three base64url characters encode one 10-bit x and 8-bit y. Stroke
// separators are unambiguous. No markup, image URL, time or pen IDs.
function validInk(ink: unknown): ink is string {
  if (typeof ink !== "string" || !/^[01][A-Za-z0-9._-]{3,4627}$/.test(ink))
    return false;
  const strokes = ink.slice(1).split(".");
  if (strokes.length > 128 || strokes.some((s) => !s.length || s.length % 3))
    return false;
  return (ink.length - strokes.length) / 3 <= 1500;
}

async function challenge(request: Request, env: Access) {
  const siteKey = env.TURNSTILE_SITE_KEY;
  if (!env.CHALLENGE_LIMITER || !siteKey || !env.TURNSTILE_SECRET) return;
  const key = request.headers.get("CF-Connecting-IP") || "unknown";
  if ((await env.CHALLENGE_LIMITER.limit({ key })).success) return;
  const token = request.headers.get("X-Turnstile-Token");
  if (token && token.length <= 2048) {
    // Never send a message, ink, user IP or our URL to the verifier.
    const response = await fetch(
      "https://challenges.cloudflare.com/turnstile/v0/siteverify",
      {
        method: "POST",
        body: new URLSearchParams({
          secret: env.TURNSTILE_SECRET,
          response: token,
        }),
        signal: AbortSignal.timeout(6000),
        redirect: "error",
      },
    );
    if (!response.ok) return unavailable();
    const result = (await response.json()) as {
      success?: boolean;
      hostname?: string;
      action?: string;
    };
    if (
      result.success === true &&
      result.action === "ribbon" &&
      result.hostname === new URL(request.url).hostname
    )
      return;
  }
  return json({ error: "challenge", siteKey }, 403);
}

async function write(request: Request, env: ApiBindings) {
  const input = await inputOf(request, true);
  if (input instanceof Response) return input;
  const ink = input.ink;
  const hand = ink !== undefined;
  const { segment, slot } = input ?? {};
  const color =
    typeof input?.color === "string" ? input.color.toLowerCase() : "";
  if (
    !validSegment(segment) ||
    !validSlot(slot) ||
    !/^#[0-9a-f]{6}$/.test(color) ||
    ((slot < 32 || slot > 47) && color !== SKY_BLUE)
  ) {
    return json({ error: "invalid_ribbon" }, 400);
  }
  const message = hand
    ? "손글씨"
    : typeof input.message === "string"
      ? input.message.trim()
      : "";
  if (hand && (input.message !== undefined || !validInk(ink)))
    return json({ error: "invalid_message" }, 400);
  if (!hand && !validMessage(message))
    return json({ error: "invalid_message" }, 400);

  const db = env.DB;
  const verify = await challenge(request, env);
  if (verify) return verify;
  const flag = hand ? "" : reviewHint(message);
  if (flag) await env.scheduleCleanup?.();
  return db.atomic(() => {
    if (control(db).paused)
      return json({ error: "paused" }, 503, { "Retry-After": "60" });
    const changes = db.run(
      hand
        ? "INSERT INTO handwriting (segment, slot, color, ink) VALUES (?, ?, ?, ?)"
        : slot < 96
          ? "INSERT INTO ribbons (segment, slot, color, message) VALUES (?, ?, ?, ?)"
          : "INSERT INTO extra (segment, slot, color, message) VALUES (?, ?, ?, ?)",
      segment,
      slot,
      color,
      hand ? ink : message,
    );
    if (changes === 0) return json({ error: "occupied" }, 409);
    if (changes !== 1) throw Error("Unexpected reservation outcome");
    if (flag)
      db.run(
        "INSERT INTO review_flags (segment,slot,code,created) VALUES(?,?,?,?)",
        segment,
        slot,
        flag,
        Date.now(),
      );
    const ribbon = { segment, slot, color, message, ...(hand ? { ink } : {}) };
    return json({ ribbon, revision: control(db).revision }, 201);
  });
}

export function isApi(path: string) {
  return [
    "/api/ribbons",
    "/api/reports",
    "/api/status",
    "/api/appeals",
    "/api/admin",
  ].includes(path);
}

// Runs on the edge before contacting storage. Reading never initiates a
// challenge. A shared network has independent read/write/report budgets.
export async function admission(request: Request, env: Access) {
  const url = new URL(request.url);
  const origin = request.headers.get("Origin");
  const site = request.headers.get("Sec-Fetch-Site");
  if (
    (origin !== null && origin !== url.origin) ||
    (site && site !== "same-origin" && site !== "none")
  )
    return json({ error: "forbidden" }, 403);
  const ribbon = url.pathname === "/api/ribbons";
  if (request.method !== "POST" && !(ribbon && request.method === "GET"))
    return json({ error: "method_not_allowed" }, 405, {
      Allow: ribbon ? "GET, POST" : "POST",
    });
  if (request.method === "POST" && url.search)
    return json({ error: "invalid_request" }, 400);
  const limiter = ribbon
    ? request.method === "GET"
      ? env.READ_LIMITER
      : env.WRITE_LIMITER
    : url.pathname === "/api/admin"
      ? env.ADMIN_LIMITER
      : env.REPORT_LIMITER;
  if (limiter) {
    const key = request.headers.get("CF-Connecting-IP") || "unknown";
    if (!(await limiter.limit({ key })).success) return tooMany();
  }
}

export async function handleApi(
  request: Request,
  env: ApiBindings,
  admitted = false,
) {
  const url = new URL(request.url);
  const start = Date.now();
  let result: Response;
  try {
    const denied = admitted ? undefined : await admission(request, env);
    if (denied) result = denied;
    else if (url.pathname === "/api/ribbons")
      result =
        request.method === "GET"
          ? list(request, url.searchParams, env.DB)
          : await write(request, env);
    else result = await privateRequest(request, url.pathname, env);
  } catch {
    result = unavailable();
  }
  if (url.pathname === "/api/ribbons")
    env.metrics?.record(request.method, result.status, Date.now() - start);
  return result;
}

export default {
  async fetch(request: Request, env: ApiBindings): Promise<Response> {
    if (!isApi(new URL(request.url).pathname))
      return env.ASSETS?.fetch(request) ?? new Response(null, { status: 404 });
    return handleApi(request, env);
  },
};
