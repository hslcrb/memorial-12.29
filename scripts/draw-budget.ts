type Count = { calls: number; triangles: number };
declare global {
  interface Window {
    draws: Count;
    initial?: Count;
  }
}
// Count actual WebGL submissions, including shadow passes, in a local build.
// This is not a frame-rate estimate or a test on a physical handset.
import { preview } from "./preview.ts";
import { chromium } from "playwright";
import { existsSync } from "node:fs";
const server = await preview();
const url = server.url;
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
  await page.addInitScript(
    (n) => {
      Object.defineProperty(navigator, "hardwareConcurrency", { value: n });
      Object.defineProperty(navigator, "deviceMemory", { value: n });
    },
    process.argv.includes("--low") ? 4 : 8,
  );
  await page.addInitScript(() => {
    const p = WebGL2RenderingContext.prototype;
    const count = (window.draws = { calls: 0, triangles: 0 });
    for (const name of [
      "drawArrays",
      "drawElements",
      "drawArraysInstanced",
      "drawElementsInstanced",
    ] as const) {
      const orig = p[name];
      Object.defineProperty(p, name, {
        configurable: true,
        value: function (
          this: WebGL2RenderingContext,
          mode: number,
          ...args: number[]
        ) {
          if (mode === this.TRIANGLES) {
            count.calls++;
            count.triangles +=
              (args[name.includes("Arrays") ? 1 : 0] / 3) *
              (name.endsWith("Instanced") ? args.at(-1)! : 1);
          }
          return Reflect.apply(orig, this, [mode, ...args]);
        },
      });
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
  await page.goto(url);
  await page.waitForFunction(() => !!window.initial, null, { timeout: 90000 });
  console.log(
    await page.evaluate(() => ({
      level: document.querySelector("canvas")!.dataset.level,
      resolution: [
        document.querySelector("canvas")!.width,
        document.querySelector("canvas")!.height,
      ],
      ...window.initial,
    })),
  );
} finally {
  await browser.close();
  await server.close();
}
