"use client";

import Link from "next/link";

import { matchHref, semanticBadge, semanticTitle, type SemanticMatch } from "@/lib/semanticMatch";

/**
 * The semantic-match list, shared by /search (unified primary search, audit
 * item ⑥) and /explore. Returns null for an empty list so callers can render
 * it unconditionally.
 */
export function SemanticMatches({ matches }: { matches: SemanticMatch[] }) {
  if (matches.length === 0) return null;
  return (
    <div className="card space-y-2 p-4">
      <h2 className="font-semibold">Semantically similar records</h2>
      {matches.map((m) => (
        <div key={m.accession} className="flex items-baseline gap-2 text-sm">
          <span className="shrink-0 badge">{semanticBadge(m.type)}</span>
          <Link className="link shrink-0 font-mono" href={matchHref(m)}>
            {m.accession}
          </Link>
          <span className="truncate">{semanticTitle(m)}</span>
          <span className="shrink-0 text-[var(--text-dim)]">{m.submitter ?? "—"}</span>
          <span className="ml-auto shrink-0 badge">{m.score.toFixed(2)}</span>
        </div>
      ))}
    </div>
  );
}