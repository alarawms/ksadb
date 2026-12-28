import { describe, expect, it } from "vitest";
import { onRequestGet as exportGet } from "./export";

function stubDbWith(row: Record<string, unknown>) {
  const stmt = {
    bind: () => stmt,
    all: async () => ({ results: [row] }),
    sql: "",
  };
  return { db: { prepare: (sql: string) => { stmt.sql = sql; return stmt; } } };
}

describe("export CSV formula-injection guard", () => {
  it("prefixes =,+,@ trigger cells with a leading apostrophe", async () => {
    const { db } = stubDbWith({
      run_accession: "=cmd|'/c calc'!A1",
      country: "SA",
      study_title: "+1+2",
    });
    const res = await exportGet({
      request: new Request("http://x/api/export?format=csv&v2=1"),
      env: { DB: db },
    } as never);
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("text/csv");
    const body = await res.text();
    // formula triggers get prefixed
    expect(body).toContain("'=cmd|'/c calc'!A1");
    expect(body).toContain("'+1+2");
    // plain values pass through untouched
    expect(body).toContain("SA");
  });

  it("does not prefix values that merely contain those characters", async () => {
    const { db } = stubDbWith({
      run_accession: "ERR123456",
      country: "SA",
      study_title: "study of @home sensors, v2",
    });
    const res = await exportGet({
      request: new Request("http://x/api/export?format=csv&v2=1"),
      env: { DB: db },
    } as never);
    const body = await res.text();
    expect(body).toContain("ERR123456");
    // @ mid-string is not a formula trigger; no apostrophe prefix
    expect(body).not.toContain("'study");
    expect(body).not.toContain("'@home");
  });
});
