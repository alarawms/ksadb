/// <reference types="@cloudflare/workers-types" />

import { Env, json } from "../_lib/db";
import { curateConfigured, getSessionToken, verifySession } from "./_auth";

/**
 * GET /api/curate/session — is this browser signed in?
 *
 * The console calls this on load to pick a mode: 404 means the curation
 * API is not configured (local-only staging), {authed:false} means show
 * the sign-in card, {authed:true} means load live state.
 */
export const onRequestGet: PagesFunction<Env> = async ({ request, env }) => {
  if (!curateConfigured(env)) return json({ error: "not_found" }, 404);
  const user = await verifySession(getSessionToken(request), env);
  return json({ authed: !!user, user: user ?? null });
};