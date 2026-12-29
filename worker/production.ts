import { DurableObject } from "cloudflare:workers";
import migration from "../migrations/0001_ribbons.sql";
import extra from "../migrations/0002_extra.sql";
import pen from "../migrations/0003_handwriting.sql";
import handler, { type Database } from "./index.ts";
interface Bindings {
  RIBBONS: DurableObjectNamespace<MemorialRibbons>;
  ASSETS: Fetcher;
  WRITE_LIMITER: RateLimit;
}

export class MemorialRibbons extends DurableObject<Bindings> {
  private readonly db: Database;
  constructor(ctx: DurableObjectState, env: Bindings) {
    super(ctx, env);
    const sql = ctx.storage.sql;
    ctx.storage.transactionSync(() => {
      if (
        !sql
          .exec("SELECT 1 FROM sqlite_schema WHERE name = 'ribbons'")
          .toArray().length
      ) {
        sql.exec(migration);
      }
      if (
        !sql.exec("SELECT 1 FROM sqlite_schema WHERE name = 'extra'").toArray()
          .length
      ) {
        sql.exec(extra);
      }
      if (
        !sql
          .exec("SELECT 1 FROM sqlite_schema WHERE name = 'handwriting'")
          .toArray().length
      ) {
        sql.exec(pen);
      }
    });
    this.db = {
      prepare(query) {
        return {
          bind(...args) {
            return {
              all: () => ({
                success: true,
                results: sql.exec(query, ...args).toArray(),
              }),
              run() {
                sql.exec(query, ...args);
                const meta = sql
                  .exec<{ changes: number }>("SELECT changes() AS changes")
                  .one();
                return { success: true, meta };
              },
            };
          },
        };
      },
    };
  }

  fetch(request: Request) {
    return handler.fetch(request, {
      DB: this.db,
      WRITE_LIMITER: this.env.WRITE_LIMITER,
    });
  }
}

export default {
  async fetch(request: Request, env: Bindings) {
    if (new URL(request.url).pathname !== "/api/ribbons")
      return env.ASSETS.fetch(request);
    try {
      const id = env.RIBBONS.idFromName("shore-v1");
      return await env.RIBBONS.get(id).fetch(request);
    } catch {
      return Response.json(
        { error: "unavailable" },
        {
          status: 503,
          headers: { "Cache-Control": "no-store" },
        },
      );
    }
  },
};
