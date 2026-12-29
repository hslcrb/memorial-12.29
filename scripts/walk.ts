// Exercise every draw of a short, occupied, rainy walk in a local build.
// The clock is controlled. These counts measure submissions, never FPS.
import { preview } from "./preview.ts";
import { chromium } from "playwright";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { CAPACITY, SKY } from "../src/slots.ts";
import type { PoseRequest } from "../src/simulation.ts";
type Walk = {
  frames: number[];
  wind: number[];
  centers: number[];
  ties: number;
  poses: number;
  shifts: number;
};
declare global {
  interface Window {
    stormWalk: Walk;
  }
}
const server = await preview();
const browser = await chromium.launch({
  executablePath:
    process.env.CHROMIUM ||
    (existsSync("/usr/bin/chromium") ? "/usr/bin/chromium" : undefined),
  args: ["--enable-unsafe-swiftshader"],
});
try {
  const page = await browser.newPage({
    viewport: { width: 390, height: 844 },
    isMobile: true,
    hasTouch: true,
    deviceScaleFactor: 2,
    reducedMotion: "no-preference",
  });
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("console", (m) => {
    if (m.type() === "error") errors.push(m.text().slice(0, 200));
  });

  const ribbons = [];
  for (let segment = -4; segment <= 2; segment++)
    for (let slot = 0; slot < CAPACITY; slot++)
      ribbons.push({
        segment,
        slot,
        color: SKY,
        message: "기억",
        ...(slot % 2 ? { ink: "1AFF___.AAABBB" } : {}),
      });
  await page.addInitScript(
    (n) => {
      Object.defineProperty(navigator, "hardwareConcurrency", { value: n });
      Object.defineProperty(navigator, "deviceMemory", { value: n });
    },
    process.argv.includes("--low") ? 4 : 8,
  );
  await page.addInitScript((fixtures) => {
    const liveFetch = window.fetch.bind(window);
    window.fetch = (resource, init) => {
      const url = new URL(
        resource instanceof Request ? resource.url : resource,
        location.href,
      );
      if (
        url.pathname === "/api/ribbons" &&
        (!init?.method || init.method === "GET")
      ) {
        const from = Number(url.searchParams.get("from")),
          to = Number(url.searchParams.get("to"));
        return Promise.resolve(
          Response.json({
            revision: 1,
            ribbons: fixtures.filter(
              (r) => r.segment >= from && r.segment <= to,
            ),
          }),
        );
      }
      return liveFetch(resource, init);
    };
    const trace: Walk = (window.stormWalk = {
      frames: [],
      wind: [],
      centers: [],
      ties: 0,
      poses: 0,
      shifts: 0,
    });
    const Base = window.Worker;
    window.Worker = class extends Base {
      constructor(...args: ConstructorParameters<typeof Worker>) {
        super(...args);
        this.addEventListener("message", () => trace.poses++);
      }
      postMessage(
        ...args: [PoseRequest, (Transferable[] | StructuredSerializeOptions)?]
      ) {
        const pose = args[0];
        if (pose.spots) {
          trace.ties = pose.spots.length;
          if (pose.center !== undefined) trace.centers.push(pose.center);
        }
        trace.wind.push(pose.wind);
        if (trace.wind.length === 1) {
          window.dispatchEvent(new KeyboardEvent("keydown", { key: "5" }));
          // Move to x = -7.46 m. Look diagonally along the wire, then walk west.
          for (let i = 0; i < 13; i++)
            document
              .getElementById("place")!
              .dispatchEvent(new WheelEvent("wheel", { deltaX: -200 }));
          window.dispatchEvent(
            new KeyboardEvent("keydown", { key: "ArrowLeft" }),
          );
        }
        return Reflect.apply(Base.prototype.postMessage, this, args);
      }
    };
    const gl = WebGL2RenderingContext.prototype;
    const uniform = gl.uniform1f,
      find = gl.getUniformLocation;
    const rain = new WeakSet<WebGLUniformLocation>();
    let storm = 0;
    gl.getUniformLocation = function (program, name) {
      const location = find.call(this, program, name);
      if (location && name === "rain") rain.add(location);
      return location;
    };
    gl.uniform1f = function (location, value) {
      if (location && rain.has(location)) storm = value;
      return uniform.call(this, location, value);
    };
    let triangles = 0,
      clock = 0;
    for (const name of [
      "drawElements",
      "drawArrays",
      "drawElementsInstanced",
      "drawArraysInstanced",
    ] as const) {
      const original = gl[name];
      Object.defineProperty(gl, name, {
        configurable: true,
        value: function (
          this: WebGL2RenderingContext,
          mode: number,
          ...args: number[]
        ) {
          if (mode === this.TRIANGLES)
            triangles +=
              (args[name.includes("Arrays") ? 1 : 0] / 3) *
              (name.endsWith("Instanced") ? args.at(-1)! : 1);
          return Reflect.apply(original, this, [mode, ...args]);
        },
      });
    }
    const raf = requestAnimationFrame.bind(window);
    window.requestAnimationFrame = (fn) =>
      raf(() => {
        if (trace.frames.length >= 8) return;
        // Allow the previous pose to finish before advancing the artificial
        // clock. Otherwise a busy CPU walks several metres before the first draw.
        if (trace.poses < trace.wind.length) {
          window.requestAnimationFrame(fn);
          return;
        }
        // Start in full rain, so an eight-frame controlled replay does not
        // accidentally count the new 1.35 second crossfade from afternoon.
        if (!trace.wind.length) {
          const menu = document.querySelector<HTMLSelectElement>("#weather");
          if (menu) menu.selectedIndex = 5;
        }
        triangles = 0;
        clock += 100;
        fn(clock);
        if (
          triangles &&
          trace.ties === 576 &&
          storm === 1 &&
          document.querySelector("#place[data-ready]") &&
          document.querySelector<HTMLSelectElement>("#weather")
            ?.selectedIndex === 5
        ) {
          trace.frames.push(triangles);
          if (trace.frames.length === 4) {
            window.dispatchEvent(
              new KeyboardEvent("keyup", { key: "ArrowLeft" }),
            );
            window.dispatchEvent(
              new KeyboardEvent("keydown", { key: "ArrowRight" }),
            );
            trace.shifts++;
          }
        }
      });
  }, ribbons);
  await page.goto(server.url);
  try {
    await page.waitForFunction(
      () => window.stormWalk.frames.length === 8,
      null,
      { polling: 300, timeout: 240000 },
    );
  } finally {
    console.log(await page.evaluate(() => window.stormWalk), errors);
  }
  const trace = await page.evaluate(() => window.stormWalk);
  const info = await page.evaluate(() => {
    const c = document.querySelector<HTMLCanvasElement>("#place")!;
    return { level: c.dataset.level, width: c.width, height: c.height };
  });
  console.log(
    info,
    "submitted",
    trace.frames.reduce((a, b) => a + b, 0),
  );
  if (!process.env.BASELINE)
    assert.equal(info.level, process.argv.includes("--low") ? "2" : "1");
  assert.deepEqual(trace.centers, [0, -1]);
  assert.equal(trace.shifts, 1);
  assert.ok(trace.poses >= 2 && Math.max(...trace.wind) > 1.2);
  assert.deepEqual(errors, []);
  if (process.env.CAPTURE)
    await page.screenshot({
      path: process.env.CAPTURE + "/walk.jpg",
      quality: 93,
    });
} finally {
  await browser.close();
  await server.close();
}
