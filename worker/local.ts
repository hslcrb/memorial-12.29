import { mkdirSync, readFileSync } from "node:fs";
import { dirname } from "node:path";
import { DatabaseSync } from "node:sqlite";
import worker, { isApi, type Database } from "./index.ts";
import { type Access, Metrics } from "./core.ts";
import { nonce } from "./private.ts";
import { cleanPrivateData } from "./protection.ts";
import { createServer, type RequestListener } from "node:http";
import { Readable } from "node:stream";

function openStore(filename: string): Database & { close(): void } {
  if (filename !== ":memory:")
    mkdirSync(dirname(filename), { recursive: true });
  const sqlite = new DatabaseSync(filename, { timeout: 3000 });
  try {
    sqlite.exec("BEGIN IMMEDIATE");
    if (sqlite.prepare("PRAGMA user_version").get()?.user_version === 0) {
      const migration = new URL(
        "../migrations/0001_ribbons.sql",
        import.meta.url,
      );
      sqlite.exec(readFileSync(migration, "utf8"));
      sqlite.exec("PRAGMA user_version = 1");
    }
    if (sqlite.prepare("PRAGMA user_version").get()?.user_version === 1) {
      const extra = new URL("../migrations/0002_extra.sql", import.meta.url);
      sqlite.exec(readFileSync(extra, "utf8"));
      sqlite.exec("PRAGMA user_version = 2");
    }
    if (sqlite.prepare("PRAGMA user_version").get()?.user_version === 2) {
      const pen = new URL(
        "../migrations/0003_handwriting.sql",
        import.meta.url,
      );
      sqlite.exec(readFileSync(pen, "utf8"));
      sqlite.exec("PRAGMA user_version = 3");
    }
    if (sqlite.prepare("PRAGMA user_version").get()?.user_version === 3) {
      sqlite.exec(
        readFileSync(
          new URL("../migrations/0004_protection.sql", import.meta.url),
          "utf8",
        ),
      );
      sqlite.exec("PRAGMA user_version=4");
    }
    sqlite.exec("COMMIT");
  } catch (error) {
    sqlite.close();
    throw error;
  }

  return { ...sqliteDatabase(sqlite), close: () => sqlite.close() };
}

export function sqliteDatabase(sqlite: DatabaseSync): Database {
  return {
    all(query, ...params) {
      return sqlite.prepare(query).all(...params);
    },
    run(query, ...params) {
      return Number(sqlite.prepare(query).run(...params).changes);
    },
    atomic(task) {
      sqlite.exec("BEGIN IMMEDIATE");
      try {
        const result = task();
        sqlite.exec("COMMIT");
        return result;
      } catch (error) {
        sqlite.exec("ROLLBACK");
        throw error;
      }
    },
  };
}

// Serve the very same API in front of Next's dev handler or a static export.
// Bind only loopback. A preview must never issue a write to production.
export async function localServer(
  handler: RequestListener,
  port = 0,
  filename = ":memory:",
  bindings: Access = {},
) {
  const DB = openStore(filename);
  const metrics = new Metrics();
  const env = {
    DB,
    metrics,
    REPORT_KEY: filename === ":memory:" ? nonce() : undefined,
    ...bindings,
  };
  let nextCleanup = 0;
  const server = createServer(async (req, res) => {
    if (!req.url || !isApi(req.url.split("?")[0])) return handler(req, res);
    try {
      const url = new URL(req.url, "http://" + req.headers.host);
      const headers = new Headers();
      for (let i = 0; i < req.rawHeaders.length; i += 2)
        headers.append(req.rawHeaders[i], req.rawHeaders[i + 1]);
      const init: RequestInit & { duplex: "half" } = {
        method: req.method,
        headers,
        duplex: "half",
      };
      if (req.method === "POST")
        init.body = Readable.toWeb(req) as ReadableStream<
          Uint8Array<ArrayBuffer>
        >;
      if (Date.now() >= nextCleanup) {
        cleanPrivateData(DB, Date.now());
        nextCleanup = Date.now() + 86_400_000;
      }
      const response = await worker.fetch(new Request(url, init), env);
      res.writeHead(response.status, Object.fromEntries(response.headers));
      res.end(Buffer.from(await response.arrayBuffer()));
    } catch {
      res.writeHead(503, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ error: "unavailable" }));
    }
  });
  server.once("close", () => DB.close());
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, "127.0.0.1", () => {
      server.off("error", reject);
      resolve();
    });
  });
  const address = server.address();
  if (!address || typeof address === "string")
    throw Error("missing local server");
  return {
    url: "http://127.0.0.1:" + address.port,
    httpServer: server,
    close: () =>
      new Promise<void>((resolve, reject) =>
        server.close((e) => (e ? reject(e) : resolve())),
      ),
  };
}
