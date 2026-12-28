const MAX_BYTES = 2048;
const SKY_BLUE = '#83cdf2';
const LINK = /(?:[a-z][a-z0-9+.-]*:\/\/|https?:|www\.|(?:[\p{L}\p{N}-]+\.)+(?:[a-z]{2,}\b|한국))/iu;

function json(body, status = 200, headers = {}) {
  return Response.json(body, {
    status,
    headers: { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', ...headers },
  });
}

function unavailable() {
  return json({ error: 'unavailable' }, 503);
}

function validSegment(value) {
  return Number.isInteger(value) && Math.abs(value) <= 1_000_000;
}

function readSegment(params, name) {
  const values = params.getAll(name);
  return values.length === 1 && /^-?\d+$/.test(values[0]) ? Number(values[0]) : NaN;
}

async function list(params, db) {
  const from = readSegment(params, 'from');
  const to = readSegment(params, 'to');
  if (!validSegment(from) || !validSegment(to) || to < from || to - from >= 21) {
    return json({ error: 'invalid_range' }, 400);
  }
  const { success, results } = await db.prepare(
    `SELECT segment, slot, color, message FROM ribbons WHERE segment BETWEEN ? AND ?
     UNION ALL
     SELECT segment, slot, color, message FROM extra WHERE segment BETWEEN ? AND ?
     ORDER BY segment, slot`
  ).bind(from, to, from, to).all();
  if (success === false || !Array.isArray(results)) return unavailable();
  return json({ ribbons: results });
}

function validMessage(message) {
  return [...message].length <= 80
    && /[^\p{White_Space}\p{Default_Ignorable_Code_Point}\p{M}\u2800]/u.test(message)
    && !/[\p{Cc}\p{Cs}\p{Zl}\p{Zp}\p{Bidi_Control}\u200b\ufeff]/u.test(message)
    && !LINK.test(message.normalize('NFKC'));
}

async function readBytes(body) {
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

async function write(request, db, limiter) {
  if (limiter) {
    const key = request.headers.get('CF-Connecting-IP') || 'unknown';
    const { success } = await limiter.limit({ key });
    if (!success) return json({ error: 'rate_limited' }, 429);
  }
  const type = request.headers.get('Content-Type')?.split(';')[0].trim().toLowerCase();
  if (type !== 'application/json') return json({ error: 'unsupported_media_type' }, 415);
  if (Number(request.headers.get('Content-Length')) > MAX_BYTES) return json({ error: 'too_large' }, 413);
  if (!request.body) return json({ error: 'invalid_json' }, 400);
  let input;
  try {
    const bytes = await readBytes(request.body);
    if (!bytes) return json({ error: 'too_large' }, 413);
    input = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
  } catch {
    return json({ error: 'invalid_json' }, 400);
  }

  const { segment, slot } = input ?? {};
  const color = typeof input?.color === 'string' ? input.color.toLowerCase() : '';
  if (!validSegment(segment) || !Number.isInteger(slot) || slot < 0 || slot > 191
    || !/^#[0-9a-f]{6}$/.test(color) || ((slot < 32 || slot > 47) && color !== SKY_BLUE)) {
    return json({ error: 'invalid_ribbon' }, 400);
  }
  const message = typeof input.message === 'string' ? input.message.trim() : '';
  if (!validMessage(message)) return json({ error: 'invalid_message' }, 400);

  // A single statement reserves the slot. The migration ignores occupied keys atomically.
  const result = await db.prepare(
    slot < 96
      ? 'INSERT INTO ribbons (segment, slot, color, message) VALUES (?, ?, ?, ?)'
      : 'INSERT INTO extra (segment, slot, color, message) VALUES (?, ?, ?, ?)'
  ).bind(segment, slot, color, message).run();
  if (result.success === false) return unavailable();
  if (result.meta.changes === 0) return json({ error: 'occupied' }, 409);
  if (result.meta.changes !== 1) return unavailable();
  return json({ ribbon: { segment, slot, color, message } }, 201);
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname !== '/api/ribbons') return env.ASSETS.fetch(request);
    const origin = request.headers.get('Origin');
    const site = request.headers.get('Sec-Fetch-Site');
    if ((origin !== null && origin !== url.origin) || (site && site !== 'same-origin' && site !== 'none')) {
      return json({ error: 'forbidden' }, 403);
    }
    try {
      if (request.method === 'GET') return await list(url.searchParams, env.DB);
      if (request.method === 'POST') return await write(request, env.DB, env.WRITE_LIMITER);
      return json({ error: 'method_not_allowed' }, 405, { Allow: 'GET, POST' });
    } catch {
      return unavailable();
    }
  },
};
