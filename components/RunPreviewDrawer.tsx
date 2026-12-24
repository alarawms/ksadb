"use client";

import Link from "next/link";
import { useEffect, useMemo, useRef, useState } from "react";

import type { CollectionItem } from "@/lib/collection";
import type { InstitutionAgg, V2Run } from "@/lib/api";
import { formatGb, parseFastqBytes } from "@/lib/format";
import {
  buildSubmitterStateMap, lookupSubmitterState,
} from "@/lib/institution-state";
import {
  matchHref, semanticBadge, semanticTitle, type SemanticMatch,
} from "@/lib/semanticMatch";
import { useQuery } from "@/lib/useQuery";
import { CodeChip } from "./CodeChip";
import { friendlyPlatform, friendlyStrategy, platformColor, strategyColor } from "@/lib/labels";
import { OrganismText } from "./OrganismText";
import { StateBadge } from "./StateBadge";
import { toCollectionItem } from "./RunTableV2";

interface Props {
  run: V2Run | null;
  inCollection: boolean;
  onClose: () => void;
  onToggle: (item: CollectionItem) => void;
}

/**
 * Non-modal side panel opened by clicking a results row. Shows the record
 * context the table compresses away (sample, host, region, instrument, FTP),
 * deep-links to the full record and ENA, lazy-loads semantically similar
 * records for the row's organism + study title, and offers collection toggle.
 */
