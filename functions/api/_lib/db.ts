/// <reference types="@cloudflare/workers-types" />

export interface Env {
  DB: D1Database;
  AGGREGATES: R2Bucket;
  STUDIES_INDEX: VectorizeIndex;
  AI: Ai;
  // Bearer token gating GET /api/admin/followers (CSV export). Set in
  // Pages settings; unset = route stays dark (404).
  FOLLOWER_EXPORT_TOKEN?: string;
  // Curation console auth (functions/api/curate/*). Unset = every curate
  // route stays dark (404). The session signing key is derived from
  // CURATE_PASS, so rotating it invalidates all sessions.
  CURATE_USER?: string;
  CURATE_PASS?: string;
  // Local-stack seams (podman compose); unset = production bindings.
  AI_BASE_URL?: string;
  VECTORIZE_BASE_URL?: string;
  AGGREGATES_BASE_URL?: string;
}

export function json(data: unknown, status = 200, headers?: HeadersInit): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "content-type": "application/json", ...(headers ?? {}) },
  });
}

export function parsePage(url: URL): { page: number; pageSize: number } {
  const rawPage = Number(url.searchParams.get("page") ?? "1") || 1;
  const rawSize = Number(url.searchParams.get("page_size") ?? "50") || 50;
  return {
    page: Math.max(1, rawPage),
    pageSize: Math.min(200, Math.max(1, rawSize)),
  };
}

/**
 * Deep-pagination cap shared by the search endpoints: `page * page_size`
 * beyond this is rejected (422). Crawlers paging through the whole catalog
 * used to turn every page into a full-table scan + COUNT under the D1
 * free-tier read quota (~5M rows/day); filters are the supported way to
 * narrow results. 10k rows = 200 default pages of browsing headroom.
 */
export const MAX_DEEP_ROWS = 10000;
