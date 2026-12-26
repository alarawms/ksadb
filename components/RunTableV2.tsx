"use client";

import Link from "next/link";
import { useMemo, useState } from "react";

import type { CollectionItem } from "@/lib/collection";
import type { V2Run } from "@/lib/api";
import { useDensity } from "@/lib/density";
import { formatGb, parseFastqBytes } from "@/lib/format";
import {
  MISSING_TITLE, friendlyPlatform, friendlyStrategy, platformColor, strategyColor,
} from "@/lib/labels";
import { CodeChip } from "./CodeChip";
import { OrganismText } from "./OrganismText";

export type SortDir = "asc" | "desc";

// Client-side sortable columns: sorting happens within the current page only.
// Server-side sorting is restricted to submitted_date (index-backed); any
// other column would force a full sort-scan per cache miss over the joined
// population — unacceptable on the D1 free tier.
type ClientSortCol =
  | "run" | "study" | "organism" | "submitter" | "platform" | "strategy" | "reads" | "size";

const CLIENT_LABELS: Record<ClientSortCol, string> = {
  run: "Run", study: "Study", organism: "Organism", submitter: "Submitter",
  platform: "Platform", strategy: "Strategy", reads: "Reads", size: "Size",
};

interface Props {
  runs: V2Run[];
  inCollection: Set<string>;
  onToggle: (item: CollectionItem) => void;
  /** Server-side date-sort state; only meaningful when onDateSort is set. */
  dateSort?: SortDir;
  /**
   * Clicking Date refetches with the new server sort. Omitted on pages that
   * render a fixed query (study/run/samples/project): Date is not sortable
   * there, and the other columns sort the current page client-side.
   */
  onDateSort?: (dir: SortDir) => void;
  /** Clicking a row (outside links/checkboxes) opens the preview drawer. */
  onPreview?: (run: V2Run) => void;
  /** Collapse runs into per-study summary rows with expand (current page). */
  groupByStudy?: boolean;
}

export function toCollectionItem(r: V2Run): CollectionItem {
  return {
    accession: r.run_accession,
    type: "run",
    fastq_ftp: r.fastq_ftp,
    fastq_md5: null,
    // ENA returns fastq_bytes as a string (semicolon-delimited per-file
    // sizes), so coerce to a numeric total.
    fastq_bytes: parseFastqBytes(r.fastq_bytes),
    organism: r.organism,
    country: r.country,
    study_accession: r.study_accession,
    study_title: r.study_title,
    library_strategy: r.library_strategy,
  };
}

function cmpStrings(a: string | null | undefined, b: string | null | undefined): number {
  if (a == null && b == null) return 0;
  if (a == null) return 1; // nulls last
  if (b == null) return -1;
  return a.localeCompare(b);
}

function SortHead({
  label, active, dir, onClick, right,
}: {
  label: string;
  active: boolean;
  dir?: SortDir;
  onClick: () => void;
  right?: boolean;
}) {
  return (
    <th className={`th${right ? " text-right" : ""}`}>
      <button
        type="button"
        onClick={onClick}
        title={active ? `Sorted ${dir} — click to reverse` : `Sort by ${label} (this page)`}
        className="hover:underline"
      >
        {label}{" "}
        <span className={active ? "" : "opacity-60"}>
          {active ? (dir === "asc" ? "▲" : "▼") : "↕"}
        </span>
      </button>
    </th>
  );
}

