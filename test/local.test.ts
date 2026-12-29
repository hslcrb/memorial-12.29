import assert from "node:assert/strict";
import test from "node:test";
import { preview } from "../scripts/preview.ts";
import { localServer } from "../worker/local.ts";
test("개발 서버와 Next 정적 미리보기에서 같은 리본 API를 독립된 메모리 DB로 실행한다", async (t) => {
  for (const start of [
    () =>
      localServer((_, res) => {
        res.end("next dev");
      }),
    () => preview(),
  ]) {
    await t.test("loopback", async (t) => {
      const server = await start();
      t.after(() => server.close());
      const origin = server.url;
      const url = origin + "/api/ribbons";
      const read = () => fetch(url + "?from=-1&to=1");
      const post = (body: string, source = origin) =>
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
      assert.deepEqual(await (await read()).json(), {
        ribbons: [],
        revision: 0,
      });
      assert.equal((await post(body, "https://other.example")).status, 403);
      assert.equal((await post(" ".repeat(2049))).status, 413);
      assert.equal((await post(body)).status, 201);
      assert.equal((await post(body)).status, 409);
      assert.deepEqual(await (await read()).json(), {
        ribbons: [ribbon],
        revision: 1,
      });
    });
  }
});
