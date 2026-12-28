/// <reference types="@cloudflare/workers-types" />

import { Env, json } from "../_lib/db";
import { rateLimit, rateLimitedResponse } from "../_lib/ratelimit";
import {
  createSession,
  curateConfigured,
  setSessionCookie,
  timingSafeStringEqual,
} from "./_auth";

/**
 * POST /api/curate/login — {user, pass} -> session cookie on success.
 *
 * Dark (404) until CURATE_USER/CURATE_PASS are set in Pages env.
 * Login attempts are rate limited (10/min/IP) via the shared Cache-API
 * limiter; it fails open by design, so a cache hiccup never locks the
 * maintainer out. The session-check route lives at /api/curate/session.
 */
export const onRequestPost: PagesFunction<Env> = async ({ request, env }) => {
  if (!curateConfigured(env)) return json({ error: "not_found" }, 404);

  const rl = await rateLimit(request, "curate-login", 10);
  if (!rl.allowed) return rateLimitedResponse("curate-login", rl.retryAfterSec);

  let body: { user?: unknown; pass?: unknown };
  try {
    body = (await request.json()) as typeof body;
  } catch {
    return json({ error: "bad_request", message: "JSON body required." }, 400);
  }
  const user = body?.user;
  const pass = body?.pass;
  if (typeof user !== "string" || typeof pass !== "string" || !user || !pass) {
    return json({ error: "bad_request", message: "user and pass required." }, 400);
  }
  // Constant-time credential comparison (Workers lacks crypto.timingSafeEqual).
  if (!timingSafeStringEqual(user, env.CURATE_USER ?? "") ||
      !timingSafeStringEqual(pass, env.CURATE_PASS ?? "")) {
    return json({ error: "invalid_credentials" }, 401);
  }

  const token = await createSession(user, env);
  const secure = new URL(request.url).protocol === "https:";
  return json({ ok: true, user }, 200, { "set-cookie": setSessionCookie(token, secure) });
};