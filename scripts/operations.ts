// Operator console. No remote destination for alarms and no individual events.
import { readFileSync } from "node:fs";
import { setTimeout as sleep } from "node:timers/promises";
import { parseArgs } from "node:util";
const query = `query($zone:String!,$ns:String!,$account:String!,$start:Time!,$end:Time!) {
 viewer {
 accounts(filter:{accountTag:$account}){
    edge:workersInvocationsAdaptive(limit:1,filter:{datetime_geq:$start,datetime_lt:$end,scriptName:"memorial-1229"}){ sum { requests errors}}
    db:durableObjectsInvocationsAdaptiveGroups(limit:1,filter:{datetime_geq:$start,datetime_lt:$end,scriptName:"memorial-1229"}){ sum { requests errors wallTime}}
    storage:durableObjectsPeriodicGroups(limit:1,filter:{datetime_geq:$start,datetime_lt:$end,namespaceId:$ns}){ sum { rowsRead rowsWritten duration}}
  }
  zones(filter:{zoneTag:$zone}){
    api:httpRequestsAdaptiveGroups(limit:32,filter:{datetime_geq:$start,datetime_lt:$end,clientRequestHTTPHost:"memorial1229.kr",clientRequestPath:"/api/ribbons"}){count dimensions{edgeResponseStatus}}
    fatal:httpRequestsAdaptiveGroups(limit:1,filter:{datetime_geq:$start,datetime_lt:$end,clientRequestHTTPHost:"memorial1229.kr",edgeResponseStatus:522}){count}
  }
 }
}`;
type Totals = {
  accounts: {
    edge: { sum: { requests: number; errors: number } }[];
    db: { sum: { requests: number; errors: number; wallTime: number } }[];
    storage: {
      sum: { rowsRead: number; rowsWritten: number; duration: number };
    }[];
  }[];
  zones: {
    api: { dimensions: { edgeResponseStatus: number }; count: number }[];
    fatal: { count: number }[];
  }[];
};
const quotas = {
  worker: 100000,
  object: 100000,
  rowsRead: 5000000,
  rowsWritten: 100000,
  duration: 13000,
};
function nonnegative(v: number) {
  if (!Number.isFinite(v) || v < 0) throw Error("invalid aggregate");
  return v;
}
export function summarize(t: Totals, budget?: number, estimate?: number) {
  if (t.accounts.length !== 1 || t.zones.length !== 1)
    throw Error("missing scope");
  const { edge, db, storage } = t.accounts[0];
  const { api, fatal } = t.zones[0];
  if (
    edge.length !== 1 ||
    db.length !== 1 ||
    storage.length !== 1 ||
    fatal.length > 1 ||
    api.length >= 32
  )
    throw Error("incomplete aggregates");
  const seen = new Set<number>();
  for (const row of api) {
    const code = row.dimensions.edgeResponseStatus;
    if (!Number.isInteger(code) || code < 100 || code > 599 || seen.has(code))
      throw Error("invalid status");
    seen.add(code);
    nonnegative(row.count);
  }
  // Missing aggregates must never produce a green result.
  const e = edge[0].sum,
    d = db[0].sum,
    s = storage[0].sum;
  nonnegative(d.wallTime);
  const usage = {
    worker: e.requests,
    object: d.requests,
    rowsRead: s.rowsRead,
    rowsWritten: s.rowsWritten,
    duration: s.duration,
  };
  const warnings: string[] = [];
  for (const key of Object.keys(quotas) as (keyof typeof quotas)[]) {
    if (nonnegative(usage[key]) >= quotas[key] * 0.8)
      warnings.push(key + " ≥ 80%");
  }
  if (nonnegative(e.errors) + nonnegative(d.errors) > 0)
    warnings.push("Worker/DO errors");
  const count = (from: number, to = from) =>
    api.reduce(
      (n, { count, dimensions: { edgeResponseStatus: code } }) =>
        n + (code >= from && code <= to ? nonnegative(count) : 0),
      0,
    );
  const total = count(100, 599),
    limited = count(429),
    failed = count(500, 599);
  const timeout = fatal.reduce((n, g) => n + nonnegative(g.count), 0);
  if (limited || failed || timeout)
    warnings.push("check API 429/5xx and site 522");
  const costReady = budget !== undefined && estimate !== undefined;
  if (costReady) {
    if (!nonnegative(budget)) throw Error("budget must be positive");
    if (nonnegative(estimate) >= budget * 0.8)
      warnings.push("projected cost ≥ 80%");
  }
  return {
    usage,
    errors: { edge: e.errors, db: d.errors },
    api: {
      total,
      limited,
      failed,
      unchanged: count(304),
      created: count(201),
      limitedRatio: total ? limited / total : null,
      failedRatio: total ? failed / total : null,
    },
    site522: timeout,
    objectMeanWallUs: d.requests ? nonnegative(d.wallTime) / d.requests : null,
    costReady,
    warnings,
  };
}
type Snapshot = { time: string; counts: Totals };
// Derive an interval only from two comparable cumulative snapshots. A
// correction in an adaptive count cannot be interpreted as negative traffic.
export function interval(previous: Snapshot, current: Snapshot) {
  const start = new Date(previous.time),
    end = new Date(current.time);
  const seconds = (end.getTime() - start.getTime()) / 1000;
  if (!(seconds > 0)) throw Error("out of order");
  if (start.toISOString().slice(0, 10) !== end.toISOString().slice(0, 10))
    return { state: "reset" as const };
  const a = summarize(previous.counts),
    b = summarize(current.counts);
  const walls = (t: Totals) => nonnegative(t.accounts[0].db[0].sum.wallTime);
  const apiCounts = new Map<number, number>();
  for (const [snapshot, sign] of [
    [previous, -1],
    [current, 1],
  ] as const)
    for (const row of snapshot.counts.zones[0].api) {
      const code = row.dimensions.edgeResponseStatus;
      apiCounts.set(code, (apiCounts.get(code) ?? 0) + sign * row.count);
    }
  const usage = {
    worker: b.usage.worker - a.usage.worker,
    object: b.usage.object - a.usage.object,
    rowsRead: b.usage.rowsRead - a.usage.rowsRead,
    rowsWritten: b.usage.rowsWritten - a.usage.rowsWritten,
    duration: b.usage.duration - a.usage.duration,
  };
  const errors = {
    edge: b.errors.edge - a.errors.edge,
    db: b.errors.db - a.errors.db,
    site522: b.site522 - a.site522,
  };
  const wall = walls(current.counts) - walls(previous.counts);
  if (
    [
      wall,
      ...apiCounts.values(),
      ...Object.values(usage),
      ...Object.values(errors),
    ].some((x) => x < 0)
  )
    return { state: "revised" as const };
  const total = b.api.total - a.api.total;
  const limited = b.api.limited - a.api.limited,
    failed = b.api.failed - a.api.failed;
  return {
    state: "ok" as const,
    from: start.toISOString(),
    seconds,
    usage,
    errors,
    api: {
      total,
      read: apiCounts.get(200) ?? 0,
      unchanged: apiCounts.get(304) ?? 0,
      created: apiCounts.get(201) ?? 0,
      limited,
      failed,
      limitedRatio: total ? limited / total : null,
      failedRatio: total ? failed / total : null,
    },
    objectMeanWallUs: usage.object ? wall / usage.object : null,
    rowsReadPerObjectCall: usage.object ? usage.rowsRead / usage.object : null,
  };
}

