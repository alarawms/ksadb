"use client";

import { useEffect, useState } from "react";

const KEY = "***";

const TIPS = [
  "Ask in plain language — the search bar turns questions into filters and matches them semantically.",
  "Every filter shows live counts; Saudi scope (country=SA) is always on.",
  "Add runs to a collection, annotate them, then export CSV, accessions.txt or FASTQ lists.",
  "Start here packs apply curated themes — coral, AMR pathogens, coronavirus — in one click.",
];

/**
 * First-visit tips (audit item 14): a dismissible card under the dashboard
 * hero, shown once per browser. localStorage-backed with the same
 * try/catch discipline as the collection and density stores (private-mode
 * safe; SSR renders nothing).
 */
export function OnboardingTips() {
  const [dismissed, setDismissed] = useState<boolean | null>(null);
  useEffect(() => {
    let d = false;
    try { d = window.localStorage.getItem(KEY) === "1"; } catch { /* private mode */ }
    setDismissed(d);
  }, []);
  if (dismissed !== false) return null;

  const dismiss = () => {
    try { window.localStorage.setItem(KEY, "1"); } catch { /* ignore */ }
    setDismissed(true);
  };

  return (
    <div className="card space-y-2"
      style={{ background: "color-mix(in srgb, var(--sunset) 6%, var(--surface))" }}
      role="note" aria-label="First-visit tips">
      <div className="flex items-start justify-between gap-2">
        <h2 className="font-semibold">First time here? Four things worth knowing</h2>
        <button onClick={dismiss} aria-label="Dismiss tips"
          className="text-[var(--text-dim)] hover:text-[var(--text)]">
          <svg width="12" height="12" viewBox="0 0 12 12" fill="none" aria-hidden="true">
            <path d="M2 2l8 8M10 2l-8 8" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
          </svg>
        </button>
      </div>
      <ul className="list-disc space-y-1 pl-5 text-sm text-[var(--text-dim)]">
        {TIPS.map((t) => <li key={t}>{t}</li>)}
      </ul>
      <button onClick={dismiss} className="btn-accent px-3 py-1 text-xs">Got it</button>
    </div>
  );
}