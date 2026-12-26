import { Env, json } from "../_lib/db";
import { rateLimit, rateLimitedResponse, DEFAULT_LIMIT } from "../_lib/ratelimit";

/**
 * Batch sample-metadata lookup for the amplicon export. The collection page
 * POSTs the run accessions it is about to export; this returns the samples'
 * descriptive fields so the export can write a QIIME2 metadata sheet and hand
 * it to nf-core/ampliseq via --metadata (barplots, diversity, differential
 * abundance). POST (not GET) because a collection can carry hundreds of
 * accessions and URL length is not a safe bound.
 *
 * Quota care: accessions are de-duplicated, validated to alphanumeric ENA
 * accessions, capped, and bound as parameters (never interpolated). One
 * indexed JOIN over ena_runs→samples, so a full collection is a single cheap
 * read. Fail-open on rate limiting, like every other endpoint here.
 */
const MAX_ACCESSIONS = 500;
const ACC_RE = /^[A-Za-z0-9]+$/;

export const onRequestPost: PagesFunction<Env> = async ({ request, env }) => {
  const rl = await rateLimit(request, "v2/sample-metadata", DEFAULT_LIMIT);
  if (!rl.allowed) return rateLimitedResponse("v2/sample-metadata", rl.retryAfterSec);

  let accessions: string[] = [];
  try {
    const body = (await request.json()) as { accessions?: unknown };
    if (Array.isArray(body.accessions)) {
      const seen = new Set<string>();
      for (const a of body.accessions) {
        if (typeof a === "string" && ACC_RE.test(a)) seen.add(a);
        if (seen.size >= MAX_ACCESSIONS) break;
      }
      accessions = [...seen];
    }
  } catch {
    return json(
      { error: "bad_request", message: "Expected JSON body {accessions: [...]}." },
      400,
    );
  }
  if (!accessions.length) return json({ items: [] });

  const placeholders = accessions.map(() => "?").join(",");
  try {
    const { results } = await env.DB.prepare(
      `SELECT r.run_accession, s.organism, s.tax_id, s.host, s.tissue,
              s.country, s.region, s.collection_date, s.lat_lon
       FROM ena_runs r
       JOIN samples s ON s.biosample_accession = r.biosample_accession
       WHERE r.run_accession IN (${placeholders})`,
    )
      .bind(...accessions)
      .all();
    return json({ items: results });
  } catch {
    return json(
      {
        error: "temporarily_unavailable",
        message: "Sample metadata lookup is temporarily unavailable (daily quota).",
      },
      503,
    );
  }
};