import { afterEach, describe, expect, it, vi } from "vitest";

import type { Env } from "../_lib/db";
import {
  clearSessionCookie,
  createSession,
  curateConfigured,
  getSessionToken,
  setSessionCookie,
  verifySession,
} from "./_auth";

const env = { CURATE_USER: "admin", CURATE_PASS: "test-pass-123" } as unknown as Env;
const emptyEnv = {} as unknown as Env;

afterEach(() => {
  vi.useRealTimers();
});

describe("curateConfigured", () => {
  it("is dark until both env vars are set", () => {
    expect(curateConfigured(emptyEnv)).toBe(false);
    expect(curateConfigured({ CURATE_USER: "admin" } as unknown as Env)).toBe(false);
    expect(curateConfigured({ CURATE_PASS: "x" } as unknown as Env)).toBe(false);
    expect(curateConfigured(env)).toBe(true);
  });
});

describe("session tokens", () => {
  it("round-trips a created session", async () => {
    const token = await createSession("admin", env);
    expect(token).toContain(".");
    await expect(verifySession(token, env)).resolves.toBe("admin");
  });

  it("rejects tampered payloads", async () => {
    const token = await createSession("admin", env);
    const [payload, sig] = token.split(".");
    const forged = btoa(JSON.stringify({ u: "attacker", e: 9999999999 }))
      .replace(/\+/g, "-")
      .replace(/\//g, "_")
      .replace(/=+$/, "");
    await expect(verifySession(`${forged}.${sig}`, env)).resolves.toBeNull();
    // also: payload intact, signature mangled
    await expect(verifySession(`${payload}.AAAA`, env)).resolves.toBeNull();
  });

  it("rejects tokens verified against a different password", async () => {
    const token = await createSession("admin", env);
    const other = { CURATE_USER: "admin", CURATE_PASS: "***" } as unknown as Env;
    await expect(verifySession(token, other)).resolves.toBeNull();
  });

  it("rejects expired sessions", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-28T00:00:00Z"));
    const token = await createSession("admin", env);
    vi.setSystemTime(new Date("2026-12-28T00:00:01Z"));
    await expect(verifySession(token, env)).resolves.toBe("admin");
    // 8 days later the 7-day session is expired
    vi.setSystemTime(new Date("2027-01-05T00:00:00Z"));
    await expect(verifySession(token, env)).resolves.toBeNull();
  });

  it("rejects absent or malformed tokens", async () => {
    await expect(verifySession(undefined, env)).resolves.toBeNull();
    await expect(verifySession("", env)).resolves.toBeNull();
    await expect(verifySession("nodelimiter", env)).resolves.toBeNull();
    await expect(verifySession("cGF5bG9hZA.####", env)).resolves.toBeNull();
  });
});

describe("cookie handling", () => {
  it("extracts the session token from a cookie header", () => {
    const req = new Request("https://example.com/api/curate/state", {
      headers: { cookie: "other=1; ksadb_curate_session=abc.def; theme=dark" },
    });
    expect(getSessionToken(req)).toBe("abc.def");
  });

  it("returns undefined when the cookie is absent", () => {
    const req = new Request("https://example.com/api/curate/state");
    expect(getSessionToken(req)).toBeUndefined();
  });

  it("builds secure and non-secure Set-Cookie strings", () => {
    const secure = setSessionCookie("tok", true);
    expect(secure).toContain("ksadb_curate_session=tok");
    expect(secure).toContain("HttpOnly");
    expect(secure).toContain("SameSite=Lax");
    expect(secure).toContain("Secure");
    const plain = setSessionCookie("tok", false);
    expect(plain).not.toContain("Secure");
    expect(clearSessionCookie()).toContain("Max-Age=0");
  });
});