export function RunTableV2({
  runs, inCollection, onToggle, dateSort = "desc", onDateSort, onPreview, groupByStudy,
}: Props) {
  const [clientSort, setClientSort] = useState<{ col: ClientSortCol; dir: SortDir } | null>(null);
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  const [density] = useDensity();

  const sorted = useMemo(() => {
    if (!clientSort) return runs;
    const { col, dir } = clientSort;
    const sign = dir === "asc" ? 1 : -1;
    return [...runs].sort((x, y) => {
      let c = 0;
      switch (col) {
        case "run": c = cmpStrings(x.run_accession, y.run_accession); break;
        case "study": c = cmpStrings(x.study_accession, y.study_accession); break;
        case "organism": c = cmpStrings(x.organism, y.organism); break;
        case "submitter": c = cmpStrings(x.submitter, y.submitter); break;
        case "platform": c = cmpStrings(x.platform, y.platform); break;
        case "strategy": c = cmpStrings(x.library_strategy, y.library_strategy); break;
        case "reads": c = (x.spots ?? -1) - (y.spots ?? -1); break;
        case "size": c = parseFastqBytes(x.fastq_bytes) - parseFastqBytes(y.fastq_bytes); break;
      }
      return c * sign;
    });
  }, [runs, clientSort]);

  // Study grouping over the current page: first-appearance order of studies
  // in the (possibly client-sorted) rows. The badge counts are page-local by
  // construction — the study link shows the full corpus.
  const groups = useMemo(() => {
    if (!groupByStudy) return null;
    const order: string[] = [];
    const byStudy = new Map<string, V2Run[]>();
    for (const r of sorted) {
      const k = r.study_accession;
      if (!byStudy.has(k)) { byStudy.set(k, []); order.push(k); }
      byStudy.get(k)!.push(r);
    }
    return order.map((k) => ({ study: k, runs: byStudy.get(k)! }));
  }, [sorted, groupByStudy]);

  const clickClient = (col: ClientSortCol) =>
    setClientSort((prev) =>
      prev && prev.col === col
        ? { col, dir: prev.dir === "asc" ? "desc" : "asc" }
        : { col, dir: "asc" },
    );

  const toggleExpand = (k: string) =>
    setExpanded((prev) => {
      const next = new Set(prev);
      if (next.has(k)) next.delete(k);
      else next.add(k);
      return next;
    });

  const missing = <span title={MISSING_TITLE}>—</span>;

  const renderRow = (r: V2Run, inGroup = false) => {
    const item = toCollectionItem(r);
    const inCol = inCollection.has(r.run_accession);
    return (
      <tr
        key={r.run_accession}
        className={`group border-b hover:bg-[var(--surface-2)]${onPreview ? " cursor-pointer focus-visible:outline" : ""}`}
        style={{ borderColor: "var(--border)" }}
        tabIndex={onPreview ? 0 : undefined}
        aria-label={onPreview ? `${r.run_accession} — press Enter to preview` : undefined}
        onKeyDown={onPreview ? (e) => {
          if (e.key === "Enter" || e.key === " ") {
            const t = e.target as HTMLElement;
            if (t.closest("a") || t.closest("input")) return; // links & checkbox keep their behavior
            e.preventDefault();
            onPreview(r);
          }
        } : undefined}
        onClick={onPreview ? (e) => {
          const t = e.target as HTMLElement;
          if (t.closest("a") || t.closest("input")) return; // links & checkbox keep their behavior
          onPreview(r);
        } : undefined}
        title={onPreview ? "Click or press Enter to preview" : undefined}
      >
        <td className={`p-2${inGroup ? " pl-8" : ""}`}>
          <input type="checkbox" aria-label={`Add ${r.run_accession} to collection`}
            checked={inCollection.has(r.run_accession)}
            onChange={() => onToggle(item)} />
        </td>
        <td className={`p-2 font-mono${inGroup ? " pl-3" : ""}`}>
          <Link className="link" href={`/run?id=${r.run_accession}`}>
            {r.run_accession}
          </Link>
        </td>
        <td className="p-2 font-mono">
          <Link className="link" href={`/study?id=${r.study_accession}`}>
            {r.study_accession}
          </Link>
        </td>
        <td className="p-2"><OrganismText value={r.organism} /></td>
        <td className="p-2">
          {r.submitter ? (
            <Link className="link" href={`/institution?name=${encodeURIComponent(r.submitter)}`}>
              {r.submitter}
            </Link>
          ) : missing}
        </td>
        <td className="p-2">
          {r.platform
            ? <CodeChip label={friendlyPlatform(r.platform)} color={platformColor(r.platform)} />
            : missing}
        </td>
        <td className="p-2">
          {r.library_strategy
            ? <CodeChip label={friendlyStrategy(r.library_strategy)} color={strategyColor(r.library_strategy)} />
            : missing}
        </td>
        <td className="p-2 whitespace-nowrap">{r.submitted_date ? r.submitted_date.slice(0, 10) : missing}</td>
        <td className="p-2 text-right tabular-nums">
          {r.spots == null ? missing
            : r.spots === 0 ? (
              <span className="text-[var(--text-dim)]" title="Submitter reported zero spots">0</span>
            ) : r.spots.toLocaleString()}
        </td>
        <td className="p-2 text-right tabular-nums whitespace-nowrap">
          {parseFastqBytes(r.fastq_bytes) > 0
            ? formatGb(parseFastqBytes(r.fastq_bytes))
            : <span title={MISSING_TITLE}>—</span>}
        </td>
        <td className="p-2 text-right">
          <button
            type="button"
            onClick={(e) => { e.stopPropagation(); onToggle(item); }}
            aria-label={inCol
              ? `Remove ${r.run_accession} from collection`
              : `Add ${r.run_accession} to collection`}
            title={inCol ? "Remove from collection" : "Add to collection"}
            className={`rounded px-1.5 text-sm ${inCol
              ? "text-[var(--accent)]"
              : "text-[var(--text-dim)] opacity-0 transition-opacity group-hover:opacity-100 focus-visible:opacity-100"}`}
          >
            {inCol ? "✓" : "+"}
          </button>
        </td>
      </tr>
    );
  };

  return (
    <div className={density === "compact" ? "dense-table" : ""}>
      {clientSort && (
        <p className="border-b px-3 py-1 text-xs text-[var(--text-dim)]"
          style={{ borderColor: "var(--border)" }}>
          Sorted by {CLIENT_LABELS[clientSort.col]} — this page only. The server
          orders by submitted date; use filters to compare across pages.
        </p>
      )}
      {groupByStudy && (
        <p className="border-b px-3 py-1 text-xs text-[var(--text-dim)]"
          style={{ borderColor: "var(--border)" }}>
          Grouped by study — counts are this page only; open a study for its full run list.
        </p>
      )}
      <table className="table-zebra w-full text-left text-sm">
        <thead style={{ background: "var(--surface-2)", borderColor: "var(--border)" }} className="border-b sticky-headers">
          <tr>
            <th className="th w-6" aria-label="In collection" />
            <SortHead label="Run" active={clientSort?.col === "run"} dir={clientSort?.dir} onClick={() => clickClient("run")} />
            <SortHead label="Study" active={clientSort?.col === "study"} dir={clientSort?.dir} onClick={() => clickClient("study")} />
            <SortHead label="Organism" active={clientSort?.col === "organism"} dir={clientSort?.dir} onClick={() => clickClient("organism")} />
            <SortHead label="Submitter" active={clientSort?.col === "submitter"} dir={clientSort?.dir} onClick={() => clickClient("submitter")} />
            <SortHead label="Platform" active={clientSort?.col === "platform"} dir={clientSort?.dir} onClick={() => clickClient("platform")} />
            <SortHead label="Strategy" active={clientSort?.col === "strategy"} dir={clientSort?.dir} onClick={() => clickClient("strategy")} />
            {onDateSort ? (
              <SortHead label="Date" active dir={dateSort} onClick={() => onDateSort(dateSort === "asc" ? "desc" : "asc")} />
            ) : (
              <th className="th">Date</th>
            )}
            <SortHead label="Reads" right active={clientSort?.col === "reads"} dir={clientSort?.dir} onClick={() => clickClient("reads")} />
            <SortHead label="Size" right active={clientSort?.col === "size"} dir={clientSort?.dir} onClick={() => clickClient("size")} />
            <th className="th w-8" aria-label="Quick add" />
          </tr>
        </thead>
        <tbody>
          {groups
            ? groups.flatMap((g) => [
                <tr key={g.study} className="border-b"
                  style={{ borderColor: "var(--border)", background: "var(--surface-2)" }}>
                  <td colSpan={11} className="p-2">
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => toggleExpand(g.study)}
                        aria-expanded={expanded.has(g.study)}
                        aria-label={`${expanded.has(g.study) ? "Collapse" : "Expand"} ${g.study}`}
                        className="hover:underline"
                        title={expanded.has(g.study) ? "Collapse runs" : "Expand runs"}
                      >
                        {expanded.has(g.study) ? "▾" : "▸"}
                      </button>
                      <Link className="link font-mono shrink-0" href={`/study?id=${g.study}`}>
                        {g.study}
                      </Link>
                      <span className="truncate text-[var(--text-dim)]">
                        {g.runs[0].organism ?? "—"}
                        {g.runs[0].submitter ? ` · ${g.runs[0].submitter}` : ""}
                      </span>
                      <span className="ml-auto shrink-0 badge">
                        {g.runs.length} run{g.runs.length === 1 ? "" : "s"} on this page
                      </span>
                    </div>
                  </td>
                </tr>,
                ...(expanded.has(g.study) ? g.runs.map((r) => renderRow(r, true)) : []),
              ])
            : sorted.map((r) => renderRow(r))}
          {sorted.length === 0 && (
            <tr>
              <td colSpan={11} className="p-6 text-center text-[var(--text-dim)]">
                No runs to display.
              </td>
            </tr>
          )}
        </tbody>
      </table>
    </div>
  );
}