export function RunPreviewDrawer({ run, inCollection, onClose, onToggle }: Props) {
  const [matches, setMatches] = useState<SemanticMatch[] | null>(null);
  const [semanticError, setSemanticError] = useState(false);
  // Curation state for the run's raw submitter name — from the precomputed
  // institutions aggregate (R2, zero D1 reads on this path).
  const { data: insts } = useQuery<InstitutionAgg[]>("/v2/stats/institutions");
  const stateMap = useMemo(() => buildSubmitterStateMap(insts), [insts]);

  useEffect(() => {
    if (!run) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [run, onClose]);

  useEffect(() => {
    if (!run) return;
    let cancelled = false;
    const q = [run.organism, run.study_title].filter(Boolean).join(" ").trim();
    if (!q) { setMatches([]); return; }
    setMatches(null);
    setSemanticError(false);
    fetch("/api/v2/semantic", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ query: q }),
    })
      .then(async (res) => {
        const body = await res.json() as { error?: string; matches?: SemanticMatch[] };
        if (cancelled) return;
        if (!res.ok || body.error) { setSemanticError(true); }
        else setMatches(body.matches ?? []);
      })
      .catch(() => { if (!cancelled) setSemanticError(true); });
    return () => { cancelled = true; };
  }, [run]);

  const asideRef = useRef<HTMLElement>(null);
  useEffect(() => { if (run) asideRef.current?.focus(); }, [run]);

  if (!run) return null;

  const dim = "text-xs font-semibold uppercase tracking-wide text-[var(--text-dim)]";
  const dash = <span title="Not reported by the submitter">—</span>;

  return (
    <aside
      ref={asideRef}
      tabIndex={-1}
      className="fixed right-0 top-0 z-50 flex h-full w-[420px] max-w-[92vw] flex-col border-l shadow-2xl"
      style={{ background: "var(--surface)", borderColor: "var(--border)" }}
      aria-label={`Preview of ${run.run_accession}`}
    >
      <div className="flex items-start justify-between gap-2 border-b p-3"
        style={{ borderColor: "var(--border)" }}>
        <div className="min-w-0">
          <p className="truncate font-mono text-sm font-semibold">{run.run_accession}</p>
          <p className="truncate text-xs text-[var(--text-dim)]" title={run.study_title ?? undefined}>
            {run.study_title ?? run.study_accession}
          </p>
        </div>
        <button className="btn shrink-0" onClick={onClose} aria-label="Close preview" title="Close (Esc)">
          ✕
        </button>
      </div>

      <div className="min-h-0 flex-1 space-y-4 overflow-y-auto p-3 text-sm">
        <section>
          <h3 className={`mb-1 ${dim}`}>Identity</h3>
          <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1">
            <dt className="text-[var(--text-dim)]">Study</dt>
            <dd><Link className="link font-mono" href={`/study?id=${run.study_accession}`}>{run.study_accession}</Link></dd>
            <dt className="text-[var(--text-dim)]">Sample</dt>
            <dd className="font-mono">{run.biosample_accession ?? dash}</dd>
            <dt className="text-[var(--text-dim)]">Organism</dt>
            <dd><OrganismText value={run.organism} /></dd>
            <dt className="text-[var(--text-dim)]">Host</dt>
            <dd>{run.host ?? dash}</dd>
            <dt className="text-[var(--text-dim)]">Submitter</dt>
            <dd>
              {run.submitter ? (
                <span className="inline-flex flex-wrap items-center gap-1">
                  <Link className="link" href={`/institution?name=${encodeURIComponent(run.submitter)}`}>
                    {run.submitter}
                  </Link>
                  {(() => {
                    const s = lookupSubmitterState(stateMap, run.submitter);
                    return s ? <StateBadge state={s.state} /> : null;
                  })()}
                </span>
              ) : dash}
            </dd>
            <dt className="text-[var(--text-dim)]">Platform</dt>
            <dd>
              {run.platform
                ? <CodeChip label={friendlyPlatform(run.platform)} color={platformColor(run.platform)} />
                : dash}
              {run.instrument_model ? <span className="text-[var(--text-dim)]"> · {run.instrument_model}</span> : null}
            </dd>
            <dt className="text-[var(--text-dim)]">Strategy</dt>
            <dd>
              {run.library_strategy
                ? <CodeChip label={friendlyStrategy(run.library_strategy)} color={strategyColor(run.library_strategy)} />
                : dash}
            </dd>
            <dt className="text-[var(--text-dim)]">Region</dt>
            <dd>{run.region ?? dash}</dd>
            <dt className="text-[var(--text-dim)]">Submitted</dt>
            <dd>{run.submitted_date ? run.submitted_date.slice(0, 10) : dash}</dd>
          </dl>
        </section>

        <section>
          <h3 className={`mb-1 ${dim}`}>Metrics</h3>
          <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1">
            <dt className="text-[var(--text-dim)]">Reads</dt>
            <dd className="tabular-nums">
              {run.spots == null ? dash
                : run.spots === 0 ? <span className="text-[var(--text-dim)]">0</span>
                : run.spots.toLocaleString()}
            </dd>
            <dt className="text-[var(--text-dim)]">Size</dt>
            <dd className="tabular-nums">
              {parseFastqBytes(run.fastq_bytes) > 0 ? formatGb(parseFastqBytes(run.fastq_bytes)) : dash}
            </dd>
            <dt className="text-[var(--text-dim)]">FTP</dt>
            <dd className="break-all font-mono text-xs">{run.fastq_ftp ?? dash}</dd>
          </dl>
        </section>

        <section>
          <h3 className={`mb-1 ${dim}`}>Links</h3>
          <p className="space-x-2">
            <a className="link" href={`https://www.ebi.ac.uk/ena/browser/view/${run.run_accession}`}
              target="_blank" rel="noreferrer">ENA record ↗</a>
            <Link className="link" href={`/run?id=${run.run_accession}`}>Full record →</Link>
          </p>
        </section>

        <section>
          <h3 className={`mb-1 ${dim}`}>Semantically similar</h3>
          {matches === null && <p className="text-[var(--text-dim)]">Finding…</p>}
          {semanticError && (
            <p className="text-[var(--text-dim)]">Semantic search is unavailable right now — the record above is complete regardless.</p>
          )}
          {matches !== null && !semanticError && matches.length === 0 && (
            <p className="text-[var(--text-dim)]">No similar records found.</p>
          )}
          {matches !== null && !semanticError && matches.length > 0 && (
            <ul className="space-y-1">
              {matches.slice(0, 6).map((m) => (
                <li key={`${m.type}-${m.accession}`} className="flex items-baseline gap-2">
                  <span className="shrink-0 badge">{semanticBadge(m.type)}</span>
                  <Link className="link shrink-0 font-mono text-xs" href={matchHref(m)}>{m.accession}</Link>
                  <span className="truncate text-xs">{semanticTitle(m)}</span>
                  <span className="ml-auto shrink-0 badge">{m.score.toFixed(2)}</span>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>

      <div className="border-t p-3" style={{ borderColor: "var(--border)" }}>
        <button className="btn w-full" onClick={() => onToggle(toCollectionItem(run))}>
          {inCollection ? "Remove from collection" : "Add to collection"}
        </button>
      </div>
    </aside>
  );
}