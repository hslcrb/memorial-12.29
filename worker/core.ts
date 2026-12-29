export type Row = Record<string, unknown>;
export type Value = number | string;
export interface Database {
  all(query: string, ...params: Value[]): Row[];
  run(query: string, ...params: Value[]): number;
  atomic<T>(task: () => T): T;
}

export interface WriteLimit {
  limit(options: { key: string }): Promise<{ success: boolean }>;
}
export interface Access {
  READ_LIMITER?: WriteLimit;
  WRITE_LIMITER?: WriteLimit;
  REPORT_LIMITER?: WriteLimit;
  ADMIN_LIMITER?: WriteLimit;
  CHALLENGE_LIMITER?: WriteLimit;
  TURNSTILE_SITE_KEY?: string;
  TURNSTILE_SECRET?: string;
  ADMIN_TOKEN?: string;
  APPROVER_TOKEN?: string;
  REPORT_KEY?: string;
}

export interface ApiBindings extends Access {
  DB: Database;
  ASSETS?: { fetch(request: Request): Response | Promise<Response> };
  scheduleCleanup?: () => Promise<void>;
  metrics?: Metrics;
}

export class Metrics {
  // Per-object, since boot. Never persist a per-request log or address.
  readonly since = Date.now();
  readonly read = { total: 0, limited: 0, failed: 0, ms: 0, notModified: 0 };
  readonly write = { total: 0, limited: 0, failed: 0, ms: 0, notModified: 0 };

  record(method: string, status: number, elapsed: number) {
    const count = method === "GET" ? this.read : this.write;
    count.total++;
    count.ms += elapsed;
    if (status === 304) count.notModified++;
    if (status === 429) count.limited++;
    if (status >= 500) count.failed++;
  }
}
export function json(body: unknown, status = 200, headers = {}) {
  return Response.json(body, {
    status,
    headers: {
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
      "Referrer-Policy": "no-referrer",
      ...headers,
    },
  });
}

export function unavailable() {
  return json({ error: "unavailable" }, 503, { "Retry-After": "30" });
}

export function validSegment(value: unknown): value is number {
  return (
    typeof value === "number" &&
    Number.isInteger(value) &&
    Math.abs(value) <= 1_000_000
  );
}

export function validSlot(value: unknown): value is number {
  return (
    typeof value === "number" &&
    Number.isInteger(value) &&
    value >= 0 &&
    value < 192
  );
}

export function control(db: Database) {
  const row = db.all("SELECT revision,paused FROM shore_control WHERE id=1")[0];
  if (!row || !Number.isSafeInteger(row.revision))
    throw Error("Missing revision");
  return { revision: Number(row.revision), paused: row.paused !== 0 };
}

async function readBytes(body: ReadableStream<Uint8Array>, limit: number) {
  const buffer = new Uint8Array(limit);
  let size = 0;
  const reader = body.getReader();
  while (true) {
    const { done, value } = await reader.read();
    if (done) return buffer.subarray(0, size);
    if (size + value.length > limit) {
      await reader.cancel();
      return null;
    }
    buffer.set(value, size);
    size += value.length;
  }
}
export async function inputOf(
  request: Request,
  ribbon = false,
): Promise<Row | Response> {
  const type = request.headers
    .get("Content-Type")
    ?.split(";")[0]
    .trim()
    .toLowerCase();
  if (type !== "application/json")
    return json({ error: "unsupported_media_type" }, 415);
  const limit = ribbon ? 5120 : 1024;
  const tooLarge = () => json({ error: "too_large" }, 413);
  const length = Number(request.headers.get("Content-Length"));
  if (length > limit) return tooLarge();
  if (!request.body) return json({ error: "invalid_json" }, 400);
  let largeText = length > 2048;
  try {
    const bytes = await readBytes(request.body, limit);
    if (!bytes) return tooLarge();
    largeText ||= bytes.length > 2048;
    const input: unknown = JSON.parse(
      new TextDecoder("utf-8", { fatal: true }).decode(bytes),
    );
    if (!input || typeof input !== "object" || Array.isArray(input))
      return json(
        { error: ribbon ? "invalid_ribbon" : "invalid_request" },
        400,
      );
    if (largeText && !("ink" in input)) return tooLarge();
    return input as Row;
  } catch {
    return largeText ? tooLarge() : json({ error: "invalid_json" }, 400);
  }
}
export function tooMany() {
  return json({ error: "rate_limited" }, 429, { "Retry-After": "60" });
}
export function notFound() {
  return json({ error: "not_found" }, 404);
}
