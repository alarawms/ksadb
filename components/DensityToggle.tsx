"use client";

import { useDensity } from "@/lib/density";

/** Comfortable/compact table density toggle (audit item 13). */
export function DensityToggle() {
  const [density, setDensity] = useDensity();
  const compact = density === "compact";
  return (
    <button
      type="button"
      aria-pressed={compact}
      onClick={() => setDensity(compact ? "comfortable" : "compact")}
      className="text-xs text-[var(--text-dim)] hover:underline"
      title="Toggle table row density"
    >
      {compact ? "▤ Compact rows" : "▦ Comfortable rows"}
    </button>
  );
}