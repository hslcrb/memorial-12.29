function json(body, status = 200) {
  return Response.json(body, {
    status,
    headers: { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' },
  });
}

async function list(params, db) {
  const { results } = await db.prepare(
    'SELECT segment, slot, color, message FROM ribbons WHERE segment BETWEEN ? AND ? ORDER BY segment, slot'
  ).bind(Number(params.get('from')), Number(params.get('to'))).all();
  return json({ ribbons: results });
}

async function write(request, db) {
  const { segment, slot, color, message } = await request.json();
  // A single statement reserves the slot. The migration ignores occupied keys atomically.
  const result = await db.prepare(
    'INSERT INTO ribbons (segment, slot, color, message) VALUES (?, ?, ?, ?)'
  ).bind(segment, slot, color, message).run();
  if (result.meta.changes === 0) return json({ error: 'occupied' }, 409);
  return json({ ribbon: { segment, slot, color, message } }, 201);
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname !== '/api/ribbons') return env.ASSETS.fetch(request);
    try {
      if (request.method === 'GET') return await list(url.searchParams, env.DB);
      if (request.method === 'POST') return await write(request, env.DB);
      return json({ error: 'method_not_allowed' }, 405);
    } catch {
      return json({ error: 'unavailable' }, 503);
    }
  },
};
