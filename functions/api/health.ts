import { cachedJson } from "./_lib/cache";
import { Env, json } from "./_lib/db";
import { HealthChecks, pickDataAsOf, staleness, summarizeStatus } from "./_lib/health";

/**
 * GET /api/health — binding + freshness probe for operators and the UI's
 * data-freshness badge. Always answers (never 5xx): a health check that
 * dies with the thing it checks is useless. D1 failure is reported as
 * `status: "degraded"`, not an error.
 *
 * Cost: a few tiny D1 point lookups (watermarks, run history, newest record
 * date) plus one R2 HEAD, cached 60s at the edge.
 */
export const onRequestGet: PagesFunction<Env> = async ({ request, env }) => {
  return cachedJson(request, 60, async () => {
    const checks: HealthChecks = {
      d1: "error",
      r2: "error",
      vectorize: env.STUDIES_INDEX ? "configured" : "missing",
      ai: env.AI ? "configured" : "missing",
    };

    const asOfCandidates: (string | null | undefined)[] = [];

    // Probe D1 liveness on its own, then guard every freshness lookup
    // individually. Two real failure modes drive this: the nightly star push
    // seeds runs without writing the sync_meta watermarks, and a closed D1
    // read quota makes the runs-table scan throw. Either way one failed
    // lookup must not erase the signals that did succeed.
    try {
      await env.DB.prepare("SELECT 1 AS ok").first();
      checks.d1 = "ok";
    } catch {
      // d1 stays "error" — that is the whole point of the probe
    }

    const d1First = async (sql: string, col: string): Promise<string | null> => {
      try {
        const row = await env.DB.prepare(sql).first<Record<string, string | null>>();
        return row?.[col] ?? null;
      } catch {
        return null;
      }
    };

    // Sync watermarks + run history — present only when the v2/v1 sync path
    // actually ran; the star push seeds the runs table without writing them.
    asOfCandidates.push(
      await d1First("SELECT value FROM sync_meta WHERE key = 'v2_last_sync'", "value"),
    );
    asOfCandidates.push(
      await d1First("SELECT value FROM sync_meta WHERE key = 'v1_last_refresh'", "value"),
    );
    asOfCandidates.push(
      await d1First("SELECT MAX(finished_at) AS t FROM sync_runs", "t"),
    );
    // Content-freshness fallback: the newest record date in the catalog.
    // Present when the D1 read quota is open; the scan throws when it is
    // closed, in which case the R2 signal below carries data_as_of.
    asOfCandidates.push(
      await d1First("SELECT MAX(published_dt) AS t FROM runs", "t"),
    );

    try {
      const obj = await env.AGGREGATES.get("aggregates/summary.json");
      checks.r2 = obj ? "ok" : "empty";
      // D1-independent freshness: the aggregate's R2 upload time is when the
      // last sync regenerated it. R2 is not subject to the D1 read quota, so
      // data_as_of stays meaningful even when every D1 lookup above is null.
      const uploaded = obj?.uploaded;
      if (uploaded) asOfCandidates.push(uploaded.toISOString());
    } catch {
      // r2 stays "error"
    }

    const dataAsOf = pickDataAsOf(asOfCandidates);
    return json({
      status: summarizeStatus(checks),
      data_as_of: dataAsOf,
      freshness: staleness(dataAsOf, Date.now()),
      checks,
    });
  });
};