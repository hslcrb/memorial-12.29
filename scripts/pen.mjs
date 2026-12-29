// Only loopback, only a fresh database. These test strokes never reach the site.
import assert from "node:assert/strict";
import { existsSync, mkdirSync } from "node:fs";
import { chromium } from "playwright";
import { createServer, preview } from "vite";
import { decodeInk } from "../src/hand.js";

process.env.MEMORIAL_DB = ":memory:";
const host = { host: "127.0.0.1", port: 0 };
const server = process.env.MEMORIAL_DIST
  ? await preview({
      build: { outDir: process.env.MEMORIAL_DIST },
      preview: host,
    })
  : await createServer({
      server: { ...host, watch: null, hmr: false },
      cacheDir: ".cache/vite-pen",
    });
if (!process.env.MEMORIAL_DIST) await server.listen();
const url = "http://127.0.0.1:" + server.httpServer.address().port;
const browser = await chromium.launch({
  executablePath:
    process.env.CHROMIUM ||
    (existsSync("/usr/bin/chromium") ? "/usr/bin/chromium" : undefined),
  args: ["--enable-unsafe-swiftshader"],
});
const capture = process.env.CAPTURE;
if (capture) mkdirSync(capture, { recursive: true });
const errors = [],
  posts = [];
async function visit(phone) {
  const page = await browser.newPage({
    viewport: phone ? { width: 390, height: 844 } : { width: 860, height: 640 },
    hasTouch: phone,
    isMobile: phone,
    reducedMotion: "reduce",
  });
  page.setDefaultTimeout(90000);
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("console", (message) => {
    if (message.type() === "error" && !message.text().includes("409"))
      errors.push(message.text().slice(0, 600));
  });
  page.on("request", (r) => {
    if (r.method() === "POST") posts.push(r.postDataJSON());
  });
  const loaded = page.waitForResponse(
    (r) => r.url().includes("/api/ribbons?") && r.ok(),
  );
  await page.goto(url);
  await loaded;
  try {
    await page.locator("[data-ready]").waitFor();
  } catch (error) {
    if (errors.length) console.error(errors);
    throw error;
  }
  return page;
}
async function shot(page, name) {
  if (capture)
    await page.screenshot({ path: capture + "/" + name + ".jpg", quality: 94 });
}
async function pixels(locator) {
  return locator.evaluate(
    (canvas) =>
      new Promise((resolve) =>
        requestAnimationFrame(() => resolve(canvas.toDataURL())),
      ),
  );
}

