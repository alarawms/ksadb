import { cachedJson, SEARCH_TTL } from "./_lib/cache";
import { Env, json, MAX_DEEP_ROWS, parsePage } from "./_lib/db";
import { RUN_COLUMNS } from "./_lib/columns";
import { buildWhere, parseFilters } from "./_lib/filters";
import { DEFAULT_LIMIT, rateLimit, rateLimitedResponse } from "./_lib/ratelimit";

// Search results are cached briefly: the count query scans the runs table,
// and explorer-style filtering can generate many requests per minute.
// The rate limiter guards the same table against scripted abuse.

export const onRequestGet: PagesFunction<Env> = async ({ request, env }) => {
  const rl = await rateLimit(request, "search", DEFAULT_LIMIT);
  if (!rl.allowed) return rateLimitedResponse("search", rl.retryAfterSec);

  const url = new URL(request.url);
  const { clause, params } = buildWhere(parseFilters(url));
  const { page, pageSize } = parsePage(url);

  // Deep-paging cap: every uncached page used to cost a full-table scan +
  // COUNT (~96k row reads); paging crawlers exhausted the daily quota.
  if (page * pageSize > MAX_DEEP_ROWS) {
    return json({
      error: "page_limit",
      message:
        `Paging beyond ${MAX_DEEP_ROWS} rows is disabled to protect the ` +
        "database read quota. Narrow results with filters (organism, " +
        "platform, institution, year, q) instead.",
    }, 422);
  }

  try {
    return await cachedJson(request, SEARCH_TTL, async () => {
      // Unfiltered totals come from the nightly R2 aggregate — zero D1 row
      // reads. Only filtered queries pay for a live COUNT (index-backed),
      // and an R2 miss falls through to the live count anyway.
      let total: number | null = null;
      if (!clause) {
        try {
          const obj = await env.AGGREGATES.get("aggregates/v1-summary.json");
          if (obj) {
            const s = (await obj.json()) as { runs?: number };
            if (typeof s.runs === "number") total = s.runs;
          }
        } catch { /* R2 miss: fall through to the live count */ }
      }
      if (total === null) {
        const c = await env.DB.prepare(`SELECT COUNT(*) AS c FROM runs${clause}`)
          .bind(...params)
          .first<{ c: number }>();
        total = c?.c ?? 0;
      }

      const { results } = await env.DB.prepare(
        `SELECT ${RUN_COLUMNS} FROM runs${clause} ` +
        // Single-key DESC order rides idx_runs_published_dt backwards
        // (SQLite sorts NULLs last under DESC — same ordering as the old
        // `published_dt IS NULL, published_dt DESC, run_accession`, minus
        // the tie-break that forced a full scan + sort per query).
        "ORDER BY published_dt DESC LIMIT ? OFFSET ?"
      ).bind(...params, pageSize, (page - 1) * pageSize).all();

      return json({
        total,
        page,
        page_size: pageSize,
        items: results,
      });
    });
  } catch (err) {
    // cachedJson already tried the snapshot fallback for this URL; nothing
    // baked in means this filter combination has no snapshot. Degrade to a
    // clear 503 instead of a bare 500 so the UI can explain the situation.
    return json({
      error: "temporarily_unavailable",
      message:
        "Run search is temporarily unavailable: the daily database read quota " +
        "is exhausted and resets at midnight UTC. The default run list and " +
        "all aggregate dashboards still serve from snapshot.",
    }, 503);
  }
};
