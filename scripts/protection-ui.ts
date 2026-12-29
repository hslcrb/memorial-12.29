// Only a disposable local server. Drop the 201 *after* SQLite commits.
import assert from "node:assert/strict";
import { existsSync, mkdirSync } from "node:fs";
import { chromium } from "playwright";
import { preview } from "./preview.ts";
import { nonce } from "../worker/private.ts";
const secret = nonce();
const site = await preview(0, ":memory:", { ADMIN_TOKEN: secret });
const out = process.env.CAPTURE;
if (out) mkdirSync(out, { recursive: true });
const browser = await chromium.launch({
  executablePath:
    process.env.CHROMIUM ||
    (existsSync("/usr/bin/chromium") ? "/usr/bin/chromium" : undefined),
  args: ["--enable-unsafe-swiftshader"],
});
const errors: string[] = [];
try {
  const p = await browser.newPage({
    viewport: { width: 390, height: 844 },
    hasTouch: true,
    isMobile: true,
    reducedMotion: "reduce",
  });
  p.setDefaultTimeout(120000);
  const shot = async (name: string) => {
    if (out) await p.screenshot({ path: out + "/" + name + ".png" });
  };
  // Simulate the visibility event deterministically. The page stays
  // foregrounded so assertions can inspect it before the next paint.
  const visibility = (hidden: boolean) =>
    p.evaluate((h) => {
      Object.defineProperty(document, "hidden", {
        configurable: true,
        value: h,
      });
      document.dispatchEvent(new Event("visibilitychange"));
    }, hidden);
  const text = "가상 기록 · 한 자리";
  let posts = 0;
  let target: { segment: number; slot: number } | undefined;
  p.on("pageerror", (e) => errors.push(e.name));
  p.on("request", (r) => {
    assert.equal(new URL(r.url()).origin, site.url);
    if (r.method() !== "POST") return;
    const body = r.postDataJSON();
    if (r.url().endsWith("/api/ribbons")) {
      posts++;
      target = { segment: body.segment, slot: body.slot };
    }
    if (r.url().endsWith("/api/reports"))
      assert.deepEqual(body, { ...target, reason: "privacy" });
  });
  await p.goto(site.url);
  await p.locator("[data-ready]").waitFor();
  await p.keyboard.press("n");
  await p.fill("#text", "연락처 시험 010-0000-0000");
  await p.tap("#review");
  await p.locator("#privacy-check").waitFor();
  await p.tap("#save");
  await p.locator("#error").filter({ hasText: "개인정보" }).waitFor();
  assert.equal(posts, 0);
  await p.tap("#back");
  await p.fill("#text", text);
  await visibility(true);
  assert.equal(await p.inputValue("#text"), text);
  const refreshed = p.waitForResponse(
    (r) => r.url().includes("/api/ribbons?") && r.status() === 200,
  );
  await visibility(false);
  await refreshed;
  await p.locator("#place").waitFor({ state: "visible" });
  assert.equal(await p.inputValue("#text"), text);
  await p.tap("#review");
  await p.route(
    "**/api/ribbons",
    async (route) => {
      const result = await route.fetch();
      assert.equal(result.status(), 201);
      await route.abort("connectionreset");
    },
    { times: 1 },
  );
  await p.tap("#save");
  await p.locator("#error").filter({ hasText: "누가 남겼는지" }).waitFor();
  assert.equal(await p.inputValue("#text"), text);
  assert.ok(await p.locator("#sheet").isVisible());
  assert.equal(posts, 1);
  await p.keyboard.press("Escape");
  await p.keyboard.press("Shift+BracketRight");
  await p.locator("#word").filter({ hasText: text }).waitFor();
  await p.tap("#report");
  await p.selectOption("#reason", "privacy");
  await shot("report");
  await p.tap("#report-send");
  await p.locator("#receipt").waitFor();
  const receipt = await p.inputValue("#receipt");
  assert.ok(/^[0-9a-f]{64}$/.test(receipt));
  await p.keyboard.press("Escape");
  await p.waitForFunction(
    () => document.querySelector<HTMLInputElement>("#receipt")?.value === "",
  );
  // Step away and back, then drop selection by walking. Check the live
  // region in the same task, before the normal 3.2 second timeout can run.
  const keyboard = await p.evaluate(() => {
    const status = document.querySelector("#status")!;
    for (const key of ["]", "[", "w"])
      window.dispatchEvent(new KeyboardEvent("keydown", { key }));
    window.dispatchEvent(new KeyboardEvent("keyup", { key: "w" }));
    const before = status.textContent;
    Object.defineProperty(document, "hidden", {
      configurable: true,
      value: true,
    });
    document.dispatchEvent(new Event("visibilitychange"));
    return [before, status.textContent];
  });
  assert.deepEqual(keyboard, [text, ""]);
  const fresh = p.waitForResponse(
    (r) => r.url().includes("/api/ribbons?") && r.status() === 200,
  );
  await visibility(false);
  await fresh;
  await p.locator("#place").waitFor({ state: "visible" });
  await p.keyboard.press("Shift+BracketRight");
  await p.locator("#word").filter({ hasText: text }).waitFor();
  await visibility(true);
  assert.ok(await p.locator("#place").isHidden());
  assert.ok(!(await p.locator("#read").innerText()).includes(text));
  assert.match(await p.locator("#word").innerText(), /공개 여부/);
  const result = await p.request.post(site.url + "/api/admin", {
    headers: { Authorization: "Bearer " + secret },
    data: { action: "hide", ...target, reason: "privacy" },
  });
  assert.equal(result.status(), 200);
  await visibility(false);
  await p.locator("#place").waitFor({ state: "visible" });
  await p.locator("#word").filter({ hasText: "비공개" }).waitFor();
  assert.ok(!(await p.locator("#read").innerText()).includes(text));
  assert.ok(await p.isHidden("#confirm"));
  await shot("hidden");
  await p.keyboard.press("Escape");
  await p.keyboard.press("h");
  await p.tap("#report-status");
  await p.fill("#receipt", receipt);
  await p.tap("#case-check");
  await p.locator("#case-state").filter({ hasText: "비공개 처리" }).waitFor();
  await p.tap("#appeal");
  await p.locator("#case-state").filter({ hasText: "재검토" }).waitFor();
  assert.ok(await p.isHidden("#appeal"));
  assert.equal(posts, 1);
  assert.deepEqual(errors, []);
  console.log(
    "local only · no write before warning · lost ACK, one post and preserved draft · confidential case · open sheet redacted · appeal passed",
  );
} finally {
  await browser.close();
  await site.close();
}
