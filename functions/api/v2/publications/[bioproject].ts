import { cachedJson, STATS_TTL } from "../../_lib/cache";
import { Env, json } from "../../_lib/db";

/**
 * Slim lookup into the O9 publications aggregate for a single BioProject.
 * The full aggregate (~300 KB, every project) is too heavy to fetch per page
 * view, so this reads it once (cached) and returns just the requested
 * project's linked papers. Papers are study-level (keyed by BioProject),
 * sourced by sync/literature.py from Europe PMC mentions, NCBI elink formal
 * links, and OpenAlex/Crossref citation counts. Quota-careful: one cached R2
 * read per project, fail-closed to a clear 503 on error.
 */
const ACC_RE = /^[A-Za-z0-9]+$/;

interface AggProject {
  title?: string | null;
  institution?: string | null;
  papers?: unknown[];
}

export const onRequestGet: PagesFunction<Env> = async ({ request, env, params }) => {
  const bioproject = String(params.bioproject);
  if (!ACC_RE.test(bioproject)) {
    return json({ error: "bad_request", message: "Invalid BioProject accession." }, 400);
  }
  try {
    return await cachedJson(request, STATS_TTL, async () => {
      let agg: { projects?: Record<string, AggProject> } | null = null;
      if (env.AGGREGATES_BASE_URL) {
        const r = await fetch(`${env.AGGREGATES_BASE_URL}/aggregates/publications.json`);
        if (!r.ok) {
          return json({ error: "aggregate not built yet", message: "The publications aggregate is precomputed by the daily sync and is not available yet." }, 404);
        }
        agg = (await r.json()) as { projects?: Record<string, AggProject> };
      } else {
        const obj = await env.AGGREGATES.get("aggregates/publications.json");
        if (!obj) {
          return json({ error: "aggregate not built yet", message: "The publications aggregate is precomputed by the daily sync and is not available yet." }, 404);
        }
        agg = (await obj.json()) as { projects?: Record<string, AggProject> };
      }
      const project = (agg?.projects || {})[bioproject];
      if (!project) {
        return json({ bioproject, found: false, papers: [] });
      }
      return json({
        bioproject,
        found: true,
        title: project.title ?? null,
        institution: project.institution ?? null,
        papers: project.papers ?? [],
      });
    });
  } catch {
    return json({
      error: "temporarily_unavailable",
      message: "Publications are temporarily unavailable. Retry in a few minutes.",
    }, 503);
  }
};