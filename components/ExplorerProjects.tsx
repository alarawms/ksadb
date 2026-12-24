"use client";

// The project list for the current cross-filter slice: dense table over the
// same precomputed fact table the charts read, with client-side sort and
// pagination, expandable rows carrying the full ontology/metadata detail,
// and accessions linking to the study page (/study?id=… — the same target
// the institution page uses). No new data paths: everything renders from
// institution-projects.json, zero server round-trips.

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";

import type { FactProject } from "@/lib/crossfilter";

// Text-first badges (colour decorates, the label carries the meaning) —
// same wording/titles as the institution page's StateBadge.
const STATE_BADGE: Record<string, { cls: string; title: string }> = {
  curated: {
    cls: "badge badge-accent",
    title: "Harmonized by the curated Saudi dictionary (deterministic)",
  },
  predicted: {
    cls: "badge badge-warn",
    title: "Harmonized by LLM suggestion — review recommended",
  },
  unmapped: {
    cls: "badge badge-danger",
    title: "Not matched to any known institution — needs curation",
  },
};

type SortKey = "runs" | "samples" | "first_date" | "title";

const SORTS: { key: SortKey; label: string }[] = [
  { key: "runs", label: "Most runs" },
  { key: "samples", label: "Most samples" },
  { key: "first_date", label: "Newest first" },
  { key: "title", label: "Title A–Z" },
];

const PAGE_SIZE = 25;

// Adaptive size formatting: slice totals live in Tb, but most individual
// projects are small — showing "0 Tb" everywhere would be useless. Cells
// carry their own unit so the column stays self-explanatory.
function formatSize(bytes: number): string {
  if (bytes >= 1e12) {
    return `${(bytes / 1e12).toLocaleString(undefined, { maximumFractionDigits: 2 })} Tb`;
  }
  if (bytes >= 1e9) return `${Math.round(bytes / 1e9).toLocaleString()} Gb`;
  if (bytes >= 1e6) return `${Math.round(bytes / 1e6).toLocaleString()} Mb`;
  return "<1 Mb";
}

export function sortProjects(list: FactProject[], sort: SortKey): FactProject[] {
  const out = [...list];
  if (sort === "runs") out.sort((a, b) => b.runs - a.runs);
  else if (sort === "samples") out.sort((a, b) => b.samples - a.samples);
  else if (sort === "title") {
    out.sort((a, b) =>
      (a.title || a.accession).localeCompare(b.title || b.accession));
  } else {
    // Newest first; projects without a study date sort last.
    out.sort((a, b) =>
      (b.first_date ?? "").localeCompare(a.first_date ?? ""));
  }
  return out;
}

