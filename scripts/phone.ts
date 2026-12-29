// Real wall-clock sampling. Only drive a new tab, and only on a named USB phone.
import { chromium, type Browser, type Page } from "playwright";
import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { parseArgs } from "node:util";
import assert from "node:assert/strict";
import { CAPACITY } from "../src/slots.ts";
import { trialFixture } from "../src/trial.ts";
import { choosePhoneWalk, readPhoneReport } from "./phone-report.ts";
import type { PoseRequest } from "../src/simulation.ts";
import { preview } from "./preview.ts";

const { values } = parseArgs({
  options: {
    serial: { type: "string" },
    all: { type: "boolean" },
    repeat: { type: "boolean" },
    software: { type: "boolean" },
    low: { type: "boolean" },
    seconds: { type: "string", default: "18" },
  },
});
const software = !!values.software;
const repeat = !!values.repeat;
assert.ok(!repeat || values.all, "--repeat requires --all");
const seconds = Number(values.seconds);
assert.ok(
  Number.isFinite(seconds) && seconds >= 1 && seconds <= 120,
  "--seconds must be between 1 and 120",
);
assert.ok(
  !values.all || seconds === 18,
  "The three-weather walk uses 18 seconds per scene",
);
assert.ok(!values.low || software, "--low requires --software");
assert.ok(!software || !values.serial, "Choose --serial OR --software");
const serial = values.serial || process.env.ANDROID_SERIAL;
if (!software && !serial)
  throw Error(
    "No Android phone selected. Pass --serial <your USB device> or explicitly use --software for a Chromium simulation.",
  );
assert.ok(
  existsSync((process.env.MEMORIAL_DIST || "dist") + "/index.html"),
  "Run npm run build first",
);

function adb(...args: string[]) {
  return execFileSync("adb", ["-s", serial!, ...args], {
    encoding: "utf8",
    timeout: 10000,
  }).trim();
}
function checkUSB() {
  assert.match(serial!, /^[A-Za-z0-9._-]+$/);
  assert.ok(
    !process.env.ADB_SERVER_SOCKET && !process.env.ANDROID_ADB_SERVER_ADDRESS,
    "Use your local adb server",
  );
  assert.match(
    adb("get-devpath"),
    /^usb:/,
    "Select your own authorized USB phone",
  );
  assert.notEqual(
    adb("shell", "getprop", "ro.kernel.qemu"),
    "1",
    "Android emulator",
  );
  assert.notEqual(
    adb("shell", "getprop", "ro.boot.qemu"),
    "1",
    "Android emulator",
  );
}
if (!software) checkUSB();

const { center: dense, count, messages } = trialFixture();
assert.equal(count, 52);
const fixture = [...messages.values()];

type Trace = {
  sent: number;
  replies: number;
  wind: number;
  peak: number;
  rain: number;
  center: number;
  centers: number[];
  ties: number;
  minimum: number;
  maximum: number;
  firstLevel?: string;
};
declare global {
  interface Window {
    phoneTrace: Trace;
    drewRibbons: boolean;
  }
}

