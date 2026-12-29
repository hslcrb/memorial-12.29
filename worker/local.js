import { mkdirSync, readFileSync } from "node:fs";
import { dirname } from "node:path";
import { DatabaseSync } from "node:sqlite";
import worker from "./index.js";

function openStore(filename) {
  if (filename !== ":memory:")
    mkdirSync(dirname(filename), { recursive: true });
  const sqlite = new DatabaseSync(filename, { timeout: 3000 });
  try {
    sqlite.exec("BEGIN IMMEDIATE");
    if (sqlite.prepare("PRAGMA user_version").get().user_version === 0) {
      const migration = new URL(
        "../migrations/0001_ribbons.sql",
        import.meta.url,
      );
      sqlite.exec(readFileSync(migration, "utf8"));
      sqlite.exec("PRAGMA user_version = 1");
    }
    if (sqlite.prepare("PRAGMA user_version").get().user_version === 1) {
      const extra = new URL("../migrations/0002_extra.sql", import.meta.url);
      sqlite.exec(readFileSync(extra, "utf8"));
      sqlite.exec("PRAGMA user_version = 2");
    }
    if (sqlite.prepare("PRAGMA user_version").get().user_version === 2) {
      const pen = new URL("../migrations/0003_handwriting.sql", import.meta.url);
      sqlite.exec(readFileSync(pen, "utf8"));
      sqlite.exec("PRAGMA user_version = 3");
    }
    sqlite.exec("COMMIT");
  } catch (error) {
    sqlite.close();
    throw error;
  }

  // Match the subset of D1 used by the Worker, including the number of changed rows.
  return {
    close: () => sqlite.close(),
    prepare(sql) {
      const statement = sqlite.prepare(sql);
      return {
        bind(...args) {
          return {
            run: () => ({ success: true, meta: statement.run(...args) }),
            all: () => ({ success: true, results: statement.all(...args) }),
          };
        },
      };
    },
  };
}

export function configureRibbons(server) {
  const DB = openStore(process.env.MEMORIAL_DB || ".cache/ribbons.sqlite");
  server.httpServer?.once("close", () => DB.close());
  server.middlewares.use(async (req, res, next) => {
    if (req.url.split("?")[0] !== "/api/ribbons") return next();
    try {
      const protocol = req.socket.encrypted ? "https" : "http";
      const url = new URL(req.url, protocol + "://" + req.headers.host);
      const request = new Request(url, {
        method: req.method,
        headers: req.headers,
        body: req.method === "POST" ? req : undefined,
        duplex: "half",
      });
      const response = await worker.fetch(request, { DB });
      const bytes = Buffer.from(await response.arrayBuffer());
      res.writeHead(response.status, Object.fromEntries(response.headers));
      res.end(bytes);
    } catch {
      res.writeHead(503, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ error: "unavailable" }));
    }
  });
}
