import { describe, expect, it } from "vitest";

import { decide, rlBucketKey } from "./ratelimit";

describe("decide", () => {
  it("allows counts up to the limit", () => {
    expect(decide(1, 30).allowed).toBe(true);
    expect(decide(30, 30).allowed).toBe(true);
  });

  it("blocks above the limit and reports remaining", () => {
    expect(decide(31, 30).allowed).toBe(false);
    expect(decide(45, 30).remaining).toBe(0);
    expect(decide(10, 30).remaining).toBe(20);
  });
});

describe("rlBucketKey", () => {
  it("is stable within a minute window and changes across windows", () => {
    // aligned to a minute boundary so +59s stays inside the same window
    const t0 = 28_333_333 * 60_000;
    const within = t0 + 59_000;
    const next = t0 + 60_000;
    expect(rlBucketKey("1.2.3.4", "search", t0)).toBe(
      rlBucketKey("1.2.3.4", "search", within),
    );
    expect(rlBucketKey("1.2.3.4", "search", t0)).not.toBe(
      rlBucketKey("1.2.3.4", "search", next),
    );
  });

  it("separates endpoints, IPs, and encodes unsafe characters", () => {
    const t0 = 1_700_000_000_000;
    expect(rlBucketKey("1.2.3.4", "search", t0)).not.toBe(
      rlBucketKey("1.2.3.5", "search", t0),
    );
    expect(rlBucketKey("1.2.3.4", "search", t0)).not.toBe(
      rlBucketKey("1.2.3.4", "export", t0),
    );
    expect(rlBucketKey("a/b c", "search", t0)).toContain("a%2Fb%20c");
  });
});