async function collect() {
  const {
    CF_ZONE_ID: zone,
    CF_ACCOUNT_ID: account,
    CF_NAMESPACE_ID: ns,
    CLOUDFLARE_API_TOKEN: token,
  } = process.env;
  if (!zone || !account || !ns || !token) throw Error("configuration required");
  const end = new Date(Date.now() - 120000).toISOString();
  const start = end.slice(0, 10) + "T00:00:00.000Z";
  const r = await fetch("https://api.cloudflare.com/client/v4/graphql", {
    method: "POST",
    redirect: "error",
    headers: {
      Authorization: "Bearer " + token,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      query,
      variables: { zone, account, ns, start, end },
    }),
    signal: AbortSignal.timeout(15000),
  });
  if (!r.ok) throw Error("metrics unavailable");
  const result = await r.json();
  if (result.errors?.length) throw Error("incomplete response");
  return { time: end, counts: result.data.viewer as Totals };
}
if (import.meta.main) {
  try {
    const {
      values: { stdin, watch },
    } = parseArgs({
      options: { stdin: { type: "boolean" }, watch: { type: "boolean" } },
    });
    if (stdin && watch) throw Error("choose one input");
    const { BUDGET_USD, PROJECTED_USD } = process.env;
    let previous: Snapshot | undefined;
    do {
      const started = Date.now();
      const input: Snapshot & { previous?: Snapshot } = stdin
        ? JSON.parse(readFileSync(0, "utf8"))
        : await collect();
      const result = summarize(
        input.counts,
        BUDGET_USD ? Number(BUDGET_USD) : undefined,
        PROJECTED_USD ? Number(PROJECTED_USD) : undefined,
      );
      const prior = input.previous ?? previous;
      const recent = prior ? interval(prior, input) : undefined;
      if (recent?.state === "revised")
        result.warnings.push("cumulative values revised; skip interval");
      console.log(
        JSON.stringify(
          { through: new Date(input.time).toISOString(), ...result, recent },
          null,
          watch ? 0 : 2,
        ),
      );
      if (!watch) {
        if (result.warnings.length) process.exitCode = 2;
        break;
      }
      if (result.warnings.length)
        console.error("운영 경고", result.warnings.join(", "));
      previous = input;
      await sleep(Math.max(0, 300000 - (Date.now() - started)));
    } while (watch);
  } catch {
    console.error(
      "집계를 확인하지 못했습니다. 읽기 권한과 입력 범위를 점검하세요.",
    );
    process.exitCode = 1;
  }
}
