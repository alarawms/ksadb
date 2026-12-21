/// <reference types="@cloudflare/workers-types" />

/**
 * Pure helpers for the health endpoint — separated so they can be unit
 * tested without a Workers runtime.
 */

export interface HealthChecks {
  d1: "ok" | "error";
  r2: "ok" | "empty" | "error";
  vectorize: "configured" | "missing";
  ai: "configured" | "missing";
}

export interface HealthReport {
  status: "ok" | "degraded";
  data_as_of: string | null;
  freshness: Freshness;
  checks: HealthChecks;
}

export type Freshness = "fresh" | "stale" | "unknown";

/** Sync runs nightly; two missed cycles (48h) means the data is aging. */
export const STALE_AFTER_HOURS = 48;

/**
 * Classify a YYYY-MM-DD (or full timestamp) data_as_of value against `now`.
 * Pure and testable: date-only values are compared at midnight UTC, which
 * gives the 48h threshold the intended "missed ~2 nightly cycles" meaning.
 */
export function staleness(
  dataAsOf: string | null | undefined,
  nowMs: number,
  staleAfterHours: number = STALE_AFTER_HOURS,
): Freshness {
  if (!dataAsOf) return "unknown";
  const day = String(dataAsOf).slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return "unknown";
  const asOfMs = Date.parse(`${day}T00:00:00Z`);
  if (!Number.isFinite(asOfMs)) return "unknown";
  const ageHours = (nowMs - asOfMs) / 3_600_000;
  return ageHours >= staleAfterHours ? "stale" : "fresh";
}

/**
 * Pick the freshest data-as-of date from candidate timestamps (sync_meta
 * watermark, sync_runs finished_at). Both are plain text; ENA dates and D1
 * timestamps are lexicographically ordered, so max() on the date prefix is
 * enough. Returns a YYYY-MM-DD string or null.
 */
export function pickDataAsOf(candidates: (string | null | undefined)[]): string | null {
  let best: string | null = null;
  for (const c of candidates) {
    if (!c) continue;
    const day = String(c).slice(0, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) continue;
    if (!best || day > best) best = day;
  }
  return best;
}

export function summarizeStatus(checks: HealthChecks): "ok" | "degraded" {
  return checks.d1 === "ok" ? "ok" : "degraded";
}