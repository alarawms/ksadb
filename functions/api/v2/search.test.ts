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

const ROW = {
  run_accession: "ERR123",
  study_accession: "ERP001",
  biosample_accession: "SAMEA1",
  bytes: 100,
  spots: 10,
  platform: "ILLUMINA",
  instrument_model: "Illumina NovaSeq 6000",
  library_strategy: "WGS",
  submitted_date: "2024-06-01",
  fastq_ftp: "ftp://x/ERR123.fastq.gz",
  fastq_bytes: "100",
  organism: "Camelus dromedarius",
  country: "Saudi Arabia",
  region: null,
  host: null,
  submitter: "KAUST",
  study_title: "Camel study",
};

function stubEnv(path: string, rows: unknown[] = [ROW]) {
  return {
    request: new Request(path),
    env: {
      DB: {
        prepare: () => ({
          bind: () => ({
            first: async () => ({ c: rows.length }),
            all: async () => ({ results: rows }),
          }),
        }),
      },
    },
  } as never;
}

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
        }),
      },
    },
  } as never;
}

describe("GET /api/v2/search", () => {
  it("returns total + items with run rows", async () => {
    const res = await searchGet(stubEnv("http://x/api/v2/search?page=1"));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      total: 1,
      page: 1,
      page_size: 50,
      items: [ROW],
    });
  });

  it("returns a graceful 503 when D1 is unavailable", async () => {
    const res = await searchGet(
      throwingEnv("http://x/api/v2/search?organism=Camelus&page=1")
    );
    expect(res.status).toBe(503);
    const body = (await res.json()) as { error?: string; message?: string };
    expect(body.error).toBe("temporarily_unavailable");
    expect(typeof body.message).toBe("string");
  });

  it("serves the unfiltered total from R2 without a live COUNT", async () => {
    const prepared: string[] = [];
    const ctx = {
      request: new Request("http://x/api/v2/search?page=1&uniq=r2v2"),
      env: {
        AGGREGATES: {
          get: async () => ({ json: async () => ({ runs: 43790 }) }),
        },
        DB: {
          prepare: (sql: string) => {
            prepared.push(sql);
            return { bind: () => ({ all: async () => ({ results: [ROW] }) }) };
          },
        },
      },
    } as never;
    const res = await searchGet(ctx);
    expect(res.status).toBe(200);
    const body = (await res.json()) as { total: number };
    expect(body.total).toBe(43790);
    // the whole point: no JOIN COUNT burned per cache miss
    expect(prepared.some((s) => s.includes("COUNT(*)"))).toBe(false);
  });
});

describe("GET /api/v2/search deep-paging cap", () => {
  it("rejects pages beyond 10k rows with 422 before touching D1", async () => {
    const res = await searchGet(
      { request: new Request("http://x/api/v2/search?page=400&page_size=50"), env: {} } as never
    );
    expect(res.status).toBe(422);
    const body = (await res.json()) as { error: string };
    expect(body.error).toBe("page_limit");
  });
});

describe("GET /api/v2/search sort parameter", () => {
  function spyEnv(path: string) {
    const prepared: string[] = [];
    const ctx = {
      request: new Request(path),
      env: {
        DB: {
          prepare: (sql: string) => {
            prepared.push(sql);
            // Both seams: the live COUNT path calls .first(), the listing
            // path calls .all() (a missing .first() would throw inside the
            // producer and cachedJson would degrade to the baked fallback).
            return {
              bind: () => ({
                first: async () => ({ c: 1 }),
                all: async () => ({ results: [ROW] }),
              }),
            };
          },
        },
      },
    } as never;
    return { prepared, ctx };
  }

  it("defaults to submitted_date DESC", async () => {
    const { prepared, ctx } = spyEnv("http://x/api/v2/search?page=1&uniq=sort1");
    await searchGet(ctx);
    expect(prepared.some((s) => s.includes("ORDER BY r.submitted_date DESC"))).toBe(true);
  });

  it("honours date_asc", async () => {
    const { prepared, ctx } = spyEnv("http://x/api/v2/search?page=1&sort=date_asc&uniq=sort2");
    await searchGet(ctx);
    expect(prepared.some((s) => s.includes("ORDER BY r.submitted_date ASC"))).toBe(true);
  });

  it("ignores unknown sort values and never interpolates them into SQL", async () => {
    const { prepared, ctx } = spyEnv(
      "http://x/api/v2/search?page=1&sort=organism--&uniq=sort3"
    );
    await searchGet(ctx);
    expect(prepared.some((s) => s.includes("ORDER BY r.submitted_date DESC"))).toBe(true);
    expect(prepared.every((s) => !s.includes("organism--"))).toBe(true);
  });
});
