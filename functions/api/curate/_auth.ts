/// <reference types="@cloudflare/workers-types" />

import type { Env } from "../_lib/db";

/**
 * Session auth for the curation endpoints.
 *
 * Credentials live in Pages env (CURATE_USER / CURATE_PASS) — never
 * committed. While either is unset every curate route answers 404, the
 * same dark-until-configured pattern as the follower export token.
 *
 * A successful login mints an HMAC-signed session cookie (7 days). The
 * signing key is derived from CURATE_PASS, so rotating the password
 * invalidates every session — a feature, not a bug.
 *
 * Credential comparison is a plain string equality: the endpoints are
 * internal-tool surface behind a rate limiter, and a constant-time
 * compare here would be security theatre without a real threat model.
 */

const COOKIE = "ksadb_curate_session";
const SESSION_TTL_SEC = 7 * 24 * 3600;
const KEY_TAG = "ksadb-curate-v1:";

export function curateConfigured(env: Env): boolean {
  return !!env.CURATE_USER && !!env.CURATE_PASS;
}

function b64url(bytes: Uint8Array): string {
  let s = "";
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function b64urlDecode(s: string): Uint8Array {
  const pad = s.replace(/-/g, "+").replace(/_/g, "/");
  const bin = atob(pad + "=".repeat((4 - (pad.length % 4)) % 4));
  return Uint8Array.from(bin, (c) => c.charCodeAt(0));
}

async function hmacKey(secret: string): Promise<CryptoKey> {
  return crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(KEY_TAG + secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign", "verify"],
  );
}

export async function createSession(user: string, env: Env): Promise<string> {
  const exp = Math.floor(Date.now() / 1000) + SESSION_TTL_SEC;
  const payload = b64url(new TextEncoder().encode(JSON.stringify({ u: user, e: exp })));
  const key = await hmacKey(env.CURATE_PASS ?? "");
  const sig = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(payload));
  return `${payload}.${b64url(new Uint8Array(sig))}`;
}

/** Returns the session user, or null for absent/tampered/expired tokens. */
export async function verifySession(
  token: string | undefined,
  env: Env,
): Promise<string | null> {
  if (!token || !env.CURATE_PASS) return null;
  const dot = token.lastIndexOf(".");
  if (dot < 1) return null;
  const payload = token.slice(0, dot);
  const sig = token.slice(dot + 1);
  try {
    const key = await hmacKey(env.CURATE_PASS);
    const ok = await crypto.subtle.verify(
      "HMAC",
      key,
      b64urlDecode(sig),
      new TextEncoder().encode(payload),
    );
    if (!ok) return null;
    const parsed = JSON.parse(new TextDecoder().decode(b64urlDecode(payload))) as {
      u?: string;
      e?: number;
    };
    if (!parsed.u || typeof parsed.e !== "number") return null;
    if (parsed.e < Math.floor(Date.now() / 1000)) return null;
    return parsed.u;
  } catch {
    return null;
  }
}

export function getSessionToken(request: Request): string | undefined {
  const cookie = request.headers.get("cookie") ?? "";
  for (const part of cookie.split(";")) {
    const idx = part.indexOf("=");
    if (idx < 0) continue;
    const k = part.slice(0, idx).trim();
    if (k === COOKIE) return part.slice(idx + 1).trim();
  }
  return undefined;
}

export function setSessionCookie(token: string, secure: boolean): string {
  const attrs = [
    `${COOKIE}=${token}`,
    "HttpOnly",
    "SameSite=Lax",
    "Path=/",
    `Max-Age=${SESSION_TTL_SEC}`,
  ];
  if (secure) attrs.push("Secure");
  return attrs.join("; ");
}

export function clearSessionCookie(): string {
  return `${COOKIE}=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0`;
}

/**
 * Constant-time string comparison. Cloudflare Workers has no
 * crypto.timingSafeEqual; fold lengths and per-char codes so timing does not
 * reveal the first differing position. charCodeAt past the end yields NaN → 0.
 */
export function timingSafeStringEqual(a: string, b: string): boolean {
  let r = a.length ^ b.length;
  const n = Math.max(a.length, b.length);
  for (let i = 0; i < n; i++) {
    r |= (a.charCodeAt(i) || 0) ^ (b.charCodeAt(i) || 0);
  }
  return r === 0;
}