async function measure(page: Page, url: string) {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("console", (m) => {
    if (m.type() === "error") errors.push(m.text().slice(0, 180));
  });
  await page.route("**/*", (route) => {
    const req = route.request(),
      target = new URL(req.url());
    if (req.method() !== "GET" || target.origin !== url) {
      errors.push("Blocked " + req.method() + " " + target.pathname);
      return route.abort();
    }
    if (target.pathname === "/api/ribbons" && !values.all) {
      const from = Number(target.searchParams.get("from")),
        to = Number(target.searchParams.get("to"));
      return route.fulfill({
        json: {
          revision: 1,
          ribbons: fixture.filter((r) => r.segment >= from && r.segment <= to),
        },
      });
    }
    if (target.pathname.startsWith("/api/")) {
      errors.push("Unexpected API request");
      return route.abort();
    }
    return route.continue();
  });
  await page.addInitScript((low) => {
    if (low) {
      Object.defineProperty(navigator, "hardwareConcurrency", { value: 4 });
      Object.defineProperty(navigator, "deviceMemory", { value: 4 });
    }
    if (location.pathname === "/development/phone/") return;
    const t: Trace = (window.phoneTrace = {
      sent: 0,
      replies: 0,
      wind: 0,
      peak: 0,
      rain: 0,
      center: Infinity,
      centers: [],
      ties: 0,
      minimum: Infinity,
      maximum: 0,
    });
    const Base = Worker;
    window.Worker = class extends Base {
      constructor(...args: ConstructorParameters<typeof Worker>) {
        super(...args);
        this.addEventListener("message", () => t.replies++);
      }
      postMessage(
        ...args: [PoseRequest, (Transferable[] | StructuredSerializeOptions)?]
      ) {
        const pose = args[0];
        t.firstLevel ??= document.getElementById("place")?.dataset.level;
        t.sent++;
        t.wind = pose.wind;
        t.peak = Math.max(t.peak, pose.wind);
        if (pose.spots && pose.center !== undefined) {
          t.ties = new Set(
            pose.spots.map((a) => a.segment + ":" + a.slot),
          ).size;
          t.minimum = Math.min(t.minimum, t.ties);
          t.maximum = Math.max(t.maximum, t.ties);
          if (pose.center !== t.center) t.centers.push(pose.center);
          t.center = pose.center;
        }
        return Reflect.apply(Base.prototype.postMessage, this, args);
      }
    };
    // One boolean per refresh, even when a mesh has multiple passes.
    const proto = WebGL2RenderingContext.prototype,
      draw = proto.drawElementsInstanced;
    // Waiting for strong wind alone can start the timer during a clear gust.
    // Watch the rain uniform on WebGL itself until the crossfade is over.
    const uniform = proto.uniform1f,
      find = proto.getUniformLocation;
    const rain = new WeakSet<WebGLUniformLocation>();
    proto.getUniformLocation = function (program, name) {
      const location = find.call(this, program, name);
      if (location && name === "rain") rain.add(location);
      return location;
    };
    proto.uniform1f = function (location, value) {
      if (location && rain.has(location)) t.rain = value;
      return uniform.call(this, location, value);
    };
    proto.drawElementsInstanced = function (mode, n, type, offset, instances) {
      if (
        instances > 0 &&
        this.canvas instanceof HTMLCanvasElement &&
        this.canvas.id === "place"
      )
        window.drewRibbons = true;
      draw.call(this, mode, n, type, offset, instances);
    };
  }, !!values.low);
  await page.goto(values.all ? url + "/development/phone/" : url, {
    timeout: 120000,
  });
  if (values.all) {
    await choosePhoneWalk(page, repeat);
    await page.getByRole("button", { name: "측정 시작" }).click();
  }
  await page.locator("#place[data-ready]").waitFor({ timeout: 180000 });
  const info = await page.evaluate(() => {
    const canvas = document.querySelector<HTMLCanvasElement>("#place")!;
    const gl = canvas.getContext("webgl2")!,
      ext = gl.getExtension("WEBGL_debug_renderer_info");
    return {
      agent: navigator.userAgent,
      touch: navigator.maxTouchPoints,
      cores: navigator.hardwareConcurrency,
      memory: (navigator as Navigator & { deviceMemory?: number }).deviceMemory,
      gpu: ext ? String(gl.getParameter(ext.UNMASKED_RENDERER_WEBGL)) : null,
      css: [innerWidth, innerHeight],
      dpr: devicePixelRatio,
    };
  });
  if (!software) {
    assert.match(info.agent, /Android/i);
    assert.doesNotMatch(info.gpu || "", /SwiftShader|llvmpipe/i);
  }
  assert.ok(info.touch > 0);
  if (values.all) {
    const result = await readPhoneReport(page, repeat);
    assert.deepEqual(errors, []);
    console.log(
      JSON.stringify(
        {
          mode: software ? "software Chromium touch" : "Android USB Chrome",
          lowOverride: !!values.low,
          info,
          ...result,
        },
        null,
        2,
      ),
    );
    return;
  }
  const report = await page.evaluate(
    async ({ dense, ms }) => {
      const t = window.phoneTrace,
        canvas = document.querySelector<HTMLCanvasElement>("#place")!;
      const weather = document.querySelector<HTMLSelectElement>("#weather")!;
      document.querySelector<HTMLInputElement>("#still")!.checked = false;
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "5" }));
      let x = 0.34;
      function walk(target: number) {
        // The normal wheel handler clamps each horizontal displacement at 0.6 m.
        while (Math.abs(target - x) > 1e-7) {
          const dx = Math.min(0.59, Math.max(-0.59, target - x));
          canvas.dispatchEvent(new WheelEvent("wheel", { deltaX: dx / 0.003 }));
          x += dx;
        }
      }
      const start = dense - 7.29;
      walk(start);
      const next = () => new Promise<number>((ok) => requestAnimationFrame(ok));
      const deadline = performance.now() + 180000;
      while (t.center !== -2 || t.rain !== 1 || t.wind < 1.2 || t.replies < 2) {
        if (performance.now() > deadline)
          throw Error("Rain or cloth worker not ready");
        await next();
      }
      const first = await next();
      let previous = first,
        renders = 0,
        turnMs = 0,
        progress = 0;
      const full = ms >= 18000;
      const landmarksMs: number[] = [];
      const posted = t.sent,
        completed = t.replies;
      t.centers = [t.center];
      t.minimum = t.maximum = t.ties;
      t.peak = t.wind;
      window.drewRibbons = false;
      const intervals: number[] = [],
        denseDraws = [0, 0];
      const settings: {
        ms: number;
        level?: string;
        width: number;
        height: number;
      }[] = [];
      for (;;) {
        if (document.hidden || t.rain !== 1 || weather.selectedIndex !== 5)
          throw Error("Keep the rain scene visible");
        const elapsed = previous - first,
          last = settings.at(-1);
        if (
          last?.width !== canvas.width ||
          last.height !== canvas.height ||
          last.level !== canvas.dataset.level
        )
          settings.push({
            ms: Math.round(elapsed),
            level: canvas.dataset.level,
            width: canvas.width,
            height: canvas.height,
          });
        if (full ? landmarksMs.length === 4 : elapsed >= ms) break;
        if (!turnMs && progress >= 0.5) turnMs = elapsed;
        walk(start + 14.58 * (1 - Math.abs(2 * progress - 1)));
        const now = await next();
        const delta = now - previous;
        intervals.push(delta);
        previous = now;
        if (window.drewRibbons) {
          renders++;
          if (Math.abs(x - dense) <= 0.5) denseDraws[turnMs ? 1 : 0]++;
          window.drewRibbons = false;
          if (full && progress === (landmarksMs.length + 1) / 4)
            landmarksMs.push(now - first);
        }
        // Cap only the user's next displacement. A long real frame may not
        // jump over the dense metre or a turn. Keep the entire interval and
        // every worker response, even if the walk takes longer than requested.
        progress = Math.min(
          progress + delta / ms,
          full ? (landmarksMs.length + 1) / 4 : 1,
        );
      }
      return {
        elapsedMs: previous - first,
        intervals,
        renders,
        posted: t.sent - posted,
        completed: t.replies - completed,
        centers: t.centers,
        minimumTies: t.minimum,
        maximumTies: t.maximum,
        peakWind: t.peak,
        firstLevel: t.firstLevel,
        settings,
        turnMs,
        landmarksMs,
        denseDraws,
      };
    },
    { dense, ms: seconds * 1000 },
  );
  const { intervals, ...rest } = report;
  intervals.sort((a, b) => a - b);
  const n = intervals.length;
  const median =
    (intervals[Math.floor((n - 1) / 2)] + intervals[Math.floor(n / 2)]) / 2;
  console.log(
    JSON.stringify(
      {
        mode: software ? "software Chromium touch" : "Android USB Chrome",
        lowOverride: !!values.low,
        seconds,
        info,
        denseMetres: dense,
        knotsPerMetre: count,
        ...rest,
        raf: n,
        medianMs: median,
        p95Ms: intervals[Math.ceil(0.95 * n) - 1],
        maxMs: intervals.at(-1),
        over50ms: intervals.filter((ms) => ms > 50).length,
        over100ms: intervals.filter((ms) => ms > 100).length,
        submittedPerSecond: (report.renders * 1000) / report.elapsedMs,
        errors,
      },
      null,
      2,
    ),
  );
  assert.deepEqual(errors, []);
  assert.equal(report.minimumTies, 3 * CAPACITY);
  assert.equal(report.maximumTies, 3 * CAPACITY);
  assert.ok(report.renders && report.completed && report.peakWind >= 1.2);
  if (values.low) assert.equal(report.firstLevel, "2");
  if (seconds >= 18) {
    assert.deepEqual(report.centers, [-2, -1, 0, -1, -2]);
    assert.ok(
      report.turnMs && report.denseDraws.every((n) => n > 0),
      "Missing dense metre in one direction",
    );
  }
}