try {
  const page = await visit(true);
  const find = (id) => page.locator("#" + id);
  const tap = (id) => find(id).tap();
  const paper = find("paper");
  const cdp = await page.context().newCDPSession(page);
  // Send native touch sequences to the zoomed drawing surface.
  async function stroke(points) {
    const b = await page.locator(".pen-window").boundingBox();
    for (const [index, [x, y]] of points.entries()) {
      await cdp.send("Input.dispatchTouchEvent", {
        type: index ? "touchMove" : "touchStart",
        touchPoints: [
          {
            x: b.x + (b.width * x) / 512,
            y: b.y + (b.height * y) / 256,
            id: 1,
          },
        ],
      });
    }
    await cdp.send("Input.dispatchTouchEvent", {
      type: "touchEnd",
      touchPoints: [],
    });
  }
  await page.keyboard.press("n");
  await find("text").fill("글자 초안");
  await page.getByRole("button", { name: /보라/ }).tap();
  await tap("mode-hand");
  assert.ok(await find("neat").isChecked());
  await tap("review");
  await find("error").filter({ hasText: "손글씨" }).waitFor();
  await tap("zoom");
  const empty = await pixels(paper);
  // 기억
  await stroke([
    [258, 62],
    [315, 60],
    [354, 56],
    [349, 82],
    [335, 113],
    [310, 149],
    [270, 183],
  ]);
  await stroke([
    [414, 36],
    [415, 122],
    [414, 219],
  ]);
  const left = await pixels(paper);
  assert.ok(left !== empty);
  await tap("right");
  await stroke([
    [110, 52],
    [86, 43],
    [62, 47],
    [48, 64],
    [44, 86],
    [53, 106],
    [78, 114],
    [100, 109],
    [116, 89],
    [118, 70],
    [110, 52],
  ]);
  await stroke([
    [169, 83],
    [216, 80],
  ]);
  await stroke([
    [220, 32],
    [219, 126],
  ]);
  await stroke([
    [75, 161],
    [168, 154],
    [218, 151],
    [216, 224],
  ]);
  const whole = await pixels(paper);
  assert.ok(whole !== left);
  await tap("undo");
  assert.ok(whole !== (await pixels(paper)));
  await tap("redo");
  assert.ok(whole === (await pixels(paper)));
  await tap("restart");
  assert.ok(empty === (await pixels(paper)));
  await tap("undo");
  assert.ok(whole === (await pixels(paper)));
  await tap("neat");
  assert.ok(whole !== (await pixels(paper)));
  await tap("neat");
  await tap("zoom");
  await tap("mode-type");
  assert.equal(await find("text").inputValue(), "글자 초안");
  await tap("mode-hand");
  assert.ok(whole === (await pixels(paper)));
  assert.ok(
    await page.evaluate(
      () =>
        document.querySelector("#sheet").scrollWidth <=
        document.querySelector("#sheet").clientWidth,
    ),
  );
  await shot(page, "ink-phone");
  await tap("review");
  const previewed = await pixels(find("written-ink"));
  await tap("back");
  await tap("review");
  assert.ok(previewed === (await pixels(find("written-ink"))));
  await shot(page, "ink-preview");
  assert.equal(posts.length, 0);
  console.log(
    "Touch, zoom, smoothing, history, mode changes and preview preserve the draft.",
  );

  // Race the exact same visible caption as the fallback. A typed '손글씨'
  // must not be treated as a successful previous save of the drawing.
  await page.route(
    "**/api/ribbons",
    async (route) => {
      const { segment, slot, color } = route.request().postDataJSON();
      const first = await page.request.post(url + "/api/ribbons", {
        data: { segment, slot, color, message: "손글씨" },
      });
      assert.equal(first.status(), 201);
      await route.continue();
    },
    { times: 1 },
  );
  const conflict = page.waitForResponse((r) => r.status() === 409);
  await tap("save");
  await conflict;
  await find("error").filter({ hasText: "먼저 글이" }).waitFor();
  assert.equal(posts.length, 1);
  assert.ok(whole === (await pixels(paper)));
  await tap("review");
  assert.ok(previewed === (await pixels(find("written-ink"))));
  await tap("save");
  await find("sheet").waitFor({ state: "hidden" });
  assert.equal(posts.length, 2);
  const [first, second] = posts;
  assert.deepEqual(Object.keys(second).sort(), [
    "color",
    "ink",
    "segment",
    "slot",
  ]);
  assert.equal(first.ink, second.ink);
  assert.equal(second.ink[0], "1");
  assert.equal(second.color, "#ac83d3");
  assert.equal(decodeInk(second.ink).length, 6);
  assert.notDeepEqual(
    [first.segment, first.slot],
    [second.segment, second.slot],
  );
  await page.close();
  console.log(
    "A 409 preserves the original ink and a new confirmation saves it at another crossing.",
  );

  const reader = await visit(false);
  for (let i = 0; i < 2; i++) {
    await reader.keyboard.press("Shift+BracketRight");
    await reader.locator("#read").waitFor();
    if (await reader.locator("#ink-view").isVisible()) break;
    await reader.keyboard.press("Escape");
  }
  await reader.locator("#written-ink").waitFor();
  assert.ok(previewed === (await pixels(reader.locator("#written-ink"))));
  assert.ok(await reader.locator("#confirm").isHidden());
  await shot(reader, "ink-desktop");
  if (capture) {
    await reader.keyboard.press("Escape");
    await reader.locator("#sheet").waitFor({ state: "hidden" });
    await reader.waitForTimeout(600);
    await shot(reader, "ink-on-ribbon");
    await reader.keyboard.press("Enter");
    await reader.locator("#written-ink").waitFor();
  }
  await reader.locator("#beside").click();
  await reader.locator("#mode-hand").click();
  assert.ok(await reader.locator("#neat").isChecked());
  await reader.locator("#neat").click();
  const b = await reader.locator("#paper").boundingBox();
  await reader.mouse.move(b.x + 22, b.y + 20);
  await reader.mouse.down();
  await reader.mouse.move(b.x + 90, b.y + 67, { steps: 4 });
  await reader.mouse.up();
  await reader.keyboard.press("Control+z");
  assert.ok(await reader.locator("#restart").isDisabled());
  await reader.keyboard.press("Control+Shift+z");
  const stylus = await reader.context().newCDPSession(reader);
  for (const [type, x, y, force] of [
    ["mousePressed", 140, 26, 0.7],
    ["mouseMoved", 160, 46, 0.4],
    ["mouseReleased", 168, 54, 0],
  ]) {
    await stylus.send("Input.dispatchMouseEvent", {
      type,
      pointerType: "pen",
      button: "left",
      buttons: force ? 1 : 0,
      force,
      x: b.x + x,
      y: b.y + y,
    });
  }
  await reader.locator("#review").click();
  await reader.locator("#save").click();
  await reader.locator("#sheet").waitFor({ state: "hidden" });
  assert.equal(posts.length, 3);
  assert.equal(posts[2].ink[0], "0");
  assert.equal(decodeInk(posts[2].ink).length, 2);
  assert.deepEqual(errors, []);
  console.log(
    "An independent reader sees the confirmed drawing and adds raw mouse and stylus traces beside it.",
  );
} finally {
  await browser.close();
  await server.close();
}
