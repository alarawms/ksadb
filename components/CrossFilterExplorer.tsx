"use client";

import { useMemo, useState } from "react";
import Link from "next/link";

import {
  Area, AreaChart, Bar, BarChart, CartesianGrid, Cell, Pie, PieChart,
  ReferenceArea, ResponsiveContainer, Sankey, Scatter, ScatterChart, Tooltip,
  Treemap, XAxis, YAxis,
} from "recharts";

import type { ByMonthDimAgg, CollectionYearAgg, InstitutionProjectsAgg } from "@/lib/api";
import { useQuery } from "@/lib/useQuery";
import { ExplorerProjects } from "@/components/ExplorerProjects";
import {
  aggregateDimension, applyFilters, clearMonth, EMPTY_FILTERS, flattenProjects,
  setMonthRange, sliceTotals, toggleFilter, toggleMonth, UNLIMITED,
  type CrossFilterState, type FactProject, type FilterDim,
} from "@/lib/crossfilter";

// Theme conventions mirror components/Charts.tsx: CSS variables for colour,
// `isAnimationActive={false}` everywhere (deterministic headless captures),
// text-first meaning (labels/legend carry semantics, colour decorates).
const GRID = { strokeDasharray: "3 3", stroke: "var(--border)" } as const;
const TICK = { fill: "var(--text-dim)", fontSize: 11 } as const;
const TOOLTIP_STYLE = {
  background: "var(--surface-2)",
  border: "1px solid var(--border)",
  borderRadius: 8,
  color: "var(--text)",
  fontSize: 12,
} as const;
const STATE_COLORS: Record<string, string> = {
  curated: "var(--accent)",
  predicted: "var(--sunset)",
  unmapped: "var(--danger)",
};
const DIM_FILL = "color-mix(in srgb, var(--accent) 35%, transparent)";
const AREA_COLORS = [
  "var(--accent)", "var(--sunset)", "var(--info)", "#7d858f", "#5f8a8b",
];

function ChartPanel({ title, hint, children, full = false }: {
  title: string; hint?: string; children: React.ReactNode; full?: boolean;
}) {
  return (
    <div className={`card p-3 ${full ? "" : ""}`}>
      <div className="mb-2 flex items-baseline justify-between gap-2">
        <h3 className="text-sm font-semibold">{title}</h3>
        {hint && <span className="text-[10px] text-dim">{hint}</span>}
      </div>
      {children}
    </div>
  );
}

function ProjectTooltip({ active, payload }: {
  active?: boolean; payload?: { payload: FactProject }[];
}) {
  if (!active || !payload?.length) return null;
  const p = payload[0].payload;
  return (
    <div style={TOOLTIP_STYLE} className="max-w-xs p-2">
      <div className="font-medium">{p.title || p.accession}</div>
      <div className="text-dim">{p.accession} · {p.institution}</div>
      <div className="text-dim">
        {p.runs.toLocaleString()} runs · {p.samples.toLocaleString()} samples · {p.state}
      </div>
      {p.environments.length > 0 && (
        <div className="text-dim">{p.environments.join(", ")}</div>
      )}
    </div>
  );
}

// Defensive key extraction: recharts click handlers pass different shapes
// across chart types (node, payload-wrapped, or indexed entry).
function clickKey(d: unknown): string | null {
  if (!d || typeof d !== "object") return null;
  const o = d as Record<string, unknown>;
  const payload = o.payload as Record<string, unknown> | undefined;
  const cand = o.name ?? payload?.name ?? o.key ?? payload?.key;
  return cand == null ? null : String(cand);
}

