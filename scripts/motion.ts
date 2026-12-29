type Trace = {
  jobs: number;
  returns: number;
  max: number;
  poses: number[];
  widths: number[];
  shadows: number[];
};
declare global {
  interface Window {
    budgetTrace: Trace;
  }
}
// Feed a controlled slow clock to the real application and its Web Worker.
// Suppress intermediate triangle submissions on software WebGL. Render both
// boundary frames, inspect drawing buffer sizes and check the live poses.
// This exercises the adaptation path. It does not measure FPS.
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { chromium } from "playwright";
import { preview } from "./preview.ts";
const server = await preview();
const url = server.url;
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
    isMobile: true,
    hasTouch: true,
    deviceScaleFactor: 2,
    reducedMotion: "no-preference",
  });
  p.on("pageerror", (e) => errors.push(e.message));
  p.on("console", (m) => {
    if (m.type() === "error") errors.push(m.text().slice(0, 200));
  });
  await p.addInitScript(() => {
    // Start at the standard phone tier regardless of CI host CPU count.
    Object.defineProperty(navigator, "deviceMemory", { value: 8 });
    Object.defineProperty(navigator, "hardwareConcurrency", { value: 8 });
    const trace: Trace = (window.budgetTrace = {
      jobs: 0,
      returns: 0,
      max: 0,
      poses: [],
      widths: [],
      shadows: [],
    });
    const Base = window.Worker;
    window.Worker = class extends Base {
      constructor(...args: ConstructorParameters<typeof Worker>) {
        super(...args);
        this.addEventListener("message", (e) => {
          trace.returns++;
          trace.poses.push(e.data.buffer[25 * 8]);
        });
      }
      postMessage(
        ...args: [unknown, (Transferable[] | StructuredSerializeOptions)?]
      ) {
        trace.jobs++;
        trace.max = Math.max(trace.max, trace.jobs - trace.returns);
        return Reflect.apply(Base.prototype.postMessage, this, args);
      }
    };
    let step = 0,
      t = 0;
    const raf = requestAnimationFrame.bind(window);
    window.requestAnimationFrame = (fn) =>
      raf(() => {
        if (step >= 24) return;
        t += 55;
        fn(t);
        if (document.querySelector("canvas[data-ready]")) {
          step++;
          trace.widths.push(
            document.querySelector<HTMLCanvasElement>("canvas[data-ready]")!
              .width,
          );
        }
      });
    const proto = WebGL2RenderingContext.prototype;
    for (const k of [
      "drawElements",
      "drawArrays",
      "drawArraysInstanced",
      "drawElementsInstanced",
    ] as const) {
      const orig = proto[k];
      Object.defineProperty(proto, k, {
        configurable: true,
        value: function (this: WebGL2RenderingContext, ...args: number[]) {
          if (!step || step === 22) return Reflect.apply(orig, this, args);
        },
      });
    }
    const viewport = proto.viewport;
    proto.viewport = function (x, y, w, h) {
      if (w === h && [1024, 512].includes(w)) trace.shadows.push(w);
      return viewport.call(this, x, y, w, h);
    };
  });
  await p.goto(url);
  await p.waitForFunction(() => window.budgetTrace.widths.length === 24, null, {
    polling: 200,
    timeout: 120000,
  });
  const r = await p.evaluate(() => window.budgetTrace);
  assert.equal(r.max, 1);
  assert.ok(r.returns >= 2 && new Set(r.poses).size > 1);
  assert.ok(r.shadows.includes(1024) && r.shadows.includes(512));
  assert.ok(r.widths[0] > r.widths.at(-1)!);
  assert.deepEqual(errors, []);
  console.log(
    "Completed poses",
    r.returns,
    "max pending",
    r.max,
    "drawing widths",
    [...new Set(r.widths)],
    "shadow widths",
    [...new Set(r.shadows)],
  );
} finally {
  await browser.close();
  await server.close();
}
