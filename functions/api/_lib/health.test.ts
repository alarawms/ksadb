import { describe, expect, it } from "vitest";

import { pickDataAsOf, summarizeStatus, type HealthChecks } from "./health";

describe("pickDataAsOf", () => {
  it("returns null when there are no usable candidates", () => {
    expect(pickDataAsOf([])).toBeNull();
    expect(pickDataAsOf([null, undefined, ""])).toBeNull();
  });

  it("normalizes full timestamps and watermarks to YYYY-MM-DD", () => {
    expect(pickDataAsOf(["2026-12-20 03:23:43"])).toBe("2026-12-20");
    expect(pickDataAsOf(["2026-12-19"])).toBe("2026-12-19");
  });

  it("picks the freshest of several sources", () => {
    expect(
      pickDataAsOf(["2026-12-01", "2026-12-20 03:23:43", "2026-12-15"]),
    ).toBe("2026-12-20");
  });

  it("ignores malformed values instead of throwing", () => {
    expect(pickDataAsOf(["not-a-date", "2026-12-20"])).toBe("2026-12-20");
    expect(pickDataAsOf(["garbage"])).toBeNull();
  });
});

describe("summarizeStatus", () => {
  const base: HealthChecks = {
    d1: "ok",
    r2: "ok",
    vectorize: "configured",
    ai: "configured",
  };

  it("is ok when D1 answers", () => {
    expect(summarizeStatus(base)).toBe("ok");
  });

  it("is degraded when D1 fails even if everything else is fine", () => {
    expect(summarizeStatus({ ...base, d1: "error" })).toBe("degraded");
  });

  it("stays ok with an empty-but-present R2 bucket", () => {
    expect(summarizeStatus({ ...base, r2: "empty" })).toBe("ok");
  });
});