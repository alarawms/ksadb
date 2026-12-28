/// <reference types="@cloudflare/workers-types" />

import { Env, json } from "../_lib/db";
import { curateConfigured, getSessionToken, verifySession } from "./_auth";
import { BASE_MAP, mapStats } from "./_apply";

const OVERLAY_KEY = "curation/overlay.json";
const PATCHES_PREFIX = "curation/patches/";

/**
 * GET /api/curate/state — the live curation state for the console.
 *
 * Serves the R2 overlay (base + all applied patches) when present and
 * current; falls back to the bundled base map otherwise. The overlay is
 * invalidated when the bundled base has moved on (a new map committed
 * after a regeneration), so a stale overlay can never mask fresh
 * predictions — the console then shows the new base and the curator
 * re-saves to re-derive the overlay.
 *
 * Auth required: 401 without a valid session. Dark (404) until
 * CURATE_USER/CURATE_PASS are configured.
 */
export const onRequestGet: PagesFunction<Env> = async ({ request, env }) => {
  if (!curateConfigured(env)) return json({ error: "not_found" }, 404);
  const user = await verifySession(getSessionToken(request), env);
  if (!user) return json({ error: "unauthorized" }, 401);

  let map = BASE_MAP;
  let source: "base" | "overlay" = "base";
  let overlayMeta: Record<string, unknown> | null = null;
  let overlayStale = false;

  try {
    const obj = await env.AGGREGATES.get(OVERLAY_KEY);
    if (obj) {
      const parsed = JSON.parse(await obj.text()) as {
        center_names?: Record<string, unknown>;
        _meta?: { last_patch?: { base_generated_at?: string } } & Record<string, unknown>;
      };
      if (parsed && parsed.center_names && typeof parsed.center_names === "object") {
        const overlayBase = parsed._meta?.last_patch?.base_generated_at;
        if (!overlayBase || overlayBase === BASE_MAP._meta.generated_at) {
          map = parsed as typeof map;
          source = "overlay";
          overlayMeta = (parsed._meta as Record<string, unknown>) ?? null;
        } else {
          overlayStale = true;
        }
      }
    }
  } catch {
    // unreadable overlay — fall back to the bundled base rather than error
  }

  let patches: { key: string; size: number; uploaded: string }[] = [];
  try {
    const listed = await env.AGGREGATES.list({ prefix: PATCHES_PREFIX, limit: 50 });
    patches = listed.objects.map((o) => ({
      key: o.key,
      size: o.size,
      uploaded: o.uploaded.toISOString(),
    }));
  } catch {
    // listing is informational; a failure here must not block the console
  }

  return json(
    {
      map,
      source,
      overlay_stale: overlayStale,
      overlay: overlayMeta,
      patches,
      stats: mapStats(map),
      base: {
        generated_at: BASE_MAP._meta.generated_at,
        entries: Object.keys(BASE_MAP.center_names).length,
      },
      user,
    },
    200,
    { "cache-control": "no-store" },
  );
};