export function CrossFilterExplorer() {
  const q = useQuery<InstitutionProjectsAgg>("/v2/stats/institution-projects");
  const mdQ = useQuery<ByMonthDimAgg>("/v2/stats/by-month-dim");
  const md = mdQ.data ?? null;
  const cyQ = useQuery<CollectionYearAgg>("/v2/stats/by-collection-year");
  const [timelineView, setTimelineView] =
    useState<"habitats" | "institutions">("habitats");
  const [timeAxis, setTimeAxis] = useState<"publication" | "sampling">("publication");
  const all = useMemo(() => flattenProjects(q.data), [q.data]);
  const [f, setF] = useState<CrossFilterState>(EMPTY_FILTERS);
  const toggle = (dim: FilterDim, value: string) =>
    setF((cur) => toggleFilter(cur, dim, value));

  const totals = useMemo(() => sliceTotals(all), [all]);
  const filtered = useMemo(() => applyFilters(all, f), [all, f]);
  const fTotals = useMemo(() => sliceTotals(filtered), [filtered]);

  const habitatRows = useMemo(
    () => aggregateDimension(applyFilters(all, f, "habitat"), "habitat")
      .slice(0, 24),
    [all, f]);
  const institutionRows = useMemo(
    () => aggregateDimension(applyFilters(all, f, "institution"), "institution")
      .slice(0, 12),
    [all, f]);
  const stateRows = useMemo(
    () => aggregateDimension(applyFilters(all, f, "state"), "state"),
    [all, f]);
  const keywordRows = useMemo(
    () => aggregateDimension(applyFilters(all, f, "keyword"), "keyword")
      .slice(0, 28),
    [all, f]);
  const monthRows = useMemo(() => {
    const rows = aggregateDimension(applyFilters(all, f, "month"), "month")
      .filter((r) => r.key !== UNLIMITED)
      .sort((a, b) => a.key.localeCompare(b.key));
    return rows;
  }, [all, f]);
  const unknownMonthRuns = useMemo(() =>
    aggregateDimension(applyFilters(all, f, "month"), "month")
      .find((r) => r.key === UNLIMITED)?.runs ?? 0,
  [all, f]);

  const toggleMonthValue = (m: string) => setF((cur) => toggleMonth(cur, m));
  const setRange = (from: string, to: string) =>
    setF((cur) => setMonthRange(cur, from || null, to || null));

  // Stacked timeline series: top-5 keys of the selected dimension by total
  // runs, at run-month grain from the by-month-dim aggregate. Without it
  // (404 until the nightly sync builds it) the panel falls back to the
  // fact-table month bars — an honest degradation, never a fake chart.
  const timelineData = useMemo(() => {
    if (!md) return null;
    const dim = timelineView === "habitats" ? md.habitat : md.institution;
    const totals = new Map<string, number>();
    for (const m of md.months) {
      for (const [k, v] of Object.entries(dim[m] ?? {})) {
        totals.set(k, (totals.get(k) ?? 0) + v);
      }
    }
    const top = [...totals.entries()].sort((a, b) => b[1] - a[1])
      .slice(0, 5).map(([k]) => k);
    if (top.length === 0) return null;
    const data = md.months.map((m) => {
      const row: Record<string, string | number> = { month: m };
      for (const k of top) row[k] = dim[m]?.[k] ?? 0;
      return row;
    });
    return { top, data };
  }, [md, timelineView]);

  // Sankey: institution → habitat flows over the filtered set, capped to
  // the top 10 institutions / 12 habitats by runs so it stays readable.
  const sankey = useMemo(() => {
    const instRuns = new Map<string, number>();
    const envRuns = new Map<string, number>();
    const linkRuns = new Map<string, number>();
    for (const p of filtered) {
      for (const e of p.environments) {
        instRuns.set(p.institution, (instRuns.get(p.institution) ?? 0) + p.runs);
        envRuns.set(e, (envRuns.get(e) ?? 0) + p.runs);
        const k = `${p.institution}\u0000${e}`;
        linkRuns.set(k, (linkRuns.get(k) ?? 0) + p.runs);
      }
    }
    const topInsts = [...instRuns.entries()].sort((a, b) => b[1] - a[1])
      .slice(0, 10).map(([n]) => n);
    const topEnvs = [...envRuns.entries()].sort((a, b) => b[1] - a[1])
      .slice(0, 12).map(([n]) => n);
    if (topInsts.length === 0 || topEnvs.length === 0) {
      return { nodes: [] as { name: string }[], links: [] as
        { source: number; target: number; value: number }[] };
    }
    const nodes = [
      ...topInsts.map((name) => ({ name })),
      ...topEnvs.map((name) => ({ name })),
    ];
    const idx = new Map(nodes.map((n, i) => [n.name, i]));
    const links: { source: number; target: number; value: number }[] = [];
    for (const [k, value] of linkRuns) {
      const [inst, env] = k.split("\u0000");
      const si = idx.get(inst);
      const ti = idx.get(env);
      if (si != null && ti != null) links.push({ source: si, target: ti, value });
    }
    return { nodes, links };
  }, [filtered]);

  if (q.loading) {
    return <p className="text-sm text-dim">Loading explorer…</p>;
  }
  if (q.error) {
    return (
      <p className="text-sm text-dim">
        {q.error.includes("404")
          ? "The explorer is built by the nightly sync and is not available yet."
          : q.error}
      </p>
    );
  }
  if (all.length === 0) {
    return (
      <p className="text-sm text-dim">
        No project data yet — aggregates are built by the nightly sync.
      </p>
    );
  }

  const activeDims: { dim: string; label: string; value: string }[] = [];
  if (f.habitat) activeDims.push({ dim: "habitat", label: "habitat", value: f.habitat });
  if (f.institution) activeDims.push({ dim: "institution", label: "institution", value: f.institution });
  if (f.state) activeDims.push({ dim: "state", label: "state", value: f.state });
  if (f.keyword) activeDims.push({ dim: "keyword", label: "keyword", value: f.keyword });
  if (f.monthFrom || f.monthTo) {
    const single = f.monthFrom && f.monthFrom === f.monthTo;
    activeDims.push({
      dim: "month-range",
      label: single ? "month" : "months",
      value: single
        ? f.monthFrom!
        : `${f.monthFrom ?? "start"}..${f.monthTo ?? "now"}`,
    });
  }

  const scatterData = filtered.slice(0, 800);
  // Treemap labels/clicks read the `name` field; DimRow carries `key`.
  const treemapData = habitatRows.map((r) => ({ ...r, name: r.key }));

  return (
    <div className="space-y-4">
      <div className="card flex flex-wrap items-center gap-2 p-3">
        <span className="text-sm font-semibold">Project explorer</span>
        {activeDims.map(({ dim, label, value }) => (
          <button key={dim} type="button" className="btn btn-accent text-xs"
            title={`Clear the ${label} filter`}
            onClick={() => {
              if (dim === "month-range") setF(clearMonth);
              else toggle(dim as FilterDim, value);
            }}>
            {label}: {value} ×
          </button>
        ))}
        {activeDims.length > 0 && (
          <button type="button" className="btn text-xs"
            onClick={() => setF(EMPTY_FILTERS)}>
            Reset
          </button>
        )}
        <span className="ml-auto text-xs text-dim" role="status">
          Showing {fTotals.projects.toLocaleString()} of {totals.projects.toLocaleString()}{" "}
          projects · {fTotals.runs.toLocaleString()} runs ·{" "}
          {(fTotals.bytes / 1e12).toLocaleString(undefined, { maximumFractionDigits: 2 })} Tb
        </span>
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <ChartPanel title="Habitats (ENVO)" hint="click a tile to filter">
          <ResponsiveContainer width="100%" height={300}>
            <Treemap data={treemapData} dataKey="runs" stroke="var(--surface)"
              isAnimationActive={false}
              onClick={(d: unknown) => {
                const k = clickKey(d);
                if (k) toggle("habitat", k);
              }}>
            </Treemap>
          </ResponsiveContainer>
        </ChartPanel>
        <ChartPanel title="Institutions" hint="click a bar to filter">
          <ResponsiveContainer width="100%" height={300}>
            <BarChart data={institutionRows} layout="vertical"
              margin={{ left: 8, right: 8 }}>
              <CartesianGrid {...GRID} horizontal={false} />
              <XAxis type="number" stroke="var(--border)" tick={TICK} />
              <YAxis type="category" dataKey="key" width={170}
                tick={{ fontSize: 10, fill: "var(--text-dim)" }}
                tickFormatter={(v: string) =>
                  v.length > 26 ? `${v.slice(0, 26)}…` : v} />
              <Tooltip contentStyle={TOOLTIP_STYLE} />
              <Bar dataKey="runs" name="runs" isAnimationActive={false}
                cursor="pointer"
                onClick={(d: unknown) => {
                  const k = clickKey(d);
                  if (k) toggle("institution", k);
                }}>
                {institutionRows.map((r) => (
                  <Cell key={r.key}
                    fill={r.key === f.institution ? "var(--accent)" : DIM_FILL} />
                ))}
              </Bar>
            </BarChart>
          </ResponsiveContainer>
        </ChartPanel>
      </div>

      <ChartPanel title={timeAxis === "sampling"
          ? "Timeline — runs per collection year"
          : "Timeline — runs per study month"}
        hint={timeAxis === "sampling"
          ? "sampling-time lens" : "click a month to filter"}
        full>
        <div className="mb-2 flex flex-wrap items-center gap-2">
          <button type="button"
            className={`btn text-[11px] ${timeAxis === "publication" ? "btn-accent" : ""}`}
            onClick={() => setTimeAxis("publication")}>
            Publication time
          </button>
          <button type="button"
            className={`btn text-[11px] ${timeAxis === "sampling" ? "btn-accent" : ""}`}
            onClick={() => setTimeAxis("sampling")}>
            Sampling time
          </button>
        </div>
        {timeAxis === "sampling" ? (
          cyQ.data && cyQ.data.years.length > 0 ? (
            <>
              <ResponsiveContainer width="100%" height={240}>
                <BarChart data={cyQ.data.years} margin={{ left: 8, right: 8 }}>
                  <CartesianGrid {...GRID} vertical={false} />
                  <XAxis dataKey="year" stroke="var(--border)" tick={TICK}
                    interval={Math.max(0, Math.ceil(cyQ.data.years.length / 14) - 1)} />
                  <YAxis stroke="var(--border)" tick={TICK} />
                  <Tooltip contentStyle={TOOLTIP_STYLE} />
                  <Bar dataKey="runs" name="runs" fill="var(--accent)"
                    isAnimationActive={false} />
                </BarChart>
              </ResponsiveContainer>
              <p className="mt-2 text-[11px] text-dim">
                Sampling lens — runs by sample collection year (ENA free-text
                dates; {cyQ.data.unparsed_runs.toLocaleString()} runs with
                unparseable dates are counted, never dropped). Cross-filters
                still apply to publication time.
              </p>
            </>
          ) : (
            <p className="text-sm text-dim">
              {cyQ.error
                ? "Collection-year data not built yet — the nightly sync builds it."
                : "Loading…"}
            </p>
          )
        ) : md && timelineData ? (
          <>
            <div className="mb-2 flex flex-wrap items-center gap-2">
              <button type="button"
                className={`btn text-[11px] ${timelineView === "habitats" ? "btn-accent" : ""}`}
                onClick={() => setTimelineView("habitats")}>
                Habitats
              </button>
              <button type="button"
                className={`btn text-[11px] ${timelineView === "institutions" ? "btn-accent" : ""}`}
                onClick={() => setTimelineView("institutions")}>
                Institutions
              </button>
              <span className="ml-auto flex items-center gap-1 text-[11px] text-dim">
                range:
                <select className="input py-0.5 text-[11px]"
                  aria-label="Range from month"
                  value={f.monthFrom ?? ""}
                  onChange={(e) => setRange(e.target.value, f.monthTo ?? "")}>
                  <option value="">any</option>
                  {md.months.map((m) => <option key={m} value={m}>{m}</option>)}
                </select>
                to
                <select className="input py-0.5 text-[11px]"
                  aria-label="Range to month"
                  value={f.monthTo ?? ""}
                  onChange={(e) => setRange(f.monthFrom ?? "", e.target.value)}>
                  <option value="">any</option>
                  {md.months.map((m) => <option key={m} value={m}>{m}</option>)}
                </select>
              </span>
            </div>
            <ResponsiveContainer width="100%" height={240}>
              <AreaChart data={timelineData.data} margin={{ left: 8, right: 8 }}
                onClick={(st: unknown) => {
                  const s = st as { activeLabel?: string | number } | undefined;
                  const m = s?.activeLabel != null ? String(s.activeLabel) : null;
                  if (m) toggleMonthValue(m);
                }}>
                <CartesianGrid {...GRID} vertical={false} />
                <XAxis dataKey="month" stroke="var(--border)" tick={TICK}
                  interval={Math.max(0, Math.ceil(timelineData.data.length / 14) - 1)} />
                <YAxis stroke="var(--border)" tick={TICK} />
                <Tooltip contentStyle={TOOLTIP_STYLE} />
                {(f.monthFrom || f.monthTo) && (
                  <ReferenceArea
                    x1={f.monthFrom ?? timelineData.data[0].month}
                    x2={f.monthTo ?? timelineData.data[timelineData.data.length - 1].month}
                    fill="var(--accent)" fillOpacity={0.08}
                    stroke="var(--accent)" strokeOpacity={0.4} />
                )}
                {timelineData.top.map((k, i) => (
                  <Area key={k} type="monotone" dataKey={k} stackId="1"
                    stroke={AREA_COLORS[i % AREA_COLORS.length]}
                    fill={AREA_COLORS[i % AREA_COLORS.length]}
                    fillOpacity={0.45} isAnimationActive={false} />
                ))}
              </AreaChart>
            </ResponsiveContainer>
            <div className="mt-2 flex flex-wrap gap-3 text-[11px]">
              {timelineData.top.map((k, i) => (
                <span key={k} className="flex items-center gap-1">
                  <span aria-hidden
                    className="inline-block h-2 w-2 rounded-sm"
                    style={{ background: AREA_COLORS[i % AREA_COLORS.length] }} />
                  {k}
                </span>
              ))}
            </div>
          </>
        ) : (
          <ResponsiveContainer width="100%" height={220}>
            <BarChart data={monthRows} margin={{ left: 8, right: 8 }}>
              <CartesianGrid {...GRID} vertical={false} />
              <XAxis dataKey="key" stroke="var(--border)" tick={TICK}
                interval={Math.max(0, Math.ceil(monthRows.length / 14) - 1)} />
              <YAxis stroke="var(--border)" tick={TICK} />
              <Tooltip contentStyle={TOOLTIP_STYLE} />
              <Bar dataKey="runs" name="runs" isAnimationActive={false}
                cursor="pointer"
                onClick={(d: unknown) => {
                  const k = clickKey(d);
                  if (k) toggleMonthValue(k);
                }}>
                {monthRows.map((r) => (
                  <Cell key={r.key}
                    fill={f.monthFrom && r.key >= f.monthFrom &&
                      (!f.monthTo || r.key <= f.monthTo)
                      ? "var(--accent)" : DIM_FILL} />
                ))}
              </Bar>
            </BarChart>
          </ResponsiveContainer>
        )}
        {timeAxis === "publication" && unknownMonthRuns > 0 && (
          <p className="mt-1 text-[10px] text-dim">
            + {unknownMonthRuns.toLocaleString()} runs from projects with no
            study date (excluded from the timeline, included in totals).
          </p>
        )}
      </ChartPanel>

      <div className="grid gap-4 lg:grid-cols-3">
        <ChartPanel title="Curation state" hint="click a slice to filter">
          <ResponsiveContainer width="100%" height={180}>
            <PieChart>
              <Pie data={stateRows} dataKey="runs" nameKey="key"
                outerRadius={80} stroke="var(--surface)"
                isAnimationActive={false}
                onClick={(d: unknown) => {
                  const k = clickKey(d);
                  if (k) toggle("state", k);
                }}>
                {stateRows.map((r) => (
                  <Cell key={r.key}
                    fill={STATE_COLORS[r.key] ?? "var(--text-dim)"}
                    stroke={r.key === f.state ? "var(--accent)" : "var(--surface)"}
                    strokeWidth={r.key === f.state ? 3 : 1} />
                ))}
              </Pie>
              <Tooltip contentStyle={TOOLTIP_STYLE} />
            </PieChart>
          </ResponsiveContainer>
          <ul className="mt-2 space-y-1 text-xs">
            {stateRows.map((r) => (
              <li key={r.key} className="flex items-center gap-2">
                <span aria-hidden className="inline-block h-2 w-2 rounded-full"
                  style={{ background: STATE_COLORS[r.key] ?? "var(--text-dim)" }} />
                <span>{r.key}</span>
                <span className="ml-auto text-dim">
                  {r.runs.toLocaleString()} runs · {r.projects} projects
                </span>
              </li>
            ))}
          </ul>
        </ChartPanel>
        <ChartPanel title="Taxon keywords" hint="click a chip to filter">
          <div className="flex flex-wrap gap-1">
            {keywordRows.map((r) => (
              <button key={r.key} type="button"
                className={`btn text-[11px] ${r.key === f.keyword ? "btn-accent" : ""}`}
                title={`${r.runs.toLocaleString()} runs · ${r.projects} projects`}
                onClick={() => toggle("keyword", r.key)}>
                {r.key} <span className="text-dim">({r.runs.toLocaleString()})</span>
              </button>
            ))}
          </div>
        </ChartPanel>
        <ChartPanel title="Projects (runs × samples)"
          hint="one dot per project, coloured by state">
          <ResponsiveContainer width="100%" height={260}>
            <ScatterChart margin={{ left: 8, right: 8, bottom: 4 }}>
              <CartesianGrid {...GRID} />
              <XAxis type="number" dataKey="runs" name="runs" stroke="var(--border)"
                tick={TICK} />
              <YAxis type="number" dataKey="samples" name="samples"
                stroke="var(--border)" tick={TICK} width={36} />
              <Tooltip content={<ProjectTooltip />} />
              <Scatter data={scatterData} isAnimationActive={false}>
                {scatterData.map((p) => (
                  <Cell key={p.accession}
                    fill={STATE_COLORS[p.state] ?? "var(--text-dim)"}
                    fillOpacity={0.75} />
                ))}
              </Scatter>
            </ScatterChart>
          </ResponsiveContainer>
        </ChartPanel>
      </div>

      <ExplorerProjects projects={filtered} />

      {sankey.links.length > 0 && (
        <details className="card p-3">
          <summary className="cursor-pointer text-sm font-semibold text-dim">
            Institution → habitat flows (Sankey)
          </summary>
          <div className="mt-3">
            <ResponsiveContainer width="100%" height={360}>
              <Sankey data={sankey} node={{ fill: "var(--accent)" }}
                link={{ stroke: "var(--border)", strokeOpacity: 0.5 }}
                margin={{ top: 8, right: 120, bottom: 8, left: 8 }}>
                <Tooltip contentStyle={TOOLTIP_STYLE} />
              </Sankey>
            </ResponsiveContainer>
          </div>
        </details>
      )}

      <p className="text-[10px] text-dim">
        All views slice the same precomputed aggregate
        (institution-projects.json, refreshed nightly) — clicks filter
        instantly, no server round-trips.{" "}
        <Link className="link" href="/institution">
          Institution leaderboard →
        </Link>
      </p>
    </div>
  );
}