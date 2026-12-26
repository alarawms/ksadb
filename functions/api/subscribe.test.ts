import { describe, expect, it } from "vitest";

import { normalizeEmail, sanitizeSource, sanitizeInterests } from "./subscribe";
import { onRequestPost as subscribePost } from "./subscribe";

function stubDb() {
  const runs: { sql: string; binds: unknown[] }[] = [];
  const stmt = {
    bind: (...binds: unknown[]) => {
      runs.push({ sql: stmt.sql, binds });
      return stmt;
    },
    run: async () => ({}),
    sql: "",
  };
  const db = { prepare: (sql: string) => { stmt.sql = sql; return stmt; } };
  return { db, runs };
}

describe("normalizeEmail", () => {
  it("trims and lowercases", () => {
    expect(normalizeEmail("  Alice@Example.COM ")).toBe("alice@example.com");
  });
  it("rejects non-strings, empties, and overlong values", () => {
    expect(normalizeEmail(null)).toBeNull();
    expect(normalizeEmail("   ")).toBeNull();
    expect(normalizeEmail("a@b.".padEnd(300, "x"))).toBeNull();
  });
  it("rejects malformed addresses", () => {
    expect(normalizeEmail("not-an-email")).toBeNull();
    expect(normalizeEmail("a@b")).toBeNull();
    expect(normalizeEmail("a b@c.com")).toBeNull();
  });
});

describe("sanitizeSource", () => {
  it("defaults when absent or junk", () => {
    expect(sanitizeSource(undefined)).toBe("follow-page");
    expect(sanitizeSource("!!!")).toBe("follow-page");
    expect(sanitizeSource(42)).toBe("follow-page");
  });
  it("keeps a short safe slug", () => {
    expect(sanitizeSource("LinkedIn Post")).toBe("linkedin-post");
  });
  it("caps length at 32 chars", () => {
    expect(sanitizeSource("x".repeat(80))).toHaveLength(32);
  });
});

describe("sanitizeInterests", () => {
  it("accepts an array and keeps only known tags", () => {
    expect(sanitizeInterests(["data", "spam", "features"])).toBe("data,features");
  });
  it("accepts a comma string and dedupes", () => {
    expect(sanitizeInterests("publications, data, publications")).toBe("publications,data");
  });
  it("defaults to empty (send everything) for junk", () => {
    expect(sanitizeInterests(undefined)).toBe("");
    expect(sanitizeInterests(42)).toBe("");
    expect(sanitizeInterests(["nope"])).toBe("");
  });
});

describe("POST /api/subscribe", () => {
  it("stores a valid signup and reports success", async () => {
    const { db, runs } = stubDb();
    const res = await subscribePost({
      request: new Request("http://x/api/subscribe", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ email: " Reader@Example.com ", source: "linkedin" }),
      }),
      env: { DB: db },
    } as never);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true });
    expect(runs[0].sql).toContain("INSERT OR IGNORE INTO followers");
    expect(runs[0].binds).toEqual(["reader@example.com", "linkedin", ""]);
  });

  it("rejects a missing or invalid email without touching D1", async () => {
    const { db, runs } = stubDb();
    for (const body of [{}, { email: "nope" }, { email: "" }]) {
      const res = await subscribePost({
        request: new Request("http://x/api/subscribe", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(body),
        }),
        env: { DB: db },
      } as never);
      expect(res.status).toBe(400);
    }
    expect(runs).toHaveLength(0);
  });

  it("accepts form-encoded bodies and ?src= fallback", async () => {
    const { db, runs } = stubDb();
    const res = await subscribePost({
      request: new Request("http://x/api/subscribe?src=footer", {
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded" },
        body: "email=a@b.com",
      }),
      env: { DB: db },
    } as never);
    expect(res.status).toBe(200);
    expect(runs[0].binds).toEqual(["a@b.com", "footer", ""]);
  });

  it("stores interest tags alongside email and source", async () => {
    const { db, runs } = stubDb();
    const res = await subscribePost({
      request: new Request("http://x/api/subscribe", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ email: "a@b.com", interests: ["data", "pipelines"] }),
      }),
      env: { DB: db },
    } as never);
    expect(res.status).toBe(200);
    expect(runs[0].binds).toEqual(["a@b.com", "follow-page", "data,pipelines"]);
  });

  it("honeypot: filled company field returns success but writes nothing", async () => {
    const { db, runs } = stubDb();
    const res = await subscribePost({
      request: new Request("http://x/api/subscribe", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ email: "bot@spam.com", company: "buy stuff" }),
      }),
      env: { DB: db },
    } as never);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true });
    expect(runs).toHaveLength(0);
  });

  it("D1 failure degrades to 503, not 500", async () => {
    const failingDb = {
      prepare: () => ({
        bind: () => ({ run: async () => { throw new Error("quota closed"); } }),
      }),
    };
    const res = await subscribePost({
      request: new Request("http://x/api/subscribe", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ email: "a@b.com" }),
      }),
      env: { DB: failingDb },
    } as never);
    expect(res.status).toBe(503);
  });

  it("rejects unparseable bodies with 400", async () => {
    const { db } = stubDb();
    const res = await subscribePost({
      request: new Request("http://x/api/subscribe", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: "{not json",
      }),
      env: { DB: db },
    } as never);
    expect(res.status).toBe(400);
  });
});