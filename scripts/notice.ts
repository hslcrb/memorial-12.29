// Exercise the exported site without sending a visitor to a remote service.
import { chromium } from "playwright";
import { existsSync, mkdirSync, readFileSync } from "node:fs";
import assert from "node:assert/strict";
import { preview } from "./preview.ts";
import { SKY } from "../src/slots.ts";

const repo = "https://github.com/hslcrb/memorial-12.29";
const server = await preview();
const browser = await chromium.launch({
  executablePath:
    process.env.CHROMIUM ||
    (existsSync("/usr/bin/chromium") ? "/usr/bin/chromium" : undefined),
  args: ["--enable-unsafe-swiftshader"],
});
const shots = process.env.CAPTURE;
if (shots) mkdirSync(shots, { recursive: true });
try {
  for (const [path, original] of [
    ["license.txt", "LICENSE"],
    ["octicons-license.txt", "LICENSES/octicons.txt"],
    ["legacy-mit-license.txt", "LICENSES/legacy-MIT.txt"],
    ["github-mark.svg", "public/github-mark.svg"],
  ]) {
    const response = await fetch(server.url + "/" + path);
    assert.equal(response.status, 200);
    assert.equal(await response.text(), readFileSync(original, "utf8"));
  }
  const context = await browser.newContext({
    hasTouch: true,
    isMobile: true,
    viewport: { width: 390, height: 844 },
    reducedMotion: "reduce",
  });
  const errors: string[] = [];
  const navigations: string[] = [];
  await context.route("**/*", (route) => {
    const q = route.request();
    if (new URL(q.url()).origin === server.url && q.method() === "GET")
      return route.continue();
    if (q.isNavigationRequest() && q.method() === "GET" && q.url() === repo) {
      navigations.push(q.url());
      return route.fulfill({
        contentType: "text/html",
        body: "<!doctype html><title>repository</title>",
      });
    }
    errors.push(q.method() + " " + q.url());
    return route.abort();
  });
  const p = await context.newPage();
  p.setDefaultTimeout(120000);
  p.on("pageerror", (e) => errors.push(e.message));
  p.on("console", (m) => {
    if (m.type() === "error") errors.push(m.text().slice(0, 200));
  });
  const link = p.getByRole("link", { name: /GitHub/ });
  const sheet = p.locator("#sheet");
  await p.goto(server.url);
  await p.locator("#place[data-ready]").waitFor();
  assert.equal(await link.count(), 0);
  await p.touchscreen.tap(160, 117);
  await link.waitFor();
  assert.equal(await link.getAttribute("href"), repo);
  assert.equal(await link.getAttribute("target"), "_blank");
  assert.equal(await link.getAttribute("rel"), "noopener noreferrer");
  const mark = link.locator("span");
  const ribbon = await p
    .locator("#swatch")
    .evaluate((n) => getComputedStyle(n).backgroundColor);
  assert.equal(
    ribbon,
    "rgb(" +
      SKY.slice(1)
        .match(/../g)!
        .map((s) => parseInt(s, 16))
        .join(", ") +
      ")",
  );
  assert.equal(
    await mark.evaluate((n) => getComputedStyle(n).backgroundColor),
    ribbon,
  );
  assert.match(
    await mark.evaluate((n) => getComputedStyle(n).maskImage),
    /github-mark\.svg/,
  );
  const box = await link.boundingBox();
  assert.ok(box && box.width >= 44 && box.height >= 44);
  if (shots) await p.screenshot({ path: shots + "/notice.png" });
  async function openRepo(touch: boolean) {
    const tab = context.waitForEvent("page");
    if (touch) await mark.tap();
    else {
      await p.getByRole("link", { name: "이름과 리본의 기록" }).focus();
      await p.keyboard.press("Tab");
      assert.ok(await link.evaluate((n) => n === document.activeElement));
      await p.keyboard.press("Enter");
    }
    const target = await tab;
    await target.waitForURL(repo);
    assert.equal(await target.evaluate(() => window.opener === null), true);
    await target.close();
    assert.ok((await sheet.isVisible()) && (await link.isVisible()));
  }
  await openRepo(true);
  await p.locator("#new").tap();
  assert.ok(await p.locator("#text").isVisible());
  assert.equal(await link.count(), 0);
  await p.keyboard.press("Escape");
  await p.setViewportSize({ width: 320, height: 568 });
  await p.keyboard.press("h");
  await link.waitFor();
  assert.ok(await sheet.evaluate((n) => n.scrollWidth <= n.clientWidth));
  await openRepo(false);
  await p.keyboard.press("Escape");
  assert.ok(await sheet.isHidden());
  assert.deepEqual(navigations, [repo, repo]);
  assert.deepEqual(errors, []);
  console.log({ ribbon, box, navigations, errors });
} finally {
  await browser.close();
  await server.close();
}
