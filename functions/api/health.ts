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

    try {
      await env.DB.prepare("SELECT 1 AS ok").first();
      checks.d1 = "ok";
      // Sync watermarks + run history — present only when the v2/v1 sync path
      // actually ran; the star push seeds the runs table without writing them.
      const wmV2 = await env.DB.prepare(
        "SELECT value FROM sync_meta WHERE key = 'v2_last_sync'",
      ).first<{ value: string }>();
      asOfCandidates.push(wmV2?.value ?? null);
      const wmV1 = await env.DB.prepare(
        "SELECT value FROM sync_meta WHERE key = 'v1_last_refresh'",
      ).first<{ value: string }>();
      asOfCandidates.push(wmV1?.value ?? null);
      const last = await env.DB.prepare(
        "SELECT MAX(finished_at) AS t FROM sync_runs",
      ).first<{ t: string | null }>();
      asOfCandidates.push(last?.t ?? null);
      // Content-freshness fallback: the newest record date in the catalog.
      // Always present when runs holds data, so data_as_of is never null while
      // stats work — this covers a catalog seeded via the star push.
      const newest = await env.DB.prepare(
        "SELECT MAX(published_dt) AS t FROM runs",
      ).first<{ t: string | null }>();
      asOfCandidates.push(newest?.t ?? null);
    } catch {
      // d1 stays "error" — that is the whole point of the probe
    }

    try {
      const obj = await env.AGGREGATES.get("aggregates/summary.json");
      checks.r2 = obj ? "ok" : "empty";
    } catch {
      // r2 stays "error"
    }

    const dataAsOf = pickDataAsOf(asOfCandidates);
    return json({
      status: summarizeStatus(checks),
      data_as_of: dataAsOf,
      freshness: staleness(dataAsOf, Date.now()),
      checks,
      build: "diag-lazyfix-probe-1",
    });
  });
};