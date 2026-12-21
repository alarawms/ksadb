import { cachedJson } from "./_lib/cache";
import { Env, json } from "./_lib/db";
import { HealthChecks, pickDataAsOf, staleness, summarizeStatus } from "./_lib/health";

/**
 * GET /api/health — binding + freshness probe for operators and the UI's
 * data-freshness badge. Always answers (never 5xx): a health check that
 * dies with the thing it checks is useless. D1 failure is reported as
 * `status: "degraded"`, not an error.
 *
 * Cost: two tiny D1 point lookups + one R2 HEAD, cached 60s at the edge.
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
      const wm = await env.DB.prepare(
        "SELECT value FROM sync_meta WHERE key = 'v2_last_sync'",
      ).first<{ value: string }>();
      asOfCandidates.push(wm?.value ?? null);
      const last = await env.DB.prepare(
        "SELECT MAX(finished_at) AS t FROM sync_runs",
      ).first<{ t: string | null }>();
      asOfCandidates.push(last?.t ?? null);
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
    });
  });
};