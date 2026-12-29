import { build } from "esbuild";
import { chromium } from "playwright";
import { preview } from "./preview.ts";
import { writeFileSync, existsSync } from "node:fs";
import { gzipSync } from "node:zlib";
// Equal steps in azimuth and elevation sine give equal solid angles.
// These nine basis functions are orthogonal on the grid after removing
// the tiny nonzero grid mean of the last one. Project each RGB channel.
function reportFit(samples: number[]) {
  const average = -1 / (64 * 64);
  const rows = Array.from({ length: 64 * 64 }, (_, i) => {
    const y = (Math.floor(i / 64) + 0.5 - 32) / 32;
    const a = (((i % 64) + 0.5) * Math.PI) / 32;
    const r = Math.sqrt(1 - y * y),
      x = r * Math.cos(a),
      z = r * Math.sin(a);
    return [
      1,
      x,
      y,
      z,
      x * y,
      y * z,
      x * z,
      x * x - z * z,
      3 * y * y - 1 - average,
    ];
  });
  const fit = rows[0].map((_, j) => {
    const scale = rows.reduce((s, row) => s + row[j] * row[j], 0);
    return [0, 1, 2].map(
      (c) =>
        rows.reduce((s, row, i) => s + row[j] * samples[4 * i + c], 0) / scale,
    );
  });
  let max = 0,
    total = 0;
  for (const [i, row] of rows.entries()) {
    for (let c = 0; c < 3; c++) {
      const error = Math.abs(
        samples[4 * i + c] - row.reduce((sum, v, j) => sum + v * fit[j][c], 0),
      );
      total += error;
      max = Math.max(max, error);
    }
  }
  for (let c = 0; c < 3; c++) fit[0][c] -= average * fit[8][c];
  console.log(
    "CoastalLight coefficients in src/marsh.ts (last row is subtracted)",
  );
  for (const rgb of fit) console.log(rgb.map((n) => n.toFixed(5)).join(", "));
  console.log({ mean: total / (4096 * 3), max });
  if (max > 0.007)
    throw Error(
      "Check the plate and the lighting approximation before rebaking",
    );
}

const bundle = await build({
  entryPoints: ["scripts/bake-light.ts"],
  bundle: true,
  format: "iife",
  globalName: "probe",
  minify: true,
  write: false,
});
const local = await preview();
const browser = await chromium.launch({
  executablePath:
    process.env.CHROMIUM ||
    (existsSync("/usr/bin/chromium") ? "/usr/bin/chromium" : undefined),
  args: ["--enable-unsafe-swiftshader"],
});
try {
  const p = await browser.newPage({
    viewport: { width: 390, height: 844 },
    deviceScaleFactor: 2,
    hasTouch: true,
    isMobile: true,
  });
  const errors: string[] = [];
  p.on("pageerror", (e) => errors.push(e.message));
  p.on("console", (m) => {
    if (m.type() === "error") errors.push(m.text().slice(0, 1500));
  });
  await p.route("**/*", (r) =>
    new URL(r.request().url()).origin !== local.url
      ? r.abort()
      : r.request().url().endsWith("/profile")
        ? r.fulfill({
            contentType: "text/html",
            body: "<!doctype html><title>probe</title>",
          })
        : r.continue(),
  );
  await p.goto(local.url + "/profile");
  await p.addScriptTag({ content: bundle.outputFiles[0].text });
  const result = await p.evaluate(() =>
    (
      window as unknown as { probe: typeof import("./bake-light.ts") }
    ).probe.bake(),
  );
  if (errors.length) throw Error(errors.join("\n"));
  reportFit(result.samples);
  const arr = Uint16Array.from(result.values);
  if (arr.length !== 392832 || !arr.every((v) => v > 0 && v < 0x7c00))
    throw Error("Bad radiance data");
  for (let k = arr.length - 1; k >= 3; k--) arr[k] -= arr[k - 3];
  const bytes = gzipSync(Buffer.from(arr.buffer), { level: 9 });
  console.log("Radiance bytes", bytes.length);
  writeFileSync("public/shore-light.bin", bytes);
} finally {
  await browser.close();
  await local.close();
}
