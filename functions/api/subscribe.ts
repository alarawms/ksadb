/// <reference types="@cloudflare/workers-types" />

import { Env, json } from "./_lib/db";
import { rateLimit, rateLimitedResponse } from "./_lib/ratelimit";

/**
 * POST /api/subscribe — capture email signups for the /follow list.
 *
 * Free-tier discipline: this is the only write path to the `followers`
 * table, it is rate-limited (Cache API counters, zero extra quota), and a
 * honeypot field absorbs drive-by bots before they ever touch D1.
 * Duplicate signups are absorbed by INSERT OR IGNORE on the unique email —
 * the response never reveals whether the address was already on the list.
 */

const SUBSCRIBE_LIMIT = 6; // per IP per minute — signups are rare; abuse is not
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const MAX_EMAIL_LEN = 254;

/** Normalize for storage + dedupe: trim, lowercase. */
export function normalizeEmail(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const email = raw.trim().toLowerCase();
  if (email.length === 0 || email.length > MAX_EMAIL_LEN) return null;
  if (email.length > 3 && /[\u0000-\u001f\u007f]/.test(email)) return null;
  if (!EMAIL_RE.test(email)) return null;
  return email;
}

/** Free-text source tag (?src= or body): keep it short, safe, lowercase. */
export function sanitizeSource(raw: unknown): string {
  if (typeof raw !== "string") return "follow-page";
  const cleaned = raw.toLowerCase().replace(/[^a-z0-9-]+/g, "-").replace(/^-+|-+$/g, "");
  return cleaned.slice(0, 32) || "follow-page";
}

const INTEREST_TAGS = ["data", "features", "publications", "pipelines"] as const;

/** Interest tags: accept an array or a comma string; keep only known tags,
 *  dedupe, store as a comma list. "" = no preference = send everything. */
export function sanitizeInterests(raw: unknown): string {
  const parts = Array.isArray(raw)
    ? raw.map((p) => String(p))
    : typeof raw === "string"
      ? raw.split(",")
      : [];
  const kept = parts
    .map((p) => p.trim().toLowerCase())
    .filter((p): p is string => (INTEREST_TAGS as readonly string[]).includes(p));
  return [...new Set(kept)].join(",");
}

async function readBody(request: Request): Promise<Record<string, unknown> | null> {
  const ct = request.headers.get("content-type") ?? "";
  try {
    if (ct.includes("application/json")) {
      const body = (await request.json()) as Record<string, unknown>;
      return body && typeof body === "object" ? body : null;
    }
    if (ct.includes("application/x-www-form-urlencoded")) {
      const form = await request.formData();
      return Object.fromEntries(form);
    }
  } catch {
    return null; // unparseable body
  }
  return null;
}

export const onRequestGet: PagesFunction<Env> = async () =>
  json({ error: "method_not_allowed", message: "Use POST to subscribe." }, 405, {
    allow: "POST",
  });

export const onRequestPost: PagesFunction<Env> = async ({ request, env }) => {
  const rl = await rateLimit(request, "subscribe", SUBSCRIBE_LIMIT);
  if (!rl.allowed) return rateLimitedResponse("subscribe", rl.retryAfterSec);

  const body = await readBody(request);
  if (!body) {
    return json({ error: "bad_request", message: "Send JSON or a form with an email field." }, 400);
  }

  // Honeypot: real users never see or fill "company". Bots that do get a
  // success-shaped response but never reach D1.
  if (typeof body.company === "string" && body.company.trim() !== "") {
    return json({ ok: true });
  }

  const email = normalizeEmail(body.email);
  if (!email) {
    return json(
      { error: "invalid_email", message: "Please enter a valid email address." },
      400,
    );
  }

  const source = sanitizeSource(body.source ?? new URL(request.url).searchParams.get("src"));
  const interests = sanitizeInterests(body.interests);

  try {
    await env.DB.prepare(
      "INSERT OR IGNORE INTO followers (email, source, interests) VALUES (?, ?, ?)",
    )
      .bind(email, source, interests)
      .run();
  } catch {
    // D1 write failure (closed quota, missing table) — never a 500 at the
    // user; tell them to retry later instead.
    return json(
      {
        error: "temporarily_unavailable",
        message:
          "We couldn't save your signup right now — please try again in a little while.",
      },
      503,
    );
  }

  // Same shape for new and duplicate: no enumeration of who is already on
  // the list.
  return json({ ok: true });
};