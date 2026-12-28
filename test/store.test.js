import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import worker from '../worker/index.js';

const endpoint = 'https://memorial.example/api/ribbons';
const ribbon = { segment: -2, slot: 0, color: '#83cdf2', message: '잊지 않겠습니다.' };

function setup(t) {
  const sqlite = new DatabaseSync(':memory:');
  t.after(() => sqlite.close());
  sqlite.exec(readFileSync(new URL('../migrations/0001_ribbons.sql', import.meta.url), 'utf8'));

  // Exercise the migration and the Worker's actual SQL behind the D1 methods it uses.
  const DB = {
    prepare(sql) {
      const statement = sqlite.prepare(sql);
      return {
        bind(...values) {
          return {
            async run() {
              return { success: true, meta: statement.run(...values) };
            },
            async all() {
              return { success: true, results: statement.all(...values) };
            },
          };
        },
      };
    },
  };
  const env = { DB };
  const request = (suffix, options) => worker.fetch(new Request(endpoint + suffix, options), env);
  const post = (body, headers = {}) => request('', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...headers },
    body: JSON.stringify(body),
  });
  return { request, post, sqlite, env };
}

test('빈 구간을 읽고 기존 리본과 새 리본에 쓴 글을 위치순으로 불러온다', async (t) => {
  const { request, post } = setup(t);
  const get = () => request('?from=-2&to=0');
  assert.deepEqual(await (await get()).json(), { ribbons: [] });
  const added = { segment: 0, slot: 47, color: '#ffeedd', message: '기억할게요 🤍' };
  for (const entry of [added, ribbon]) {
    const response = await post(entry);
    assert.equal(response.status, 201);
    assert.deepEqual(await response.json(), { ribbon: entry });
  }
  const response = await get();
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { ribbons: [ribbon, added] });
  assert.deepEqual(await (await request('?from=0&to=0')).json(), { ribbons: [added] });
});

test('같은 자리에 동시에 글을 남기면 하나만 기록하고 나머지는 409로 알린다', async (t) => {
  const { request, post } = setup(t);
  const entries = Array.from({ length: 12 }, (_, i) => ({ ...ribbon, message: '기억합니다 ' + i }));
  const results = await Promise.all(entries.map((entry) => post(entry)));
  assert.equal(results.filter((r) => r.status === 201).length, 1);
  const winner = entries[results.findIndex((r) => r.status === 201)];
  for (const response of results.filter((r) => r.status !== 201)) {
    assert.equal(response.status, 409);
    assert.deepEqual(await response.json(), { error: 'occupied' });
  }
  assert.deepEqual(await (await request('?from=-2&to=-2')).json(), { ribbons: [winner] });
});

test('데이터베이스에서도 수정, 삭제, 같은 자리의 교체를 막는다', async (t) => {
  const { sqlite, post } = setup(t);
  assert.equal((await post(ribbon)).status, 201);
  assert.throws(() => sqlite.exec("UPDATE ribbons SET message = '수정'"), /append-only/);
  assert.throws(() => sqlite.exec('DELETE FROM ribbons'), /append-only/);
  sqlite.exec("INSERT OR REPLACE INTO ribbons (segment, slot, color, message) VALUES (-2, 0, '#83cdf2', '교체')");
  assert.equal(sqlite.prepare('SELECT message FROM ribbons').get().message, ribbon.message);
});
