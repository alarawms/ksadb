import { describe, expect, it } from "vitest";

import { pickDataAsOf, staleness, summarizeStatus, type HealthChecks } from "./health";

const NOW = Date.parse("2026-12-21T12:00:00Z");

describe("staleness", () => {
  it("is unknown without a usable date", () => {
    expect(staleness(null, NOW)).toBe("unknown");
    expect(staleness(undefined, NOW)).toBe("unknown");
    expect(staleness("garbage", NOW)).toBe("unknown");
  });

  it("is fresh well inside the 48h threshold", () => {
    // as-of 2026-12-20 → 36h before NOW
    expect(staleness("2026-12-20", NOW)).toBe("fresh");
    // as-of today → 12h
    expect(staleness("2026-12-21", NOW)).toBe("fresh");
  });

  it("is stale at and beyond the 48h threshold", () => {
    // as-of 2026-12-19 → 60h before NOW (midnight-anchored)
    expect(staleness("2026-12-19", NOW)).toBe("stale");
  });

  it("flips exactly at the 48h boundary (>= comparison)", () => {
    // midnight 2026-12-19 → midnight 2026-12-21 is exactly 48h
    const midnight = Date.parse("2026-12-21T00:00:00Z");
    expect(staleness("2026-12-19", midnight)).toBe("stale");
    expect(staleness("2026-12-19", midnight - 1000)).toBe("fresh");
  });

  it("accepts full timestamps and uses only the date part", () => {
    expect(staleness("2026-12-20 03:23:43", NOW)).toBe("fresh");
    expect(staleness("2026-12-18 23:59:59", NOW)).toBe("stale");
  });

  it("honors a custom threshold", () => {
    expect(staleness("2026-12-20", NOW, 12)).toBe("stale");
    expect(staleness("2026-12-20", NOW, 96)).toBe("fresh");
  });
});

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

  it("falls back to the record date when every sync watermark is absent", () => {
    // prod shape: v2/v1 watermarks and sync_runs all null, only the newest
    // record date (MAX published_dt) present — the star-push seed case that
    // used to leave data_as_of null while stats still served rows
    expect(
      pickDataAsOf([null, null, null, "2026-12-26 03:23:43"]),
    ).toBe("2026-12-26");
  });

  it("normalizes ISO timestamps from R2 object upload times", () => {
    // the health handler feeds obj.uploaded.toISOString() (…T…Z form)
    expect(pickDataAsOf(["2026-12-27T13:00:00.000Z"])).toBe("2026-12-27");
  });

  it("carries data_as_of from the R2 upload time when every D1 lookup is null", () => {
    // quota-closed shape: D1 reads throw, every candidate null, only the R2
    // aggregate upload timestamp survives — data_as_of must still be set
    expect(
      pickDataAsOf([null, null, null, null, "2026-12-26T03:23:43.000Z"]),
    ).toBe("2026-12-26");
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