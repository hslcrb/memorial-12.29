// Count actual WebGL submissions, including shadow passes, in a local build.
// This is not a frame-rate estimate or a test on a physical handset.
import { preview } from "vite";
import { chromium } from "playwright";
import { existsSync } from "node:fs";
process.env.MEMORIAL_DB = ":memory:";
const server = await preview({ preview: { host: "127.0.0.1", port: 0 } });
const browser = await chromium.launch({
  executablePath:
    process.env.CHROMIUM ||
    (existsSync("/usr/bin/chromium") ? "/usr/bin/chromium" : undefined),
  args: ["--enable-unsafe-swiftshader"],
});
try {
  const page = await browser.newPage({
    viewport: { width: 390, height: 844 },
    deviceScaleFactor: 2,
    isMobile: true,
    hasTouch: true,
    reducedMotion: "reduce",
  });
  await page.addInitScript(() => {
    const p = WebGL2RenderingContext.prototype;
    const count = (window.draws = { calls: 0, triangles: 0 });
    for (const name of [
      "drawArrays",
      "drawElements",
      "drawArraysInstanced",
      "drawElementsInstanced",
    ]) {
      const orig = p[name];
      p[name] = function (mode, ...args) {
        if (mode === this.TRIANGLES) {
          count.calls++;
          count.triangles +=
            (args[name.includes("Arrays") ? 1 : 0] / 3) *
            (name.endsWith("Instanced") ? args.at(-1) : 1);
        }
        return orig.call(this, mode, ...args);
      };
    }
    const raf = window.requestAnimationFrame.bind(window);
    window.requestAnimationFrame = (fn) =>
      raf((t) => {
        count.triangles = 0;
        count.calls = 0;
        fn(t);
        if (
          count.calls &&
          document.querySelector("[data-ready]") &&
          !window.initial
        )
          window.initial = { ...count };
      });
  });
  page.on("pageerror", (err) => console.error(err));
  await page.goto("http://127.0.0.1:" + server.httpServer.address().port);
  await page.waitForFunction(() => !!window.initial, null, { timeout: 90000 });
  console.log(
    await page.evaluate(() => ({
      resolution: [place.width, place.height],
      ...initial,
    })),
  );
} finally {
  await browser.close();
  await server.close();
}
