import { copyFileSync, renameSync, rmSync, existsSync } from "node:fs";
if (!existsSync("out/index.html") || !existsSync("out/development/index.html"))
  throw Error("Incomplete Next export");
rmSync("dist", { recursive: true, force: true });
renameSync("out", "dist");
// Cloudflare normalizes /404.html to /404/. Keep one canonical file.
if (existsSync("dist/404/index.html")) rmSync("dist/404.html", { force: true });
copyFileSync("LICENSE", "dist/license.txt");
copyFileSync("LICENSES/legacy-MIT.txt", "dist/legacy-mit-license.txt");
copyFileSync("LICENSES/octicons.txt", "dist/octicons-license.txt");
copyFileSync("LICENSES/three.txt", "dist/three-license.txt");
copyFileSync("LICENSES/NanumPenScript.txt", "dist/pen-license.txt");
import { readFileSync, writeFileSync, unlinkSync } from "node:fs";
import { gzipSync, gunzipSync } from "node:zlib";
for (const name of ["air", "coast"]) {
  const path = "dist/" + name + ".glb";
  const original = readFileSync(path);
  const compressed = gzipSync(original, { level: 9 });
  writeFileSync(path + ".bin", compressed);
  if (!gunzipSync(readFileSync(path + ".bin")).equals(original))
    throw new Error("GLB mismatch");
  unlinkSync(path);
}
