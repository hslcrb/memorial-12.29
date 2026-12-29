// Isolated public measurement page. Treat even a GET to the ribbon API as a failure.
import { chromium } from "playwright";
import { existsSync, mkdirSync } from "node:fs";
import assert from "node:assert/strict";
import { parseArgs } from "node:util";
import { preview } from "./preview.ts";
import { choosePhoneWalk, readPhoneReport } from "./phone-report.ts";
const { values } = parseArgs({ options: { repeat: { type: "boolean" } } });
const repeat = !!values.repeat;
const site = await preview();
const browser = await chromium.launch({
  executablePath:
    process.env.CHROMIUM ||
    (existsSync("/usr/bin/chromium") ? "/usr/bin/chromium" : undefined),
  args: ["--enable-unsafe-swiftshader"],
});
try {
  const page = await browser.newPage({
    isMobile: true,
    hasTouch: true,
    viewport: { width: 390, height: 844 },
    deviceScaleFactor: 2,
    serviceWorkers: "block",
  });
  page.setDefaultTimeout(120000);
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("console", (m) => {
    if (m.type() === "debug" && m.text().startsWith("[walk] "))
      console.log(m.text());
    if (m.type() === "error") errors.push(m.text().slice(0, 350));
  });
  await page.route("**/*", (r) => {
    const q = r.request(),
      u = new URL(q.url());
    if (
      q.method() === "GET" &&
      u.origin === site.url &&
      !u.pathname.startsWith("/api/")
    )
      return r.continue();
    errors.push(q.method() + " " + u.pathname);
    return r.abort();
  });
  await page.addInitScript(() => {
    Object.defineProperty(navigator, "hardwareConcurrency", { value: 4 });
    Object.defineProperty(navigator, "deviceMemory", { value: 4 });
  });
  const output = process.env.CAPTURE;
  if (output) mkdirSync(output, { recursive: true });
  async function shot(name: string) {
    if (output)
      await page.screenshot({
        path: output + "/" + name + ".jpg",
        quality: 92,
        fullPage: true,
      });
  }
  try {
    const response = await page.goto(site.url + "/development/phone/");
    assert.ok(response && response.ok());
    assert.match(
      await response.text(),
      /<button[^>]*class="phone-start"[^>]*disabled/,
    );
    await choosePhoneWalk(page, repeat);
    await shot("intro");
    await page.getByRole("button", { name: "측정 시작" }).tap();
    await page.locator(".phone-stage").evaluate((stage) => {
      // Log at most two transitions per weather, without polling the page.
      const log = () => console.debug("[walk] " + stage.textContent);
      new MutationObserver(log).observe(stage, { childList: true });
      log();
    });
    await page.locator("canvas[data-ready]").waitFor();
    assert.equal(await page.locator("#place").getAttribute("data-level"), "2");
    await page.keyboard.press("n");
    assert.equal(await page.locator("dialog[open]").count(), 0);
    const file = await readPhoneReport(page, repeat);
    console.log(JSON.stringify({ mode: "software Chromium touch", ...file }));
    assert.equal(
      await page.locator(".phone-overview tbody tr").count(),
      file.runs.length,
    );
    assert.equal(await page.locator("details").count(), file.runs.length);
    await shot("overview");
    for (const summary of await page.locator("summary").all())
      await summary.click();
    const saved = page.waitForEvent("download");
    await page.locator(".phone-save").tap();
    const download = await saved;
    assert.equal(await download.failure(), null);
    assert.equal(download.suggestedFilename(), "memorial-1229-phone.json");
    if (output) await download.saveAs(output + "/software-report.json");
    const summary = await page.locator("main").innerText();
    console.log(summary);
    assert.match(summary, /576장/);
    assert.equal(
      summary.match(/갈 때 [1-9]\d*회 · 올 때 [1-9]\d*회/g)?.length,
      file.runs.length,
    );
    assert.ok(
      await page.evaluate(() => document.body.scrollWidth <= innerWidth),
    );
    await shot("results");
    await page.getByRole("button", { name: "다시 측정하기" }).tap();
    await page.getByRole("button", { name: "측정 시작" }).tap();
    await page.getByRole("button", { name: "측정 중단" }).tap();
    await page.getByRole("heading", { name: "측정을 멈췄습니다" }).waitFor();
    assert.deepEqual(errors, []);
  } finally {
    console.log("page errors", errors);
  }
} finally {
  await browser.close();
  await site.close();
}
