// Observe actual WebGL star submissions in the exported app. No writes.
import { chromium } from "playwright";
import assert from "node:assert/strict";
import { existsSync, mkdirSync } from "node:fs";
import { preview } from "./preview.ts";

const server = await preview();
const browser = await chromium.launch({
  executablePath:
    process.env.CHROMIUM ||
    (existsSync("/usr/bin/chromium") ? "/usr/bin/chromium" : undefined),
  args: ["--enable-unsafe-swiftshader"],
});
const capture = process.env.CAPTURE;
if (capture) mkdirSync(capture, { recursive: true });
const errors: string[] = [];
try {
  for (const mobile of [false, true]) {
    const width = mobile ? 390 : 1180,
      height = mobile ? 844 : 740;
    const p = await browser.newPage({
      viewport: { width, height },
      hasTouch: mobile,
      isMobile: mobile,
      reducedMotion: "reduce",
    });
    p.setDefaultTimeout(100000);
    p.on("console", (m) => {
      if (m.type() === "error") {
        errors.push(m.text());
        console.error(m.text().slice(0, 1600));
      }
    });
    p.on("pageerror", (e) => errors.push(e.message));
    await p.addInitScript((mobile) => {
      const proto = WebGL2RenderingContext.prototype;
      const draw = proto.drawArrays;
      proto.drawArrays = function (mode, first, count) {
        if (mode === this.POINTS)
          document.documentElement.dataset.stars = String(count);
        return draw.call(this, mode, first, count);
      };
      if (mobile) {
        Object.defineProperty(navigator, "hardwareConcurrency", { value: 4 });
        Object.defineProperty(navigator, "deviceMemory", { value: 4 });
      }
    }, mobile);
    const press = async (key: string, name: string) => {
      await p.evaluate(() => {
        delete document.documentElement.dataset.stars;
      });
      await p.keyboard.press(key);
      await p.evaluate(
        () =>
          new Promise<void>((r) =>
            requestAnimationFrame(() => requestAnimationFrame(() => r())),
          ),
      );
      await p.waitForTimeout(200);
      const count = Number(await p.locator("html").getAttribute("data-stars"));
      const opt = await p
        .locator("#weather")
        .evaluate((n) => (n as HTMLSelectElement).selectedIndex);
      console.log({ mobile, name, opt, count });
      if (capture)
        await p.screenshot({
          path: capture + "/" + (mobile ? "phone-" : "") + name + ".jpg",
          quality: 95,
        });
      assert.deepEqual(errors, []);
      assert.equal(opt, Number(key));
      assert.equal(count, key === "6" ? (mobile ? 4096 : 8192) : 0);
    };
    await p.goto(server.url);
    await p.locator("#place[data-ready]").waitFor();
    await p.waitForTimeout(550);
    assert.equal(await p.locator("#weather option").count(), 8);
    await press("6", "night");
    await p.mouse.move(width * 0.4, height * 0.14);
    await p.mouse.down();
    await p.mouse.move(width * 0.41, height * 0.45);
    await p.mouse.up();
    await p.waitForTimeout(500);
    if (capture)
      await p.screenshot({
        path: capture + "/" + (mobile ? "phone-" : "") + "orion.jpg",
        quality: 96,
      });
    await p.mouse.move(width * 0.4, height * 0.23);
    await p.mouse.down();
    await p.mouse.move(width * 0.4, height * 0.105);
    await p.mouse.up();
    await press("7", "snowfall");
    await press("2", "dawn-blue");
    await press("6", "stars");
    await press("0", "afternoon");
    await p.close();
  }
} finally {
  await browser.close();
  await server.close();
}
