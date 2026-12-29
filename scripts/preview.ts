import type { Access } from "../worker/core.ts";
import { createReadStream } from "node:fs";
import { stat } from "node:fs/promises";
import { extname, resolve, sep } from "node:path";
import { localServer } from "../worker/local.ts";

const mime: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".txt": "text/plain; charset=utf-8",
  ".svg": "image/svg+xml",
  ".webp": "image/webp",
  ".jpg": "image/jpeg",
  ".glb": "model/gltf-binary",
  ".woff2": "font/woff2",
  ".json": "application/json",
};
export function preview(
  port = 0,
  database = ":memory:",
  bindings: Access = {},
) {
  const root = resolve(process.env.MEMORIAL_DIST || "dist");
  return localServer(
    async (req, res) => {
      try {
        const path = decodeURIComponent(
          new URL(req.url || "/", "http://localhost").pathname,
        );
        let target = resolve(root, "." + path);
        if (target !== root && !target.startsWith(root + sep)) throw Error();
        if ((await stat(target)).isDirectory())
          target = resolve(target, "index.html");
        const file = await stat(target);
        if (!file.isFile()) throw Error();
        res.writeHead(200, {
          "Content-Type": mime[extname(target)] || "application/octet-stream",
          "Content-Length": file.size,
        });
        if (req.method === "HEAD") return void res.end();
        createReadStream(target)
          .on("error", () => res.destroy())
          .pipe(res);
      } catch {
        res.writeHead(404);
        res.end();
      }
    },
    port,
    database,
    bindings,
  );
}
if (import.meta.main) {
  const app = await preview(
    Number(process.env.PORT || 4173),
    process.env.MEMORIAL_DB || ".cache/ribbons.sqlite",
  );
  console.log(app.url);
}
