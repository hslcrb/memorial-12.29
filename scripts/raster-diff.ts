// Compare captures from LAYERS=1 and the default VIEW. This never opens
// the live site. Decode the PNG into RGB, independent of file metadata.
import { chromium } from "playwright";
import { readFileSync, existsSync, readdirSync } from "node:fs";
import { join } from "node:path";
const [before, after] = process.argv.slice(2);
if (!before || !after)
  throw Error("Pass the before and after capture directories");
const files = readdirSync(before)
  .filter((name) => /^\d+(-[A-Za-z_]+)?\.png$/.test(name))
  .sort();
if (!files.length) throw Error("No PNG captures");
const browser = await chromium.launch({
  executablePath:
    process.env.CHROMIUM ||
    (existsSync("/usr/bin/chromium") ? "/usr/bin/chromium" : undefined),
});
try {
  const p = await browser.newPage();
  const stats = [];
  for (const name of files) {
    const sources = [before, after].map(
      (dir) =>
        "data:image/png;base64," +
        readFileSync(join(dir, name)).toString("base64"),
    );
    const summary = await p.evaluate(
      async ({ sources, sky }) => {
        const pair = await Promise.all(
          sources.map(async (src) => {
            const image = new Image();
            image.src = src;
            await image.decode();
            if (image.width !== 304 || image.height !== 658)
              throw Error("Use the entry-level raster fixture");
            const canvas = document.createElement("canvas");
            canvas.width = image.width;
            canvas.height = image.height;
            const g = canvas.getContext("2d")!;
            g.drawImage(image, 0, 0);
            // The sky-only pass deliberately omits the sea and the path. Ignore
            // the lower cap, which has no visible pixels in the real scene.
            const fov = ((83 - (16 * 390) / 844) * Math.PI) / 180;
            const horizon = 329 * (1 - Math.tan(0.225) / Math.tan(fov * 0.5));
            return g.getImageData(0, 0, 304, sky ? Math.floor(horizon) : 658)
              .data;
          }),
        );
        const [a, b] = pair;
        let changed = 0,
          sum = 0,
          max = 0;
        for (let i = 0; i < a.length; i += 4) {
          let d = 0;
          for (let j = 0; j < 3; j++) {
            const diff = Math.abs(a[i + j] - b[i + j]);
            sum += diff;
            d = Math.max(d, diff);
          }
          if (d > 0) changed++;
          max = Math.max(max, d);
        }
        const pixels = a.length / 4;
        return { pixels, changed, max, mean: sum / (3 * pixels) };
      },
      { sources, sky: name.endsWith("-Sky_Winter_sky.png") },
    );
    stats.push({ name, ...summary });
  }
  console.log(JSON.stringify(stats, null, 2));
} finally {
  await browser.close();
}
