import assert from "node:assert/strict";
import { existsSync, mkdirSync } from "node:fs";
import { chromium, type Page } from "playwright";
import { preview } from "./preview.ts";

// Always spin up a disposable, isolated server. Never post examples to the memorial.
const server = await preview();
const url = server.url;
const browser = await chromium.launch({
  executablePath:
    process.env.CHROMIUM ||
    (existsSync("/usr/bin/chromium") ? "/usr/bin/chromium" : undefined),
  args: ["--enable-unsafe-swiftshader"],
});
const errors: string[] = [];
const capture = process.env.CAPTURE;
if (capture) mkdirSync(capture, { recursive: true });
const shot = async (page: Page, name: string) => {
  if (capture)
    await page.screenshot({ path: capture + "/" + name + ".jpg", quality: 93 });
};
async function visit(width: number, height: number, touch = false) {
  const page = await browser.newPage({
    viewport: { width, height },
    hasTouch: touch,
    isMobile: touch,
    reducedMotion: "reduce",
  });
  page.setDefaultTimeout(90000);
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("console", (m) => {
    if (m.type() === "error" && !m.text().includes("409"))
      errors.push(m.location().url + " " + m.text());
  });
  const loaded = page.waitForResponse(
    (r) => r.url().includes("/api/ribbons?") && r.ok(),
  );
  await page.goto(url);
  await loaded;
  await page.locator("[data-ready]").waitFor();
  await page.waitForTimeout(850);
  return page;
}
try {
  const p = await visit(1180, 740);
  const postFailures: number[] = [];
  p.on("response", (r) => {
    if (r.request().method() === "POST" && !r.ok())
      postFailures.push(r.status());
  });
  assert.doesNotMatch(
    (await p.locator("#status").textContent()) ?? "",
    /불러오지 못/,
  );
  await shot(p, "coast");
  await p.mouse.click(320, 325);
  assert.equal(await p.locator("#title").textContent(), "새 리본 달기");
  await p.keyboard.press("Escape");
  for (const [k, name] of [
    ["2", "dawn"],
    ["3", "clear"],
    ["4", "snow"],
    ["5", "rain"],
    ["6", "winter-night"],
    ["7", "night-snow"],
    ["1", "evening"],
  ]) {
    await p.keyboard.press(k);
    await p.waitForTimeout(180);
    await shot(p, name);
  }
  console.log("seven weather modes");
  await p.mouse.click(264, 435);
  assert.equal(await p.locator("#title").textContent(), "리본에 글 남기기");
  assert.equal(await p.locator("#colors").isHidden(), true);
  const message = "시험용 글 · 함께 기억합니다";
  await p.locator("#text").fill(message);
  await p.locator("#review").click();
  assert.equal(await p.locator("blockquote").textContent(), message);
  await p.locator("#back").click();
  assert.equal(await p.locator("#text").inputValue(), message);
  await p.locator("#review").click();
  await p.locator("#save").click();
  await p.locator("#sheet").waitFor({ state: "hidden" });
  await shot(p, "written-test");
  console.log("pointer hit, edit and confirmed post");
  const reloaded = p.waitForResponse(
    (r) => r.url().includes("/api/ribbons?") && r.ok(),
  );
  await p.reload();
  await reloaded;
  await p.locator("[data-ready]").waitFor();
  await p.waitForTimeout(800);
  await p.mouse.click(264, 435);
  assert.equal(await p.locator("blockquote").textContent(), message);
  assert.equal(await p.locator("#write").isHidden(), true);
  await p.locator("#beside").click();
  assert.equal(await p.locator("#colors").isVisible(), true);
  await p.getByRole("button", { name: /보라/ }).click();
  await p.locator("#text").fill("옆 리본 시험");
  await p.locator("#review").click();
  await p.locator("#save").click();
  await p.locator("#sheet").waitFor({ state: "hidden" });
  const all = await (
    await p.request.get(url + "/api/ribbons?from=-2&to=2")
  ).json();
  assert.equal(all.ribbons.length, 2);
  assert.ok(
    all.ribbons.find(
      (r: { color: string; slot: number }) =>
        r.color === "#ac83d3" && r.slot >= 32,
    ),
  );
  await p.keyboard.press("]");
  await p.keyboard.press("Enter");
  assert.ok(await p.locator("#sheet").isVisible());
  await p.keyboard.press("Escape");
  await p.keyboard.press("n");
  await p.locator("#text").fill("경합 시험");
  await p.locator("#review").click();
  await p.route(
    "**/api/ribbons",
    async (route) => {
      const r = route.request();
      const first = await p.request.post(r.url(), {
        data: { ...r.postDataJSON(), message: "먼저 저장한 시험 글" },
      });
      assert.equal(first.status(), 201);
      await route.continue();
    },
    { times: 1 },
  );
  await p.locator("#save").click();
  await p.locator("#error").filter({ hasText: "먼저 글이" }).waitFor();
  assert.equal(await p.locator("#text").inputValue(), "경합 시험");
  assert.deepEqual(postFailures, [409]);
  await p.close();
  console.log("revisit and adjacent purple ribbon, keyboard walk");
  const m = await visit(390, 844, true);
  await shot(m, "mobile");
  await m.touchscreen.tap(160, 117);
  await m.locator("#new").tap();
  await m.locator("#custom").evaluate((el) => {
    if (!(el instanceof HTMLInputElement)) throw Error("custom color");
    el.value = "#78d8ac";
    el.dispatchEvent(new Event("input"));
  });
  await m.locator("#text").fill("시험 ".repeat(30));
  assert.ok((await m.locator("#error").textContent())?.includes("80"));
  await m.locator("#text").fill("다른 색 시험");
  await shot(m, "custom-test");
  await m.locator("#review").tap();
  await m.locator("#save").tap();
  await m.locator("#sheet").waitFor({ state: "hidden" });
  const updated = await (
    await m.request.get(url + "/api/ribbons?from=-2&to=2")
  ).json();
  assert.equal(updated.ribbons.length, 4);
  assert.ok(
    updated.ribbons.find(
      (r: { color: string; slot: number }) => r.color === "#78d8ac",
    ),
  );
  await m.goto(url + "/development/");
  assert.equal(await m.locator("h1").count(), 1);
  assert.ok(await m.evaluate(() => document.body.scrollWidth <= innerWidth));
  await shot(m, "journal");
  assert.deepEqual(errors, []);
  console.log(
    "mobile touch, custom color, length and journal; no WebGL errors",
  );
} finally {
  await browser.close();
  await server.close();
}
