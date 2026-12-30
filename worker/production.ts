import { DurableObject, WorkerEntrypoint } from "cloudflare:workers";
import { meshApi } from "../mesh/edge.js";
import { skies } from "../src/season.ts";

export class MeshDirectory extends WorkerEntrypoint {
  highlight() {
    return {id:"shore", detail:"해안의 풍경 " + skies.length + "가지 · 혼자 걷는 추모의 길"};
  }
}
import migration from "../migrations/0001_ribbons.sql";
import extra from "../migrations/0002_extra.sql";
import pen from "../migrations/0003_handwriting.sql";
import protection from "../migrations/0004_protection.sql";
import { type Database, admission, handleApi, isApi } from "./index.ts";
import { cleanPrivateData } from "./protection.ts";
import { type Access, Metrics, unavailable } from "./core.ts";
interface Bindings extends Access {
  RIBBONS: DurableObjectNamespace<MemorialRibbons>;
  ASSETS: Fetcher;
}

export class MemorialRibbons extends DurableObject<Bindings> {
  private readonly db: Database;
  private readonly metrics = new Metrics();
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
      if (
        !sql
          .exec("SELECT 1 FROM sqlite_schema WHERE name = 'shore_control'")
          .toArray().length
      )
        sql.exec(protection);
    });
    this.db = {
      atomic: (task) => ctx.storage.transactionSync(task),
      all: (query, ...args) => sql.exec(query, ...args).toArray(),
      run(query, ...args) {
        sql.exec(query, ...args);
        return sql
          .exec<{ changes: number }>("SELECT changes() AS changes")
          .one().changes;
      },
    };
  }

  async scheduleCleanup() {
    if ((await this.ctx.storage.getAlarm()) === null)
      await this.ctx.storage.setAlarm(Date.now() + 86_400_000);
  }
  async alarm() {
    if (cleanPrivateData(this.db, Date.now()))
      await this.ctx.storage.setAlarm(Date.now() + 86_400_000);
  }
  fetch(request: Request) {
    return handleApi(
      request,
      {
        DB: this.db,
        metrics: this.metrics,
        CHALLENGE_LIMITER: this.env.CHALLENGE_LIMITER,
        TURNSTILE_SITE_KEY: this.env.TURNSTILE_SITE_KEY,
        TURNSTILE_SECRET: this.env.TURNSTILE_SECRET,
        ADMIN_TOKEN: this.env.ADMIN_TOKEN,
        APPROVER_TOKEN: this.env.APPROVER_TOKEN,
        REPORT_KEY: this.env.REPORT_KEY,
        scheduleCleanup: () => this.scheduleCleanup(),
      },
      true,
    );
  }
}

export default {
  async fetch(request: Request, env: Bindings) {
    const path = new URL(request.url).pathname;
    if (path.startsWith("/api/mesh/")) {
      const response = await meshApi(request, env, "shore");
      // Keep this zone's automatic analytics beacon out of the SSO check.
      if (path === "/api/mesh/check") {
        response.headers.append("Cache-Control", "no-transform");
      }
      return response;
    }
    if (!isApi(path)) return env.ASSETS.fetch(request);
    try {
      const denied = await admission(request, env);
      if (denied) return denied;
      const id = env.RIBBONS.idFromName("shore-v1");
      return await env.RIBBONS.get(id).fetch(request);
    } catch {
      return unavailable();
    }
  },
};
