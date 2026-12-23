import Link from "next/link";

import { START_HERE_PACKS } from "@/lib/start-here";

/**
 * Curated "start here" packs (audit item 14): themed one-click search
 * filters for the archive's biggest slices. Static links — no state, no
 * fetches, zero quota.
 */
export function StartHerePacks() {
  return (
    <div className="card">
      <div className="mb-3 flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="font-semibold">Start here</h2>
        <span className="text-xs text-[var(--text-dim)]">
          Curated themes — one click applies the search. Counts are approximate.
        </span>
      </div>
      <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
        {START_HERE_PACKS.map((p) => (
          <Link key={p.id} href={p.href}
            className="block rounded-lg border border-[var(--border)] p-3 transition-colors hover:border-[var(--accent)]">
            <div className="flex items-center justify-between gap-2">
              <span className="font-medium">{p.icon} {p.title}</span>
              <span className="badge shrink-0">{p.approx}</span>
            </div>
            <p className="mt-1 text-sm text-[var(--text-dim)]">{p.blurb}</p>
          </Link>
        ))}
      </div>
    </div>
  );
}