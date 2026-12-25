"use client";

import { useEffect, useState } from "react";

interface HealthResponse {
  status: "ok" | "degraded";
  data_as_of: string | null;
  freshness?: "fresh" | "stale" | "unknown";
}

/**
 * Header chip showing when the data was last synced (from /api/health,
 * itself edge-cached 60s). Transparency for a public database: visitors
 * can see freshness at a glance instead of trusting a number blindly.
 * Escalates: fresh → "Data as of …", stale → warning color + "stale",
 * degraded → red "DB degraded".
 */
export function FreshnessBadge() {
  const [health, setHealth] = useState<HealthResponse | null>(null);

  useEffect(() => {
    let cancelled = false;
    fetch("/api/health", { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null))
      .then((data: unknown) => {
        if (!cancelled && data) setHealth(data as HealthResponse);
      })
      .catch(() => {
        // silent: the badge is informational, never blocking
      });
    return () => {
      cancelled = true;
    };
  }, []);

  if (!health) return null;

  const degraded = health.status === "degraded";
  const stale = !degraded && health.freshness === "stale";
  const label = degraded
    ? "DB degraded"
    : stale
      ? `Data stale (as of ${health.data_as_of})`
      : health.data_as_of
        ? `Data as of ${health.data_as_of}`
        : "Live";

  const title = degraded
    ? "The database read quota is exhausted; aggregates serve from snapshot until midnight UTC."
    : stale
      ? "The nightly sync has not succeeded for more than 48 hours. Numbers are real but aging."
      : health.data_as_of
        ? "Date of the most recent successful sync from ENA/NCBI."
        : "Binding status unknown.";

  return (
    <span
      className={`badge shrink-0 hidden sm:inline-block ${
        degraded ? "badge-danger" : stale ? "badge-warn" : "badge-accent"
      }`}
      title={title}
    >
      {label}
    </span>
  );
}