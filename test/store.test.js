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

test('구간 번호는 양 끝을 포함해 최대 21개까지 정수로 지정한다', async (t) => {
  const { request } = setup(t);
  for (const query of ['from=-1000000&to=-999980', 'from=1000000&to=1000000', 'from=-10&to=10']) {
    assert.equal((await request('?' + query)).status, 200, query);
  }
  for (const query of [
    '', 'to=5', 'from=5', 'from=&to=0', 'from=1&to=0', 'from=-10&to=11',
    'from=-1000001&to=-1000000', 'from=1000000&to=1000001', 'from=0&to=0.5',
    'from=1e2&to=101', 'from=0&from=1&to=1', 'from=0&to=0&to=0',
  ]) {
    const response = await request('?' + query);
    assert.equal(response.status, 400, query);
    assert.deepEqual(await response.json(), { error: 'invalid_range' });
  }
});

test('기존 리본은 하늘색만, 새 리본은 여섯 자리 색상값을 허용한다', async (t) => {
  const { post } = setup(t);
  for (const invalid of [
    null, {}, [], { ...ribbon, segment: '-2' }, { ...ribbon, segment: -1000001 },
    { ...ribbon, segment: 1000001 }, { ...ribbon, segment: 0.1 }, { ...ribbon, slot: null },
    { ...ribbon, slot: '0' }, { ...ribbon, slot: -1 }, { ...ribbon, slot: 48 },
    { ...ribbon, slot: 0.5 }, { ...ribbon, slot: 31, color: '#ffffff' },
    { ...ribbon, slot: 32, color: 'white' }, { ...ribbon, slot: 32, color: '#fff' },
    { ...ribbon, slot: 32, color: '#00000z' }, { ...ribbon, color: ['#83cdf2'] },
  ]) {
    const response = await post(invalid);
    assert.equal(response.status, 400, JSON.stringify(invalid));
    assert.deepEqual(await response.json(), { error: 'invalid_ribbon' });
  }
  for (const entry of [
    { ...ribbon, segment: -1000000, slot: 31, color: '#83CDF2' },
    { ...ribbon, segment: 1000000, slot: 32, color: '#FF00AB' },
  ]) {
    const response = await post(entry);
    assert.equal(response.status, 201);
    assert.deepEqual((await response.json()).ribbon, { ...entry, color: entry.color.toLowerCase() });
  }
});

test('공백을 정리하고 유니코드 코드 포인트 단위로 80자까지 보관한다', async (t) => {
  const { post } = setup(t);
  for (const message of [
    '', '  ', null, 123, '\u3164', '\u200d\ufe0f', '\ud800', '🤍'.repeat(81),
    '기억\u0000합니다', '기억\n합니다', '기억\u202e합니다', '기억\u2028합니다',
    'https://example.org', 'WWW.example.net', '광고 example.com/경로', 'ｈｔｔｐ：／／example.org',
  ]) {
    const response = await post({ ...ribbon, message });
    assert.equal(response.status, 400, JSON.stringify(message));
    assert.deepEqual(await response.json(), { error: 'invalid_message' });
  }
  const message = '🤍'.repeat(80);
  const response = await post({ ...ribbon, message: '  ' + message + '  ' });
  assert.equal(response.status, 201);
  assert.equal((await response.json()).ribbon.message, message);
  const text = "12.29 · '기억하겠습니다' 🕊️";
  assert.equal((await post({ ...ribbon, slot: 1, message: text })).status, 201);
});

test('잘못된 JSON과 UTF-8, 다른 콘텐츠 유형 및 2 KiB 초과 스트림을 거절한다', async (t) => {
  const { request } = setup(t);
  const raw = (body, headers = {}) => request('', {
    method: 'POST', headers: { 'Content-Type': 'application/json; charset=utf-8', ...headers },
    body, duplex: 'half',
  });
  assert.equal((await raw('{}', { 'Content-Type': 'text/plain' })).status, 415);
  assert.equal((await raw('{"message":')).status, 400);
  const encoded = new TextEncoder().encode(JSON.stringify(ribbon));
  const malformed = encoded.slice();
  malformed[encoded.length - 3] = 0xff;
  assert.equal((await raw(malformed)).status, 400);
  assert.equal((await raw(encoded, { 'Content-Length': '2049' })).status, 413);
  const stream = new ReadableStream({
    start(controller) {
      controller.enqueue(encoded);
      controller.enqueue(new Uint8Array(2049 - encoded.length).fill(32));
      controller.close();
    },
  });
  assert.equal((await raw(stream)).status, 413);
  assert.equal((await raw(JSON.stringify(ribbon) + ' '.repeat(2048 - encoded.length))).status, 201);
});
