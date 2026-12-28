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
