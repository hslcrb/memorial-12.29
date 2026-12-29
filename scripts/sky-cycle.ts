// Render the actual Blender sky and sea in isolation. No API or live data.
// Step every update of an automatic cycle. Only draw the requested samples.
import { build } from "esbuild";
import { chromium } from "playwright";
import { existsSync, mkdirSync } from "node:fs";
import assert from "node:assert/strict";
import { preview } from "./preview.ts";

const compiled = await build({
  entryPoints: ["scripts/sky-fixture.ts"],
  write: false,
  format: "esm",
  bundle: true,
  target: "es2022",
});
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
  const p = await browser.newPage({ viewport: { width: 1040, height: 600 } });
  p.on("pageerror", (e) => {
    console.error(e.message);
    errors.push(e.message);
  });
  p.on("console", (m) => {
    if (m.type() === "error") errors.push(m.text());
  });
  await p.route("**/sky-cycle", (r) =>
    r.fulfill({
      contentType: "text/html",
      body: '<!doctype html><style>body{margin:0}</style><script type="module" src="/cycle.js"></script>',
    }),
  );
  await p.route("**/cycle.js", (r) =>
    r.fulfill({
      contentType: "text/javascript",
      body: compiled.outputFiles[0].text,
    }),
  );
  await p.goto(server.url + "/sky-cycle", { timeout: 90000 });
  await p.waitForFunction(() => "sample" in window, undefined, {
    timeout: 90000,
  });
  async function sample(time: number, angle: number, name?: string) {
    const data = await p.evaluate(
      ([time, angle]) => window.sample(time, angle),
      [time, angle],
    );
    console.log(JSON.stringify(data));
    assert.equal(data.error, 0);
    assert.deepEqual(errors, []);
    if (name && capture)
      await p.screenshot({ path: capture + "/" + name + ".jpg", quality: 96 });
    return data;
  }
  const rough = await sample(16, -0.13, "rough");
  const calm = await sample(39, -0.13, "calm");
  assert.ok(rough.swell > 3 * calm.swell);
  await sample(98, 0.12, "twilight");
  const streak = await sample(103.34, 0.302, "shower");
  assert.ok(streak.meteors);
  assert.equal(streak.points, 4096);
  const dark = await sample(120, 0.34, "night-sea");
  assert.ok(dark.night === 1 && !dark.meteors);
  const snow = await sample(212, 0.03, "night-snow");
  assert.ok(
    snow.snow === 1 &&
      snow.night === 1 &&
      !snow.stars &&
      !snow.meteors &&
      snow.points === 0,
  );
  const morning = await sample(280, 0.14, "first-light");
  assert.ok(morning.dawn > 0 && morning.night > 0);
  const day = await sample(325, 0.04, "sunrise");
  assert.ok(day.dawn === 1 && !day.stars && !day.meteors);
  const end = await sample(day.cycle, 0);
  assert.ok(!end.stars && end.night === 0 && end.bursts >= 3);
  assert.ok(end.min < 0.5 && end.max > 1.22);
} finally {
  await browser.close();
  await server.close();
}