const server = await preview();
const port = "tcp:" + new URL(server.url).port;
let browser: Browser | undefined,
  page: Page | undefined,
  forward: string | undefined,
  reversed = false;
try {
  if (software) {
    browser = await chromium.launch({
      executablePath:
        process.env.CHROMIUM ||
        (existsSync("/usr/bin/chromium") ? "/usr/bin/chromium" : undefined),
      args: ["--enable-unsafe-swiftshader", "--use-angle=swiftshader"],
    });
    page = await browser.newPage({
      hasTouch: true,
      isMobile: true,
      viewport: { width: 390, height: 844 },
      deviceScaleFactor: 2,
      serviceWorkers: "block",
    });
  } else {
    adb("reverse", "--no-rebind", port, port);
    reversed = true;
    forward = adb("forward", "tcp:0", "localabstract:chrome_devtools_remote");
    assert.match(forward, /^\d+$/);
    browser = await chromium.connectOverCDP("http://127.0.0.1:" + forward, {
      noDefaults: true,
      timeout: 15000,
    });
    page = await browser.contexts()[0].newPage();
    await page.bringToFront();
  }
  // rAF pauses on a locked phone. Let the normal shutdown path remove both
  // port mappings if the user stops the walk or Chrome stops responding.
  const interrupted = new AbortController();
  const stop = () => interrupted.abort(Error("Phone walk interrupted"));
  process.once("SIGINT", stop);
  process.once("SIGTERM", stop);
  const timer = setTimeout(
    stop,
    (values.all ? 300 + 600 * (repeat ? 3 : 1) : 300 + seconds * 3) * 1000,
  );
  try {
    await Promise.race([
      measure(page, server.url),
      new Promise<never>((_, reject) =>
        interrupted.signal.addEventListener(
          "abort",
          () => reject(interrupted.signal.reason),
          { once: true },
        ),
      ),
    ]);
  } finally {
    clearTimeout(timer);
    process.off("SIGINT", stop);
    process.off("SIGTERM", stop);
  }
} finally {
  await page?.close().catch(console.error);
  await browser?.close().catch(console.error);
  if (forward)
    try {
      adb("forward", "--remove", "tcp:" + forward);
    } catch (e) {
      console.error(e);
    }
  if (reversed)
    try {
      adb("reverse", "--remove", port);
    } catch (e) {
      console.error(e);
    }
  await server.close();
}