export function ExplorerProjects({ projects }: { projects: FactProject[] }) {
  const [sort, setSort] = useState<SortKey>("runs");
  const [page, setPage] = useState(0);
  const [expanded, setExpanded] = useState<string | null>(null);
  // Filter changes give `projects` a fresh identity — reset view state so
  // a narrower slice never leaves the user on a stale empty page.
  useEffect(() => {
    setPage(0);
    setExpanded(null);
  }, [projects]);

  const sorted = useMemo(() => sortProjects(projects, sort), [projects, sort]);
  const pages = Math.max(1, Math.ceil(sorted.length / PAGE_SIZE));
  const cur = Math.min(page, pages - 1);
  const slice = sorted.slice(cur * PAGE_SIZE, (cur + 1) * PAGE_SIZE);

  return (
    <div className="card p-3">
      <div className="mb-2 flex flex-wrap items-center gap-2">
        <h3 className="text-sm font-semibold">Projects in this slice</h3>
        <span className="text-[10px] text-dim">
          click any view above to narrow this list · a row expands for detail
        </span>
        <select className="input ml-auto py-0.5 text-[11px]"
          aria-label="Sort slice projects"
          value={sort}
          onChange={(e) => { setSort(e.target.value as SortKey); setPage(0); }}>
          {SORTS.map((s) => (
            <option key={s.key} value={s.key}>{s.label}</option>
          ))}
        </select>
      </div>

      <p className="mb-2 text-xs text-dim" role="status">
        {sorted.length === 0
          ? "No projects match the current filters."
          : `Showing ${cur * PAGE_SIZE + 1}–${Math.min((cur + 1) * PAGE_SIZE, sorted.length)} of ${sorted.length}`}
      </p>

      {sorted.length > 0 && (
        <div className="overflow-x-auto">
          <table className="w-full text-xs">
            <thead>
              <tr className="border-b border-[color:var(--border)] text-left text-dim">
                <th className="py-1 pr-2 font-medium">BioProject</th>
                <th className="py-1 pr-2 font-medium">Institution</th>
                <th className="py-1 pr-2 font-medium">State</th>
                <th className="py-1 pr-2 font-medium">Since</th>
                <th className="py-1 pr-2 text-right font-medium">Runs</th>
                <th className="py-1 pr-2 text-right font-medium">Samples</th>
                <th className="py-1 text-right font-medium">Size</th>
              </tr>
            </thead>
            <tbody>
              {slice.map((p) => {
                const isExp = expanded === p.accession;
                const badge = STATE_BADGE[p.state] ?? STATE_BADGE.unmapped;
                return (
                  <FragmentRow key={p.accession} p={p} isExp={isExp}
                    badge={badge} onToggle={() =>
                      setExpanded(isExp ? null : p.accession)} />
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {sorted.length > PAGE_SIZE && (
        <div className="mt-2 flex items-center gap-2 text-xs">
          <button type="button" className="btn text-[11px]"
            disabled={cur === 0} onClick={() => setPage(cur - 1)}>
            ← Prev
          </button>
          <span className="text-dim">page {cur + 1} / {pages}</span>
          <button type="button" className="btn text-[11px]"
            disabled={cur >= pages - 1} onClick={() => setPage(cur + 1)}>
            Next →
          </button>
        </div>
      )}
    </div>
  );
}

// One table row + its expandable detail row. Extracted so the row's
// click-to-expand and the chevron button stay in one place.
function FragmentRow({ p, isExp, badge, onToggle }: {
  p: FactProject;
  isExp: boolean;
  badge: { cls: string; title: string };
  onToggle: () => void;
}) {
  return (
    <>
      <tr className="cursor-pointer border-b border-[color:var(--border)] align-top"
        onClick={onToggle}>
        <td className="py-1.5 pr-2">
          <button type="button" className="mr-1"
            aria-expanded={isExp}
            aria-label={`${isExp ? "Collapse" : "Expand"} details for ${p.accession}`}
            onClick={(e) => { e.stopPropagation(); onToggle(); }}>
            {isExp ? "▾" : "▸"}
          </button>
          <Link className="link font-medium"
            href={`/study?id=${encodeURIComponent(p.accession)}`}
            onClick={(e) => e.stopPropagation()}
            title={p.title ?? p.accession}>
            {p.accession}
          </Link>
          {p.title && (
            <div className="max-w-md truncate text-dim" title={p.title}>
              {p.title}
            </div>
          )}
        </td>
        <td className="py-1.5 pr-2">{p.institution}</td>
        <td className="py-1.5 pr-2">
          <span className={badge.cls} title={badge.title}>{p.state}</span>
        </td>
        <td className="py-1.5 pr-2 text-dim">{p.first_date ?? "—"}</td>
        <td className="py-1.5 pr-2 text-right">{p.runs.toLocaleString()}</td>
        <td className="py-1.5 pr-2 text-right text-dim">
          {p.samples.toLocaleString()}
        </td>
        <td className="py-1.5 text-right text-dim">{formatSize(p.bytes)}</td>
      </tr>
      {isExp && (
        <tr className="border-b border-[color:var(--border)]">
          <td colSpan={7} className="py-2">
            {(p.environments.length > 0 || p.keywords.length > 0) && (
              <div className="flex flex-wrap gap-1">
                {p.environments.map((env) => (
                  <span key={env} className="badge badge-accent"
                    title="ENVO habitat (ontology-mapped from the sample organisms)">
                    {env}
                  </span>
                ))}
                {p.keywords.map((kw) => (
                  <span key={kw} className="chip"
                    title="Taxon keyword (deepest Linnean names of the project organisms)">
                    {kw}
                  </span>
                ))}
              </div>
            )}
            {p.organisms.length > 0 && (
              <p className="mt-1 text-dim">
                Organisms:{" "}
                {p.organisms.slice(0, 6).map((o, i) => (
                  <span key={o.name}>
                    {i > 0 ? ", " : ""}
                    {o.name} ({o.runs.toLocaleString()})
                    {o.environment ? ` · ${o.environment}` : ""}
                  </span>
                ))}
                {p.organisms.length > 6 && ` +${p.organisms.length - 6} more`}
              </p>
            )}
            <p className="mt-1 text-dim">
              {p.first_date ?? "?"} → {p.last_date ?? "?"} ·{" "}
              <a className="link"
                href={`https://www.ebi.ac.uk/ena/browser/view/${p.accession}`}
                target="_blank" rel="noreferrer">
                ENA ↗
              </a>
            </p>
          </td>
        </tr>
      )}
    </>
  );
}