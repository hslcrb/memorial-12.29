// Operator console. No remote destination for alarms and no individual events.
import { readFileSync } from "node:fs";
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
  const { edge, db, storage } = t.accounts[0];
  const { api, fatal } = t.zones[0];
  // Missing aggregates must never produce a green result.
  const e = edge[0].sum,
    d = db[0].sum,
    s = storage[0].sum;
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
    const input = process.argv.includes("--stdin")
      ? JSON.parse(readFileSync(0, "utf8"))
      : await collect();
    const { BUDGET_USD, PROJECTED_USD } = process.env;
    const result = summarize(
      input.counts,
      BUDGET_USD ? Number(BUDGET_USD) : undefined,
      PROJECTED_USD ? Number(PROJECTED_USD) : undefined,
    );
    console.log(
      JSON.stringify(
        { through: new Date(input.time).toISOString(), ...result },
        null,
        2,
      ),
    );
    if (result.warnings.length) process.exitCode = 2;
  } catch {
    console.error(
      "집계를 확인하지 못했습니다. 읽기 권한과 입력 범위를 점검하세요.",
    );
    process.exitCode = 1;
  }
}
