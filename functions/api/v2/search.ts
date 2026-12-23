import { cachedJson, STATS_TTL } from "../_lib/cache";
import { Env, json, MAX_DEEP_ROWS, parsePage } from "../_lib/db";
import { parseV2Filters } from "./_lib/filters";
import { DEFAULT_LIMIT, rateLimit, rateLimitedResponse } from "../_lib/ratelimit";

const SELECT = `
  SELECT r.run_accession, r.study_accession, r.biosample_accession, r.bytes, r.spots,
         r.platform, r.instrument_model, r.library_strategy, r.submitted_date,
         r.fastq_ftp, r.fastq_bytes,
         s.organism, s.country, s.region, s.host, sub.center_name AS submitter,
         st.title AS study_title
  FROM ena_runs r
  JOIN samples s ON s.biosample_accession = r.biosample_accession
  JOIN studies st ON st.accession = r.study_accession
  LEFT JOIN submitters sub ON sub.id = st.submitter_id`;

// Sortable: only submitted_date is index-backed (idx_enaruns_submitted,
// backward scan for DESC). Any other column would force a full sort-scan
// per cache miss over the joined population — unacceptable on the D1 free
// tier — so the UI sorts other columns client-side within the current page.
const ORDER_BY: Record<string, string> = {
  date_desc: "ORDER BY r.submitted_date DESC",
  date_asc: "ORDER BY r.submitted_date ASC",
};

export const onRequestGet: PagesFunction<Env> = async ({ request, env }) => {
  const rl = await rateLimit(request, "v2-search", DEFAULT_LIMIT);
  if (!rl.allowed) return rateLimitedResponse("v2/search", rl.retryAfterSec);

  const url = new URL(request.url);
  const { clause, params } = parseV2Filters(url);
  const { page, pageSize } = parsePage(url);
  // Allowlisted sort — unknown values fall back to the default; the value
  // never reaches the SQL string.
  const sortKey = url.searchParams.get("sort") ?? "date_desc";
  const orderBy = ORDER_BY[sortKey] ?? ORDER_BY["date_desc"];

  // Deep-paging cap — same quota protection as /api/search: each uncached
  // page used to cost a JOIN COUNT + full sort (~130k+ row reads).
  if (page * pageSize > MAX_DEEP_ROWS) {
    return json({
      error: "page_limit",
      message:
        `Paging beyond ${MAX_DEEP_ROWS} rows is disabled to protect the ` +
        "database read quota. Narrow results with filters (organism, " +
        "platform, submitter, from/to, q) instead.",
    }, 422);
  }

  try {
    return await cachedJson(request, STATS_TTL, async () => {
      // Unfiltered totals come from the nightly R2 aggregate — zero D1 row
      // reads. parseV2Filters always prepends the mandatory Saudi scope, so
      // "unfiltered" is exactly the base clause and the summary's `runs`
      // count (same JOIN population) is the right number; an R2 miss falls
      // through to the live COUNT.
      const baseClause = " WHERE s.country = 'SA'";
      let total: number | null = null;
      if (clause === baseClause) {
        try {
          const obj = await env.AGGREGATES.get("aggregates/summary.json");
          if (obj) {
            const s = (await obj.json()) as { runs?: number };
            if (typeof s.runs === "number") total = s.runs;
          }
        } catch { /* R2 miss: fall through to the live count */ }
      }
      if (total === null) {
        const c = await env.DB.prepare(
          `SELECT COUNT(*) AS c FROM ena_runs r
           JOIN samples s ON s.biosample_accession = r.biosample_accession
           JOIN studies st ON st.accession = r.study_accession
           LEFT JOIN submitters sub ON sub.id = st.submitter_id${clause}`
        )
          .bind(...params)
          .first<{ c: number }>();
        total = c?.c ?? 0;
      }
      // Single-key DESC order rides idx_enaruns_submitted backwards
      // (the old run_accession tie-break forced a full scan + sort).
      const { results } = await env.DB.prepare(
        `${SELECT}${clause} ${orderBy} LIMIT ? OFFSET ?`
      )
        .bind(...params, pageSize, (page - 1) * pageSize)
        .all();
      return json({
        total,
        page,
        page_size: pageSize,
        items: results,
      });
    });
  } catch {
    return json(
      {
        error: "temporarily_unavailable",
        message:
          "Search is temporarily unavailable (daily database quota). Retry in a few minutes.",
      },
      503
    );
  }
};
