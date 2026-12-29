type MaybeAsync<T> = T | Promise<T>;
type Row = Record<string, unknown>;
export interface Database {
  prepare(sql: string): {
    bind(...args: (number | string)[]): {
      run(): MaybeAsync<{
        success: boolean;
        meta?: { changes: number | bigint };
      }>;
      all(): MaybeAsync<{ success: boolean; results?: Row[] }>;
    };
  };
}
export interface WriteLimit {
  limit(options: { key: string }): Promise<{ success: boolean }>;
}
export interface ApiBindings {
  DB: Database;
  ASSETS?: { fetch(request: Request): MaybeAsync<Response> };
  WRITE_LIMITER?: WriteLimit;
}

const MAX_BYTES = 5120;
const MAX_TEXT_BYTES = 2048;
const SKY_BLUE = "#83cdf2";
const LINK =
  /(?:[a-z][a-z0-9+.-]*:\/\/|https?:|www\.|(?:[\p{L}\p{N}-]+\.)+(?:[a-z]{2,}\b|한국))/iu;

function json(body: unknown, status = 200, headers = {}) {
  return Response.json(body, {
    status,
    headers: {
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
      ...headers,
    },
  });
}

function unavailable() {
  return json({ error: "unavailable" }, 503);
}

function validSegment(value: unknown): value is number {
  return (
    typeof value === "number" &&
    Number.isInteger(value) &&
    Math.abs(value) <= 1_000_000
  );
}

function readSegment(params: URLSearchParams, name: string) {
  const values = params.getAll(name);
  return values.length === 1 && /^-?\d+$/.test(values[0])
    ? Number(values[0])
    : NaN;
}

async function list(params: URLSearchParams, db: Database) {
  const from = readSegment(params, "from");
  const to = readSegment(params, "to");
  if (
    !validSegment(from) ||
    !validSegment(to) ||
    to < from ||
    to - from >= 21
  ) {
    return json({ error: "invalid_range" }, 400);
  }
  const { success, results } = await db
    .prepare(
      `SELECT segment, slot, color, message, NULL AS ink FROM ribbons WHERE segment BETWEEN ? AND ?
     UNION ALL
     SELECT segment, slot, color, message, NULL AS ink FROM extra WHERE segment BETWEEN ? AND ?
     UNION ALL
     SELECT segment, slot, color, '손글씨' AS message, ink FROM handwriting WHERE segment BETWEEN ? AND ?
     ORDER BY segment, slot`,
    )
    .bind(from, to, from, to, from, to)
    .all();
  if (success === false || !Array.isArray(results)) return unavailable();
  for (const row of results) if (row.ink === null) delete row.ink;
  return json({ ribbons: results });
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

async function readBytes(body: ReadableStream<Uint8Array>) {
  // Content-Length may be absent. Enforce the cap while consuming the stream too.
  const buffer = new Uint8Array(MAX_BYTES);
  let size = 0;
  const reader = body.getReader();
  while (true) {
    const { done, value } = await reader.read();
    if (done) return buffer.subarray(0, size);
    if (size + value.length > MAX_BYTES) {
      await reader.cancel();
      return null;
    }
    buffer.set(value, size);
    size += value.length;
  }
}

async function write(request: Request, db: Database, limiter?: WriteLimit) {
  if (limiter) {
    const key = request.headers.get("CF-Connecting-IP") || "unknown";
    const { success } = await limiter.limit({ key });
    if (!success) return json({ error: "rate_limited" }, 429);
  }
  const type = request.headers
    .get("Content-Type")
    ?.split(";")[0]
    .trim()
    .toLowerCase();
  if (type !== "application/json")
    return json({ error: "unsupported_media_type" }, 415);
  if (Number(request.headers.get("Content-Length")) > MAX_BYTES)
    return json({ error: "too_large" }, 413);
  if (!request.body) return json({ error: "invalid_json" }, 400);
  let input: Record<string, unknown>;
  let largeText =
    Number(request.headers.get("Content-Length")) > MAX_TEXT_BYTES;
  try {
    const bytes = await readBytes(request.body);
    if (!bytes) return json({ error: "too_large" }, 413);
    largeText ||= bytes.length > MAX_TEXT_BYTES;
    const parsed: unknown = JSON.parse(
      new TextDecoder("utf-8", { fatal: true }).decode(bytes),
    );
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed))
      return json({ error: "invalid_ribbon" }, 400);
    input = parsed as Record<string, unknown>;
  } catch {
    return largeText
      ? json({ error: "too_large" }, 413)
      : json({ error: "invalid_json" }, 400);
  }

  const ink = input.ink;
  const hand = ink !== undefined;
  if (!hand && largeText) return json({ error: "too_large" }, 413);
  const { segment, slot } = input ?? {};
  const color =
    typeof input?.color === "string" ? input.color.toLowerCase() : "";
  if (
    !validSegment(segment) ||
    typeof slot !== "number" ||
    !Number.isInteger(slot) ||
    slot < 0 ||
    slot > 191 ||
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

  // A single statement reserves the slot. The migration ignores occupied keys atomically.
  const result = await db
    .prepare(
      hand
        ? "INSERT INTO handwriting (segment, slot, color, ink) VALUES (?, ?, ?, ?)"
        : slot < 96
          ? "INSERT INTO ribbons (segment, slot, color, message) VALUES (?, ?, ?, ?)"
          : "INSERT INTO extra (segment, slot, color, message) VALUES (?, ?, ?, ?)",
    )
    .bind(segment, slot, color, hand ? ink : message)
    .run();
  if (result.success === false) return unavailable();
  if (result.meta?.changes === 0) return json({ error: "occupied" }, 409);
  if (result.meta?.changes !== 1) return unavailable();
  const ribbon = { segment, slot, color, message, ...(hand ? { ink } : {}) };
  return json({ ribbon }, 201);
}

export default {
  async fetch(request: Request, env: ApiBindings): Promise<Response> {
    const url = new URL(request.url);
    if (url.pathname !== "/api/ribbons")
      return env.ASSETS?.fetch(request) ?? new Response(null, { status: 404 });
    const origin = request.headers.get("Origin");
    const site = request.headers.get("Sec-Fetch-Site");
    if (
      (origin !== null && origin !== url.origin) ||
      (site && site !== "same-origin" && site !== "none")
    ) {
      return json({ error: "forbidden" }, 403);
    }
    try {
      if (request.method === "GET") return await list(url.searchParams, env.DB);
      if (request.method === "POST")
        return await write(request, env.DB, env.WRITE_LIMITER);
      return json({ error: "method_not_allowed" }, 405, { Allow: "GET, POST" });
    } catch {
      return unavailable();
    }
  },
};
