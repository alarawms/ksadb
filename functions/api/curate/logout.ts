/// <reference types="@cloudflare/workers-types" />

import { Env, json } from "../_lib/db";
import { clearSessionCookie, curateConfigured } from "./_auth";

/** POST /api/curate/logout — drop the session cookie. */
export const onRequestPost: PagesFunction<Env> = async ({ env }) => {
  if (!curateConfigured(env)) return json({ error: "not_found" }, 404);
  return json({ ok: true }, 200, { "set-cookie": clearSessionCookie() });
};