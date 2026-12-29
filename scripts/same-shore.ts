// Two independent, stationary visitors on one ephemeral, local shoreline.
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { chromium, type Page, type Request } from "playwright";
import { preview } from "./preview.ts";

const server = await preview();
const url = server.url;
const browser = await chromium.launch({
  executablePath:
    process.env.CHROMIUM ||
    (existsSync("/usr/bin/chromium") ? "/usr/bin/chromium" : undefined),
  args: ["--enable-unsafe-swiftshader"],
});

const errors: string[] = [];
const api: Request[] = [];
async function visitor() {
  // browser.newPage() creates an isolated context, with no shared client storage.
  const page = await browser.newPage({
    viewport: { width: 680, height: 490 },
    reducedMotion: "reduce",
  });
  page.setDefaultTimeout(90000);
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("websocket", () => errors.push("unexpected socket"));
  page.on("request", (r) => {
    const u = new URL(r.url());
    if (
      ["fetch", "xhr", "eventsource"].includes(r.resourceType()) &&
      u.protocol === "http:" &&
      !u.pathname.endsWith(".bin") &&
      !u.pathname.endsWith(".glb")
    ) {
      api.push(r);
    }
  });
  const loaded = page.waitForResponse(
    (r) => r.url().includes("/api/ribbons?") && r.ok(),
  );
  await page.goto(url);
  await loaded;
  await page.locator("[data-ready]").waitFor();
  return page;
}
const posts = () =>
  api.filter((r) => r.method() === "POST").map((r) => r.postDataJSON());
function observe(page: Page, message: string) {
  return page.waitForResponse(
    async (r) =>
      r.url().includes("/api/ribbons?") &&
      r.ok() &&
      (await r.json()).ribbons.some(
        (row: { message: string }) => row.message === message,
      ),
  );
}
async function draft(page: Page, name: RegExp, message: string) {
  await page.keyboard.press("n");
  await page.getByRole("button", { name }).click();
  await page.locator("#text").fill(message);
  await page.locator("#review").click();
}
async function save(page: Page) {
  await page.locator("#save").click();
  await page.locator("#sheet").waitFor({ state: "hidden" });
}

try {
  const first = "첫 번째 장소 확인용 글",
    second = "두 번째 장소 확인용 글";
  const a = await visitor(),
    b = await visitor();
  assert.notEqual(a.context(), b.context());
  await draft(a, /보라/, first);
  await draft(b, /노랑/, second);
  const seenByB = observe(b, first);
  await save(a);
  await seenByB;
  assert.equal(await b.locator("blockquote").textContent(), second);
  assert.equal(await b.locator("#title").textContent(), "한 번 더 읽어 보세요");
  await b.locator("#save").click();
  await b.locator("#error").filter({ hasText: "먼저 글이" }).waitFor();
  assert.equal(await b.locator("#text").inputValue(), second);
  assert.equal(
    await b.getByRole("button", { name: /노랑/ }).getAttribute("aria-pressed"),
    "true",
  );
  assert.equal(posts().length, 1);
  console.log(
    "An incoming inscription preserves the other visitor's draft and does not post it.",
  );
  const seenByA = observe(a, second);
  await b.locator("#review").click();
  await save(b);
  await seenByA;
  await a.keyboard.press("Shift+BracketRight");
  await a.locator("#word").filter({ hasText: second }).waitFor();
  await a.keyboard.press("Escape");
  await b.keyboard.press("h");
  await b.locator("#written").click();
  await b.locator("#word").filter({ hasText: first }).waitFor();
  assert.equal(await b.locator("#write").isHidden(), true);
  const rows = posts();
  assert.deepEqual(
    rows.map((row) => row.color),
    ["#ac83d3", "#ffda46"],
  );
  assert.notEqual(
    rows[0].segment + ":" + rows[0].slot,
    rows[1].segment + ":" + rows[1].slot,
  );
  for (const row of rows)
    assert.deepEqual(Object.keys(row).sort(), [
      "color",
      "message",
      "segment",
      "slot",
    ]);
  for (const r of api) {
    assert.ok(
      [
        url + "/api/ribbons",
        url + "/api/ribbons?from=-10&to=10",
        url + "/api/ribbons?from=-4&to=4",
      ].includes(r.url()),
      r.url(),
    );
    assert.ok(["GET", "POST"].includes(r.method()));
    assert.equal(r.headers()["cookie"], undefined);
  }
  assert.deepEqual(errors, []);
  console.log(
    "Two isolated visitors read each other's inscriptions without navigation, presence events or a shared session.",
  );
  // New visits at the same starting point. Hold both POSTs until the other
  // tab actually attempts its save, then sever only the successful response.
  await Promise.all([a.close(), b.close()]);
  const c = await visitor(),
    d = await visitor();
  const words = ["동시 등록 가상 문구 하나", "동시 등록 가상 문구 둘"];
  await draft(c, /보라/, words[0]);
  await draft(d, /노랑/, words[1]);
  let release!: () => void;
  const barrier = new Promise<void>((resolve) => {
    release = resolve;
  });
  const status: number[] = [];
  let arrived = 0;
  const pages = [c, d];
  for (const [i, page] of pages.entries()) {
    await page.route(
      "**/api/ribbons",
      async (route) => {
        if (++arrived === 2) release();
        await barrier;
        const response = await route.fetch();
        status[i] = response.status();
        if (status[i] === 201) await route.abort("connectionreset");
        else await route.fulfill({ response });
      },
      { times: 1 },
    );
  }
  await Promise.all(pages.map((page) => page.locator("#save").click()));
  await Promise.all(
    pages.map((page) =>
      page
        .locator("#error")
        .filter({ hasText: /먼저 글이|누가 남겼는지/ })
        .waitFor(),
    ),
  );
  assert.deepEqual(status.slice().sort(), [201, 409]);
  const winner = status.indexOf(201);
  assert.match(
    await pages[winner].locator("#error").innerText(),
    /누가 남겼는지/,
  );
  for (const [i, page] of pages.entries()) {
    assert.ok(await page.isVisible("#sheet"));
    assert.equal(await page.inputValue("#text"), words[i]);
  }
  const sent = posts().slice(2);
  assert.equal(sent.length, 2);
  assert.equal(sent[0].segment, sent[1].segment);
  assert.equal(sent[0].slot, sent[1].slot);
  const snapshot = await c.request.get(url + "/api/ribbons?from=-4&to=4");
  const confirmed = (await snapshot.json()).ribbons.filter(
    (row: { message: string }) => words.includes(row.message),
  );
  assert.equal(confirmed.length, 1);
  assert.equal(confirmed[0].message, words[winner]);
  assert.deepEqual(errors, []);
  console.log(
    "Two simultaneous saves, committed response dropped, one occupied slot and two preserved drafts.",
  );
} finally {
  await browser.close();
  await server.close();
}
