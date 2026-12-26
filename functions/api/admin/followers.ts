/// <reference types="@cloudflare/workers-types" />

import { Env, json } from "../_lib/db";

/**
 * GET /api/admin/followers — CSV export of the followers list.
 *
 * The maintainer's pull path for sending news: export, mail through any
 * client, or load into a transactional-email API later. Bearer-token
 * gated via env FOLLOWER_EXPORT_TOKEN (set in Pages settings — never
 * committed); 404 while the token is unset, so the route stays dark until
 * the maintainer opts in.
 *
 * Quota note: one read per call, maintainer-only. The token is the gate.
 */
const csvCell = (v: string) =>
  /[",\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v;

export const onRequestGet: PagesFunction<Env> = async ({ request, env }) => {
  const token = env.FOLLOWER_EXPORT_TOKEN;
  if (!token) return json({ error: "not_found" }, 404);

  const auth = request.headers.get("authorization") ?? "";
  const presented = auth.startsWith("Bearer ") ? auth.slice(7).trim() : "";
  if (presented !== token) {
    return json({ error: "unauthorized", message: "Bearer token required." }, 401);
  }

  const rows = await env.DB.prepare(
    "SELECT email, source, interests, created_at FROM followers ORDER BY created_at DESC",
  ).all<{ email: string; source: string; interests: string; created_at: string }>();

  const csv = [
    "email,source,interests,first_seen",
    ...(rows.results ?? []).map((r) =>
      [r.email, r.source, r.interests ?? "", r.created_at].map(csvCell).join(","),
    ),
  ].join("\n") + "\n";

  return new Response(csv, {
    headers: {
      "content-type": "text/csv; charset=utf-8",
      "content-disposition": 'attachment; filename="ksadb-followers.csv"',
      "cache-control": "no-store",
    },
  });
};