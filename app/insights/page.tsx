"use client";

import type { ReactNode } from "react";

import { V2PieChart, V2TopBarChart, V2TrendChart } from "@/components/Charts";
import { CrossFilterExplorer } from "@/components/CrossFilterExplorer";
import { StatCard } from "@/components/StatCard";
import { generateInsights, type Insight } from "@/lib/insights";
import type {
  ByEnvironmentAgg, InstitutionAgg, InstitutionProjectsAgg,
  PublicationsAgg, V2MonthPoint, V2StatsSummary, V2TopRow,
} from "@/lib/api";
import { useQuery, type QueryState } from "@/lib/useQuery";
import Link from "next/link";

// R2 aggregates are only uploaded after the first successful nightly sync;
// until then the endpoints 404. Treat "not built yet" as an empty state,
// not an error.
const EMPTY_NOTE = "No data yet — aggregates are built by the nightly sync.";

function ChartCard<T>({ query, title, children }: {
  query: QueryState<T>;
  title: string;
  children: (data: T) => ReactNode;
}) {
  let body: ReactNode;
  if (query.loading) {
    body = <p className="p-4">Loading…</p>;
  } else if (query.error) {
    body = query.error.includes("404")
      ? <p className="p-4 text-[var(--text-dim)]">{EMPTY_NOTE}</p>
      : <p className="text-danger p-4">{query.error}</p>;
  } else if (Array.isArray(query.data) && query.data.length === 0) {
    body = <p className="p-4 text-[var(--text-dim)]">{EMPTY_NOTE}</p>;
  } else if (query.data) {
    body = children(query.data);
  }
  return (
    <div className="card">
      <h3 className="mb-2 font-semibold">{title}</h3>
      {body}
    </div>
  );
}

// Generated insight cards: every statement is computed from the aggregates
// at render time (lib/insights.ts) — no hardcoded narrative. As the nightly
// sync refreshes the R2 aggregates, the insights change with the data.
function InsightCards({ insights }: { insights: Insight[] }) {
  if (insights.length === 0) return null;
  return (
    <div className="space-y-3">
      <div>
        <h2 className="text-lg font-semibold">Generated insights</h2>
        <p className="text-xs text-dim">
          Computed from the current aggregates — refreshes with the nightly
          sync. Statements that lack their input data are omitted, never
          faked.
        </p>
      </div>
      <div className="rise-in grid gap-3 md:grid-cols-2">
        {insights.map((i) => (
          <div key={i.id} className="card p-3">
            <h3 className="text-sm font-semibold">{i.title}</h3>
            <p className="mt-1 text-sm text-dim">{i.text}</p>
            {i.link && (
              <Link className="link mt-2 inline-block text-xs" href={i.link.href}>
                {i.link.label} →
              </Link>
            )}
          </div>
        ))}
      </div>
    </div>
  );
}

export default function InsightsPage() {
  const summary = useQuery<V2StatsSummary>("/v2/stats/summary");
  const byMonth = useQuery<V2MonthPoint[]>("/v2/stats/by-month");
  const byCountry = useQuery<V2TopRow[]>("/v2/stats/by-country");
  const byOrganism = useQuery<V2TopRow[]>("/v2/stats/by-organism");
  const bySubmitter = useQuery<V2TopRow[]>("/v2/stats/by-submitter");
  const byPlatform = useQuery<V2TopRow[]>("/v2/stats/by-platform");
  const byStrategy = useQuery<V2TopRow[]>("/v2/stats/by-strategy");
  const institutions = useQuery<InstitutionAgg[]>("/v2/stats/institutions");
  const institutionProjects =
    useQuery<InstitutionProjectsAgg>("/v2/stats/institution-projects");
  const byEnvironment = useQuery<ByEnvironmentAgg>("/v2/stats/by-environment");
  const publications = useQuery<PublicationsAgg>("/v2/stats/publications");

  const insights = generateInsights({
    summary: summary.data,
    byMonth: byMonth.data,
    bySubmitter: bySubmitter.data,
    byOrganism: byOrganism.data,
    byPlatform: byPlatform.data,
    byStrategy: byStrategy.data,
    institutions: institutions.data,
    institutionProjects: institutionProjects.data,
    byEnvironment: byEnvironment.data,
  });

  return (
    <div className="space-y-6">
      <h1 className="text-2xl font-bold">Insights</h1>

      <CrossFilterExplorer />

      {publications.data && publications.data.accessions > 0 && (
        <p className="text-sm text-[var(--text-dim)]">
          Publications: {publications.data.linked}/{publications.data.accessions} projects
          linked to papers · {publications.data.papers_total.toLocaleString()} papers ·{" "}
          {publications.data.citations_total.toLocaleString()} citations total
          {publications.data.generated_at
            ? ` · updated ${publications.data.generated_at.slice(0, 10)}`
            : ""}
        </p>
      )}

      <details className="card p-4">
        <summary className="cursor-pointer font-semibold text-dim">
          Auto-insights &amp; classic charts
        </summary>
        <div className="mt-4 space-y-6">
          <InsightCards insights={insights} />

          <ChartCard query={summary} title="Overview">
            {(s) => (
              // summary.json can be `{}` before the first sync — fall back to 0s.
              <div className="grid grid-cols-2 gap-4 md:grid-cols-4">
                <StatCard label="Runs" value={(s.runs ?? 0).toLocaleString()} />
                <StatCard label="Studies" value={(s.studies ?? 0).toLocaleString()} />
                <StatCard label="Samples" value={(s.samples ?? 0).toLocaleString()} />
                <StatCard
                  label="Total size (Gb)"
                  value={((s.bytes ?? 0) / 1e9).toLocaleString(undefined, { maximumFractionDigits: 1 })}
                />
              </div>
            )}
          </ChartCard>

          <ChartCard query={byMonth} title={"Runs & bytes per month"}>
            {(rows) => <V2TrendChart data={rows} />}
          </ChartCard>

          <div className="grid gap-4 lg:grid-cols-2">
            <ChartCard query={byCountry} title="Top 20 countries">
              {(rows) => <V2TopBarChart data={rows} title="" />}
            </ChartCard>
            <ChartCard query={bySubmitter} title="Top 20 submitters">
              {(rows) => <V2TopBarChart data={rows} title="" />}
            </ChartCard>
            <ChartCard query={byOrganism} title="Top 20 organisms">
              {(rows) => <V2TopBarChart data={rows} title="" />}
            </ChartCard>
            <ChartCard query={byPlatform} title="Platforms">
              {(rows) => <V2PieChart data={rows} title="" />}
            </ChartCard>
            <ChartCard query={byStrategy} title="Library strategies">
              {(rows) => <V2PieChart data={rows} title="" />}
            </ChartCard>
          </div>
        </div>
      </details>
    </div>
  );
}
