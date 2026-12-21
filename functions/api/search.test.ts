import { describe, expect, it } from "vitest";

import { onRequestGet as searchGet } from "./search";

function stubCache() {
  const store = new Map<string, Response>();
  return {
    async match(key: Request | string) {
      const k = typeof key === "string" ? key : key.url;
      const hit = store.get(k);
      return hit ? new Response(hit.body, { status: hit.status, headers: hit.headers }) : undefined;
    },
    async put(key: Request | string, value: Response) {
      const k = typeof key === "string" ? key : key.url;
      store.set(k, value);
    },
  };
}

// Endpoints read request + caches.default from the worker runtime context.
globalThis.caches = { default: stubCache() } as never;

function throwingEnv(path: string) {
  return {
    request: new Request(path),
    env: {
      DB: {
        prepare: () => ({
          bind: () => ({
            first: async () => {
              throw new Error("D1 error: quota exceeded");
            },
            all: async () => {
              throw new Error("D1 error: quota exceeded");
            },
          }),
          first: async () => {
            throw new Error("D1 error: quota exceeded");
          },
          all: async () => {
            throw new Error("D1 error: quota exceeded");
          },
        }),
      },
    },
  } as never;
}

describe("GET /api/search degraded mode", () => {
  it("serves the baked-in snapshot for the default page 1 view", async () => {
    const res = await searchGet(throwingEnv("http://x/api/search?page=1"));
    expect(res.status).toBe(200);
    expect(res.headers.get("x-ksadb-cache")).toBe("FALLBACK");
  });

  it("returns a graceful 503 with an explanatory message for unsnapshotted queries", async () => {
    const res = await searchGet(
      throwingEnv("http://x/api/search?organism=Homo+sapiens&page=1")
    );
    expect(res.status).toBe(503);
    const body = (await res.json()) as { error?: string; message?: string };
    expect(body.error).toBe("temporarily_unavailable");
    expect(typeof body.message).toBe("string");
  });
});

describe("GET /api/search deep-paging cap", () => {
  it("rejects pages beyond 10k rows with 422 before touching D1", async () => {
    const res = await searchGet(
      { request: new Request("http://x/api/search?page=400&page_size=50"), env: {} } as never
    );
    expect(res.status).toBe(422);
    const body = (await res.json()) as { error: string };
    expect(body.error).toBe("page_limit");
  });
});

describe("GET /api/search unfiltered total", () => {
  it("serves the nightly R2 aggregate total without a live COUNT", async () => {
    const prepared: string[] = [];
    const ctx = {
      request: new Request("http://x/api/search?page=1&uniq=r2total"),
      env: {
        AGGREGATES: {
          get: async () => ({ json: async () => ({ runs: 48357 }) }),
        },
        DB: {
          prepare: (sql: string) => {
            prepared.push(sql);
            return { bind: () => ({ all: async () => ({ results: [] }) }) };
          },
        },
      },
    } as never;
    const res = await searchGet(ctx);
    expect(res.status).toBe(200);
    const body = (await res.json()) as { total: number };
    expect(body.total).toBe(48357);
    // the whole point: no COUNT(*) scan burned per cache miss
    expect(prepared.some((s) => s.includes("COUNT(*)"))).toBe(false);
  });
});
