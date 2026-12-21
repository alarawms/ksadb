/// <reference types="@cloudflare/workers-types" />

import { getDefaultCache } from "./cache";

/**
 * Cache-API-backed rate limiter for the expensive endpoints.
 *
 * Why the Cache API and not KV/D1: the Cloudflare free tier meters D1 rows
 * and KV writes, and abuse is exactly when those quotas matter least to
 * spend. `caches.default` counters ride the edge cache infrastructure that
 * the response cache here already uses — zero additional quota, zero new
 * bindings, works on day one.
 *
 * Semantics are deliberately fail-open: a lost counter (cache eviction),
 * a missing `caches.default` (non-Workers runtimes), or a thrown error all
 * resolve to "allow". The limiter throttles abuse; it is never a security
 * boundary and must never take the site down with it.
 *
 * Known approximation: concurrent requests in the same window can read the
 * same counter value and both increment it, slightly undercounting bursts.
 * For abuse mitigation that bias is acceptable (fail-open again).
 */

const WINDOW_SEC = 60;

/** Requests per IP per minute per endpoint, before any blocking. */
export const DEFAULT_LIMIT = 30;
/** Exports are the heaviest single query; keep them tighter. */
export const EXPORT_LIMIT = 6;

export interface RateLimitResult {
  allowed: boolean;
  limit: number;
  remaining: number;
  retryAfterSec: number;
}

interface CacheLike {
  match(key: Request | string): Promise<Response | undefined>;
  put(key: Request | string, value: Response): Promise<void>;
}

/** Internal-only key namespace; never routable, never fetched by clients. */
export function rlBucketKey(
  ip: string,
  endpoint: string,
  nowMs: number,
  windowSec: number = WINDOW_SEC,
): string {
  const bucket = Math.floor(nowMs / (windowSec * 1000));
  return `https://rl.ksadb.internal/${endpoint}/${encodeURIComponent(ip)}/${bucket}`;
}

/** Pure decision: is count N within the limit? */
export function decide(count: number, limit: number): { allowed: boolean; remaining: number } {
  return { allowed: count <= limit, remaining: Math.max(0, limit - count) };
}

const ALLOW: RateLimitResult = { allowed: true, limit: DEFAULT_LIMIT, remaining: DEFAULT_LIMIT, retryAfterSec: 0 };

/**
 * Count one hit for `ip` against `endpoint` and decide whether to serve.
 * Returns an allow result untouched when the request has no client IP
 * (local dev, health probes) or when the cache layer is unavailable.
 */
export async function rateLimit(
  request: Request,
  endpoint: string,
  limit: number = DEFAULT_LIMIT,
): Promise<RateLimitResult> {
  const ip = request.headers.get("cf-connecting-ip");
  if (!ip) return { ...ALLOW, limit };

  const c = getDefaultCache();
  if (!c) return { ...ALLOW, limit };

  const key = rlBucketKey(ip, endpoint, Date.now());
  try {
    const hit = await c.match(key);
    let count = 1;
    if (hit) {
      try {
        const body = (await hit.json()) as { count?: number };
        count = (typeof body.count === "number" ? body.count : 0) + 1;
      } catch {
        count = 1; // unreadable counter — start fresh rather than block
      }
    }
    await c.put(
      key,
      new Response(JSON.stringify({ count }), {
        headers: { "cache-control": `public, max-age=${WINDOW_SEC}` },
      }),
    );
    const { allowed, remaining } = decide(count, limit);
    return {
      allowed,
      limit,
      remaining,
      retryAfterSec: allowed ? 0 : WINDOW_SEC,
    };
  } catch {
    // Cache API failure must never break the endpoint — fail open.
    return { ...ALLOW, limit };
  }
}

/** Standard 429 body + Retry-After for blocked requests. */
export function rateLimitedResponse(endpoint: string, retryAfterSec: number): Response {
  return new Response(
    JSON.stringify({
      error: "rate_limited",
      message: `Too many requests to /${endpoint}. This public database is rate limited to protect the free-tier quota — wait a minute and retry.`,
    }),
    {
      status: 429,
      headers: {
        "content-type": "application/json",
        "retry-after": String(retryAfterSec),
      },
    },
  );
}