import assert from 'node:assert/strict';
import { mkdtempDisposableSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { Miniflare, convertV4MiniflareOptions } from 'miniflare';
import { bundleWorker } from '../scripts/worker.mjs';

test('운영 번들에서 한 자리의 글을 지키고 Durable Object 재시작 뒤에도 읽는다', async (t) => {
  const script = await bundleWorker();
  const dir = mkdtempDisposableSync(join(tmpdir(), 'memorial-'));
  t.after(() => dir.remove());
  const boot = () => new Miniflare(convertV4MiniflareOptions({
    script, modules: true, cf: false, compatibilityDate: '2026-01-15',
    resourcePersistencePath: dir.path,
    durableObjects: { RIBBONS: { className: 'MemorialRibbons', useSQLite: true } },
    ratelimits: { WRITE_LIMITER: { namespace_id: '1229', simple: { limit: 3, period: 60 } } },
  }));
  const url = 'https://memorial.example/api/ribbons';
  let runtime = boot();
  t.after(() => runtime.dispose());
  const post = (message) => runtime.dispatchFetch(url, {
    method: 'POST',
    headers: { Origin: new URL(url).origin, 'Content-Type': 'application/json' },
    body: JSON.stringify({ segment: -1, slot: 32, color: '#ff0baa', message }),
  });
  const read = async () => (await runtime.dispatchFetch(url + '?from=-1&to=1')).json();
  assert.deepEqual(await read(), { ribbons: [] });
  const race = await Promise.all([post('시험 A'), post('시험 B')]);
  assert.deepEqual(race.map((r) => r.status).sort(), [201, 409]);
  const { ribbon } = await race.find((r) => r.status === 201).json();
  assert.deepEqual(await read(), { ribbons: [ribbon] });
  assert.equal((await post('🤍'.repeat(81))).status, 400);
  assert.equal((await post('시험 C')).status, 429);
  await runtime.dispose();
  runtime = boot();
  assert.deepEqual(await read(), { ribbons: [ribbon] });
  assert.equal((await post('시험 D')).status, 409);
});
