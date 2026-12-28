/// <reference types="@cloudflare/workers-types" />

import { Env, json } from "../_lib/db";
import { rateLimit, rateLimitedResponse } from "../_lib/ratelimit";
import { curateConfigured, getSessionToken, verifySession } from "./_auth";
import { BASE_MAP, applyPatch, mapStats } from "./_apply";
import type { DecisionPatch } from "../../../lib/curate";

const OVERLAY_KEY = "curation/overlay.json";
const PATCHES_PREFIX = "curation/patches/";
const MAX_DECISIONS = 5000;

/**
 * POST /api/curate/save — persist a ksadb-curation-decisions/v1 patch.
 *
 * The patch is applied to the BUNDLED BASE (not the current overlay),
 * so saves are idempotent and undo is honest: the overlay is always
 * (base, latest full patch). Two artifacts are written to R2:
 *
 *   curation/overlay.json            — the derived live map (served by state)
 *   curation/patches/<stamp>-<who>.json — append-only ledger, provenance
 *
 * Concurrency: single-curator tool, last-write-wins on the overlay.
 * The ledger keeps every exported patch, so nothing is lost between
 * overlapping saves.
 */
export const onRequestPost: PagesFunction<Env> = async ({ request, env }) => {
  if (!curateConfigured(env)) return json({ error: "not_found" }, 404);
  const user = await verifySession(getSessionToken(request), env);
  if (!user) return json({ error: "unauthorized" }, 401);

  const rl = await rateLimit(request, "curate-save", 60);
  if (!rl.allowed) return rateLimitedResponse("curate-save", rl.retryAfterSec);

  let patch: DecisionPatch;
  try {
    patch = (await request.json()) as DecisionPatch;
  } catch {
    return json({ error: "bad_request", message: "JSON body required." }, 400);
  }
  if (patch?.schema !== "ksadb-curation-decisions/v1" || !Array.isArray(patch.decisions)) {
    return json(
      { error: "bad_patch", message: "schema must be ksadb-curation-decisions/v1 with a decisions array." },
      422,
    );
  }
  if (patch.decisions.length > MAX_DECISIONS) {
    return json({ error: "too_many_decisions", message: `Max ${MAX_DECISIONS} decisions per patch.` }, 422);
  }

  const now = new Date().toISOString();
  const result = applyPatch(BASE_MAP, patch, now);

  try {
    await env.AGGREGATES.put(OVERLAY_KEY, JSON.stringify(result.map), {
      httpMetadata: { contentType: "application/json" },
    });
    const stamp = (patch.exported_at ?? now).replace(/[:.]/g, "-");
    const who = (patch.curator ?? user)
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "") || "anon";
    await env.AGGREGATES.put(
      `${PATCHES_PREFIX}${stamp}-${who}.json`,
      JSON.stringify(patch, null, 1),
      { httpMetadata: { contentType: "application/json" } },
    );
  } catch (e) {
    return json(
      { error: "storage_failed", message: e instanceof Error ? e.message : String(e) },
      500,
    );
  }

  return json(
    {
      ok: true,
      applied: result.applied,
      by_kind: result.byKind,
      skipped: result.skipped,
      base_drift: result.baseDrift,
      patch_base_generated_at: patch.base?.generated_at ?? null,
      map_generated_at: result.map._meta.generated_at,
      stats: mapStats(result.map),
      curator: user,
    },
    200,
    { "cache-control": "no-store" },
  );
};