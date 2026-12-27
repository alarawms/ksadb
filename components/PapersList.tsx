"use client";

import { useQuery } from "@/lib/useQuery";
import type { PubLookup, PublicationPaper } from "@/lib/api";
import { decodePaperTitle } from "@/lib/papers";

function paperHref(p: PublicationPaper): string | null {
  if (p.doi) return `https://doi.org/${p.doi}`;
  if (p.pmid) return `https://pubmed.ncbi.nlm.nih.gov/${p.pmid}`;
  return null;
}

/**
 * "Linked publications" for a BioProject, sourced from the O9 literature
 * aggregate (NCBI elink formal links + Europe PMC mentions, with OpenAlex /
 * Crossref citation counts). Study-level, so it renders the same on the run
 * and project views. Degrades silently: supplementary content, so a failed or
 * absent lookup just renders nothing rather than an error.
 */
export function PapersList({ bioproject }: { bioproject: string | null }) {
  const { data, error, loading } = useQuery<PubLookup>(
    bioproject ? `/v2/publications/${bioproject}` : null,
  );

  if (!bioproject) return null;
  if (loading) {
    return (
      <section className="card space-y-2 p-4">
        <h2 className="text-sm font-semibold">Linked publications</h2>
        <p className="text-xs text-[var(--text-dim)]">Loading…</p>
      </section>
    );
  }
  if (error || !data) return null;

  const papers = data.papers ?? [];
  return (
    <section className="card space-y-3 p-4">
      <div className="flex items-baseline justify-between gap-2">
        <h2 className="text-sm font-semibold">Linked publications</h2>
        {papers.length > 0 && (
          <span className="text-xs text-[var(--text-dim)]">
            {papers.length} paper{papers.length === 1 ? "" : "s"} · study-level
          </span>
        )}
      </div>
      {papers.length === 0 ? (
        <p className="text-xs text-[var(--text-dim)]">
          No publications linked to this study yet. Links come from NCBI elink
          (formal) and Europe PMC mentions, refreshed by the daily sync.
        </p>
      ) : (
        <ul className="space-y-3">
          {papers.map((p, idx) => {
            const href = paperHref(p);
            const title = decodePaperTitle(p.title) || "(untitled)";
            const meta = [p.journal, p.year].filter(Boolean).join(" · ");
            const formal = Array.isArray(p.sources) && p.sources.includes("formal");
            return (
              <li key={p.pmid || p.doi || idx} className="space-y-1">
                {href ? (
                  <a className="link text-sm" href={href} target="_blank" rel="noopener noreferrer">
                    {title}
                  </a>
                ) : (
                  <span className="text-sm">{title}</span>
                )}
                <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-[var(--text-dim)]">
                  {meta && <span>{meta}</span>}
                  {p.citations != null && (
                    <span>· {p.citations.toLocaleString()} citations</span>
                  )}
                  {formal && (
                    <span className="badge" title="Formally linked via NCBI elink">
                      formal
                    </span>
                  )}
                  {p.pmid && (
                    <span>
                      PMID <span className="font-mono">{p.pmid}</span>
                    </span>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}