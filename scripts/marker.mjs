// The tour runs against a disposable loopback site and never writes a ribbon.
import assert from "node:assert/strict";
import { existsSync, mkdirSync } from "node:fs";
import { chromium } from "playwright";
import { createServer, preview } from "vite";

process.env.MEMORIAL_DB = ":memory:";
const host = { host: "127.0.0.1", port: 0 };
const server = process.env.MEMORIAL_DIST
  ? await preview({
      build: { outDir: process.env.MEMORIAL_DIST },
      preview: host,
    })
  : await createServer({
      server: { ...host, watch: null, hmr: false },
      cacheDir: ".cache/vite-marker",
    });
if (!process.env.MEMORIAL_DIST) await server.listen();
const url = "http://127.0.0.1:" + server.httpServer.address().port;
const capture = process.env.CAPTURE;
if (capture) mkdirSync(capture, { recursive: true });
const errors = [];
const browser = await chromium.launch({
  executablePath:
    process.env.CHROMIUM ||
    (existsSync("/usr/bin/chromium") ? "/usr/bin/chromium" : undefined),
  args: ["--enable-unsafe-swiftshader"],
});

async function visit(touch) {
  const width = touch ? 390 : 1080,
    height = touch ? 844 : 760;
  const page = await browser.newPage({
    viewport: { width, height },
    hasTouch: touch,
    isMobile: touch,
    reducedMotion: "reduce",
  });
  const shot = async (name) => {
    if (capture)
      await page.screenshot({
        path: capture + "/" + name + (touch ? "-mobile" : "") + ".jpg",
        quality: 94,
      });
  };
  page.setDefaultTimeout(90000);
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("console", (m) => {
    if (m.type() === "error") errors.push(m.text());
  });
  page.on("request", (req) => {
    if (req.method() === "POST") errors.push(req.url());
  });
  await page.goto(url);
  await page.locator('#place[data-ready][data-marker="ready"]').waitFor();
  console.log(width, "model and fonts");
  const info = page.locator("#info");
  const board = page.locator("#memorial-marker");
  const press = (key) => page.keyboard.press(key);
  if (touch) {
    await page.touchscreen.tap(160, 117);
    await info.getByRole("button", { name: "언덕 앞 안내판" }).tap();
  } else await press("m");
  await info.waitFor({ state: "hidden" });
  await page.locator("#status:empty").waitFor();
  await shot("marker");
  if (touch) await page.touchscreen.tap(width / 2, height / 2);
  else {
    await page.mouse.move(width / 2, height / 2);
    assert.equal(
      await page.locator("#pointer").textContent(),
      "안내판 크게 읽기",
    );
    await page.mouse.click(width / 2, height / 2);
  }
  await board.waitFor();
  await board.locator("img").evaluate((img) => img.decode());
  assert.equal(
    await board.locator("img").evaluate((img) => img.naturalWidth),
    1280,
  );
  assert.equal(
    await board.getByRole("heading").textContent(),
    "12ㆍ29여객기참사",
  );
  assert.match(await board.locator("p").textContent(), /181명 가운데 179명/);
  assert.match(
    await board.locator("footer").textContent(),
    /무안군 · 공공누리 제1유형/,
  );
  assert.ok(
    await board.evaluate((node) => node.clientWidth === node.scrollWidth),
  );
  assert.ok(
    await page.evaluate(
      () =>
        document.fonts.check('400 17px "Tide Marker"') &&
        document.fonts.check('700 26px "Tide Marker"'),
    ),
  );
  await shot("marker-reading");
  if (touch) {
    await board.getByRole("button", { name: "철망으로 돌아가기" }).tap();
  } else {
    // Keys intended for the map must stay inside the reading dialog.
    await press("n");
    await press("m");
    assert.equal(await page.locator("#sheet").isVisible(), false);
    await press("Escape");
    await board.waitFor({ state: "detached" });
    await press("Enter");
    await board.waitFor();
    await board.getByRole("button", { name: "안내판 닫기" }).click();
    await board.waitFor({ state: "detached" });
    await press("m");
  }
  await board.waitFor({ state: "detached" });
  assert.equal(await page.evaluate(() => document.activeElement.id), "place");
  await press("h");
  await info.waitFor();
  await press("Escape");
  await info.waitFor({ state: "hidden" });
  await press("Enter");
  await page.locator("#write").waitFor();
  await press("Escape");
  await page.close();
  console.log(width, "marker, attribution, close and return to fence");
}

try {
  await visit(true);
  await visit(false);
  assert.deepEqual(errors, []);
} finally {
  await browser.close();
  await server.close();
}
