// Two independent, stationary visitors on one ephemeral, local shoreline.
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { chromium } from "playwright";
import { preview } from "vite";

process.env.MEMORIAL_DB = ":memory:";
const server = await preview({
  build: { outDir: process.env.MEMORIAL_DIST || "dist" },
  preview: { host: "127.0.0.1", port: 0 },
});
const url = "http://127.0.0.1:" + server.httpServer.address().port;
const browser = await chromium.launch({
  executablePath:
    process.env.CHROMIUM ||
    (existsSync("/usr/bin/chromium") ? "/usr/bin/chromium" : undefined),
  args: ["--enable-unsafe-swiftshader"],
});

const errors = [];
const api = [];
async function visitor() {
  // browser.newPage() creates an isolated context, with no shared client storage.
  const page = await browser.newPage({
    viewport: { width: 680, height: 490 },
    reducedMotion: "reduce",
  });
  page.setDefaultTimeout(45000);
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
function observe(page, message) {
  return page.waitForResponse(
    async (r) =>
      r.url().includes("/api/ribbons?") &&
      r.ok() &&
      (await r.json()).ribbons.some((row) => row.message === message),
  );
}
async function draft(page, name, message) {
  await page.keyboard.press("n");
  await page.getByRole("button", { name }).click();
  await page.locator("#text").fill(message);
  await page.locator("#review").click();
}
async function save(page) {
  await page.locator("#save").click();
  await page.locator("dialog").waitFor({ state: "hidden" });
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
} finally {
  await browser.close();
  await server.close();
}
