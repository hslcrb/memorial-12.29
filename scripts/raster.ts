import { build } from "esbuild";
import { chromium } from "playwright";
import { preview } from "./preview.ts";
import { mkdirSync, writeFileSync, existsSync } from "node:fs";

const tag = process.env.CAPTURE ?? ".cache/raster";
mkdirSync(tag, { recursive: true });
const bundle = await build({
  entryPoints: [process.env.RASTER_ENTRY ?? "scripts/raster-scene.ts"],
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
type Bench = Awaited<ReturnType<typeof import("./raster-scene.ts").setup>>;
declare global {
  interface Window {
    bench: Bench;
    probe: typeof import("./raster-scene.ts");
  }
}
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
    if (m.text().startsWith("Lighting")) console.log(m.text());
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
  await p.evaluate(async () => {
    window.bench = await window.probe.setup();
  });
  console.log(browser.version());
  const results = [];
  for (const mode of (process.env.MODES ?? "6").split(",").map(Number)) {
    const info = await p.evaluate(
      ([n, x, pitch, yaw]) => window.bench.pose(n, x, pitch, yaw),
      [mode, ...(process.env.VIEW ?? "0,-.225,-.79").split(",").map(Number)],
    );
    console.log({ mode, ...info });
    const passes = process.env.PASSES?.split("|") ?? [
      "all",
      "scissor",
      "shadow",
      "none",
      ...info.groups,
      "-ribbons",
      "-Ground",
      "-Ocean,Sky",
    ];
    const draw = async (pass: string, save = false) => {
      const { image, ...v } = await p.evaluate(
        ([name, s]: [string, boolean]) => window.bench.draw(name, s),
        [pass, save] as [string, boolean],
      );
      if (errors.length) throw Error(errors.join("\n"));
      if (image)
        writeFileSync(
          tag +
            "/" +
            mode +
            (pass === "all" ? "" : "-" + pass.replace(/[^a-z0-9]+/gi, "_")) +
            ".png",
          Buffer.from(image.split(",")[1], "base64"),
        );
      return v;
    };
    console.log("first draw", (await draw("shadow")).ms);
    await draw("all");
    await draw("all", true);
    if (process.env.LAYERS)
      for (const pass of ["ribbons", "Sky,Winter sky", "precip"])
        await draw(pass, true);
    const n = Number(process.env.RUNS ?? 5);
    for (let i = 0; i < n; i++) {
      for (const pass of i % 2 ? [...passes].reverse() : passes) {
        const v = await draw(pass);
        console.log(
          mode,
          i,
          v.pass,
          v.ms.toFixed(1),
          v.submit.toFixed(1),
          v.calls,
          v.tris,
        );
        results.push({ mode, round: i, ...v });
      }
    }
    for (const pass of passes) {
      const times = results
        .filter((r) => r.pass === pass && r.mode === mode)
        .map((r) => r.ms)
        .sort((a, b) => a - b);
      if (times.length)
        console.log(
          "median",
          mode,
          pass,
          (
            (times[Math.floor(times.length / 2)] +
              times[Math.floor((times.length - 1) / 2)]) /
            2
          ).toFixed(1),
        );
    }
    writeFileSync(tag + "/timings.json", JSON.stringify(results, null, 2));
  }
} finally {
  await browser.close();
  await local.close();
}
