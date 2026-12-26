import { describe, expect, it } from "vitest";

import { onRequestGet as exportGet } from "./followers";

type Row = { email: string; source: string; interests: string; created_at: string };

function stubEnv(rows: Row[], token?: string) {
  return {
    FOLLOWER_EXPORT_TOKEN: token,
    DB: {
      prepare: () => ({ all: async () => ({ results: rows }) }),
    },
  };
}

describe("GET /api/admin/followers", () => {
  it("404s while no token is configured (route stays dark)", async () => {
    const res = await exportGet({
      request: new Request("http://x/api/admin/followers"),
      env: stubEnv([]),
    } as never);
    expect(res.status).toBe(404);
  });

  it("401s without or with a wrong bearer token", async () => {
    const env = stubEnv([], "secret");
    const noAuth = await exportGet({
      request: new Request("http://x/api/admin/followers"),
      env,
    } as never);
    expect(noAuth.status).toBe(401);
    const wrong = await exportGet({
      request: new Request("http://x/api/admin/followers", {
        headers: { authorization: "Bearer nope" },
      }),
      env,
    } as never);
    expect(wrong.status).toBe(401);
  });

  it("returns CSV with the right columns and quoting when authorized", async () => {
    const rows: Row[] = [
      { email: "a@b.com", source: "follow-page", interests: "data,features", created_at: "2026-12-25 17:00:00" },
      { email: "c,d@e.com", source: "footer", interests: "", created_at: "2026-12-24 03:23:00" },
    ];
    const res = await exportGet({
      request: new Request("http://x/api/admin/followers", {
        headers: { authorization: "Bearer secret" },
      }),
      env: stubEnv(rows, "secret"),
    } as never);
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toContain("text/csv");
    expect(res.headers.get("content-disposition")).toContain("ksadb-followers.csv");
    const csv = await res.text();
    const lines = csv.trim().split("\n");
    expect(lines[0]).toBe("email,source,interests,first_seen");
    expect(lines[1]).toBe('a@b.com,follow-page,"data,features",2026-12-25 17:00:00');
    expect(lines[2]).toBe('"c,d@e.com",footer,,2026-12-24 03:23:00');
  });

  it("handles an empty list (header row only)", async () => {
    const res = await exportGet({
      request: new Request("http://x/api/admin/followers", {
        headers: { authorization: "Bearer secret" },
      }),
      env: stubEnv([], "secret"),
    } as never);
    expect(res.status).toBe(200);
    expect(await res.text()).toBe("email,source,interests,first_seen\n");
  });
});