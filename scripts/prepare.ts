import { copyFileSync, cpSync, mkdirSync } from "node:fs";
import { build, context } from "esbuild";
export async function prepare(watch = false) {
  const opts = {
    entryPoints: ["src/contact.worker.ts"],
    alias: { three: "three/src/Three.js" },
    bundle: true,
    minify: true,
    format: "esm" as const,
    target: "es2022",
    outfile: "public/cloth.worker.js",
    legalComments: "none" as const,
  };
  mkdirSync("public/development", { recursive: true });
  cpSync("docs/images", "public/development/images", { recursive: true });
  copyFileSync("ribbon-base.svg", "public/ribbon-base.svg");
  if (watch) {
    const ctx = await context(opts);
    await ctx.rebuild();
    await ctx.watch();
    return ctx;
  }
  await build(opts);
}
if (import.meta.main) await prepare();
