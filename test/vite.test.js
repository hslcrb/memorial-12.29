import assert from "node:assert/strict";
import test from "node:test";
import { createServer, preview } from "vite";

test("개발 서버와 빌드 미리보기에서 같은 리본 API를 독립된 메모리 DB로 실행한다", async (t) => {
  const previous = process.env.MEMORIAL_DB;
  process.env.MEMORIAL_DB = ":memory:";
  t.after(() => {
    if (previous === undefined) delete process.env.MEMORIAL_DB;
    else process.env.MEMORIAL_DB = previous;
  });

  const local = { host: "127.0.0.1", port: 0 };
  const config = {
    logLevel: "silent",
    server: { ...local, watch: null, hmr: false },
    preview: local,
    optimizeDeps: { noDiscovery: true },
  };
  for (const start of [createServer, preview]) {
    await t.test(start.name, async (t) => {
      const server = await start(config);
      t.after(() => server.close());
      if (start === createServer) await server.listen();

      const origin = "http://127.0.0.1:" + server.httpServer.address().port;
      const url = origin + "/api/ribbons";
      const read = () => fetch(url + "?from=-1&to=1");
      const post = (body, source = origin) =>
        fetch(url, {
          method: "POST",
          headers: { Origin: source, "Content-Type": "application/json" },
          body,
        });
      const ribbon = {
        segment: -1,
        slot: 32,
        color: "#543210",
        message: "로컬 시험",
      };
      const body = JSON.stringify(ribbon);
      assert.deepEqual(await (await read()).json(), { ribbons: [] });
      assert.equal((await post(body, "https://other.example")).status, 403);
      assert.equal((await post(" ".repeat(2049))).status, 413);
      assert.equal((await post(body)).status, 201);
      assert.equal((await post(body)).status, 409);
      assert.deepEqual(await (await read()).json(), { ribbons: [ribbon] });
    });
  }
});
