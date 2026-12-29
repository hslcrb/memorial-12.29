import { mkdirSync, writeFileSync } from "node:fs";
import { build } from "esbuild";
export async function bundleWorker() {
  const generated = await build({
    entryPoints: ["worker/production.ts"],
    bundle: true,
    platform: "neutral",
    target: "es2022",
    format: "esm",
    write: false,
    metafile: true,
    loader: { ".sql": "text" },
    external: ["cloudflare:workers"],
  });
  const parts = Object.values(generated.metafile.outputs);
  const mod = parts[0];
  if (
    parts.length !== 1 ||
    mod.imports.some((v) => v.path !== "cloudflare:workers") ||
    !mod.exports.includes("MemorialRibbons") ||
    !mod.exports.includes("default")
  )
    throw new Error(
      "Expected one Worker module exporting MemorialRibbons and default",
    );
  return generated.outputFiles[0].text;
}
if (import.meta.main) {
  const code = await bundleWorker();
  mkdirSync(".cache", { recursive: true });
  writeFileSync(".cache/worker.js", code);
}
