// Insight generator: ranked, data-driven statements computed from the
// precomputed R2 aggregates. Pure functions — every number comes from the
// inputs at call time, so the narrative updates automatically as the nightly
// sync refreshes the aggregates. Missing inputs simply produce fewer
// insights (an absent aggregate never blocks the page).
//
// Conventions (P3): every statement carries its own numbers and units; no
// colour-only meaning; honest about partial data ("month in progress").

import type {
  ByEnvironmentAgg, InstitutionAgg, InstitutionProjectsAgg,
  V2MonthPoint, V2StatsSummary, V2TopRow,
} from "./api";

export interface Insight {
  id: string;
  title: string;
  text: string;
  link?: { href: string; label: string };
}

export interface InsightInputs {
  summary?: V2StatsSummary | null;
  byMonth?: V2MonthPoint[] | null;
  bySubmitter?: V2TopRow[] | null;
  byOrganism?: V2TopRow[] | null;
  byPlatform?: V2TopRow[] | null;
  byStrategy?: V2TopRow[] | null;
  institutions?: InstitutionAgg[] | null;
  institutionProjects?: InstitutionProjectsAgg | null;
  byEnvironment?: ByEnvironmentAgg | null;
}

const fmt = (n: number) =>
  n.toLocaleString(undefined, { maximumFractionDigits: 0 });

const pct = (n: number, total: number) =>
  total > 0 ? Math.round((1000 * n) / total) / 10 : 0;

const sumRuns = (rows: { runs: number }[]) =>
  rows.reduce((s, r) => s + (r.runs || 0), 0);

export function momentumInsight(
  months: V2MonthPoint[] | null | undefined,
  summary?: V2StatsSummary | null,
): Insight | null {
  if (!months || months.length < 2) return null;
  const sorted = [...months].sort((a, b) => a.month.localeCompare(b.month));
  const last = sorted[sorted.length - 1];
  const prev = sorted[sorted.length - 2];
  const asOfMonth = summary?.date_max
    ? String(summary.date_max).slice(0, 7) : null;
  const inProgress = asOfMonth != null && last.month === asOfMonth;
  const delta = prev.runs > 0
    ? Math.round(((last.runs - prev.runs) / prev.runs) * 100) : null;
  const peak = sorted.reduce((a, b) => (b.runs > a.runs ? b : a));
  const dir = delta == null ? "held" : delta > 0 ? "grew" : delta < 0 ? "fell" : "held";
  const deltaText = delta == null ? "" :
    ` ${dir} ${delta > 0 ? "+" : ""}${delta}%`;
  return {
    id: "momentum",
    title: "Submission momentum",
    text:
      `Run submissions${deltaText} in ${last.month}${inProgress ? " (month in progress)" : ""}: ` +
      `${fmt(prev.runs)} → ${fmt(last.runs)} runs. Peak month: ${peak.month} (${fmt(peak.runs)} runs).`,
  };
}

export function concentrationInsight(
  rows: V2TopRow[] | null | undefined,
): Insight | null {
  if (!rows || rows.length < 5) return null;
  const total = sumRuns(rows);
  const top5 = sumRuns(rows.slice(0, 5));
  if (total <= 0) return null;
  return {
    id: "concentration",
    title: "Concentration of contributions",
    text:
      `The top 5 submitting groups contribute ${pct(top5, total)}% of the listed runs ` +
      `(${fmt(top5)} of ${fmt(total)}); the largest is ${rows[0].name} (${fmt(rows[0].runs)} runs).`,
    link: { href: "/institution", label: "Institution leaderboard" },
  };
}

export function saudiIntlInsight(
  rows: InstitutionAgg[] | null | undefined,
): Insight | null {
  if (!rows || rows.length === 0) return null;
  const saudi = rows.filter((r) => r.is_saudi);
  const total = sumRuns(rows);
  const saudiRuns = sumRuns(saudi);
  const intl = rows.filter((r) => !r.is_saudi).sort((a, b) => b.runs - a.runs)[0];
  return {
    id: "saudi-intl",
    title: "Saudi vs international submission base",
    text:
      `${saudi.length} of ${rows.length} leaderboard institutions are Saudi-based, ` +
      `contributing ${pct(saudiRuns, total)}% of the listed runs.` +
      (intl ? ` Largest international contributor: ${intl.name} (${fmt(intl.runs)} runs).` : ""),
    link: { href: "/institution", label: "View institutions" },
  };
}

export function environmentInsight(
  env: ByEnvironmentAgg | null | undefined,
): Insight | null {
  if (!env?.coverage || !env.environments || env.environments.length === 0) {
    return null;
  }
  const c = env.coverage;
  const top = env.environments[0];
  const ambiguous = (c.ambiguous || 0) + (c.unmapped || 0);
  return {
    id: "environment",
    title: "Habitat profile (ENVO)",
    text:
      `${c.environment_pct}% of runs resolve to a named ENVO habitat — led by ` +
      `${top.label} (${top.pct}% · ${fmt(top.runs)} runs). ` +
      `${pct(c.organism_only || 0, c.total_runs)}% are organism-only strings with no ` +
      `habitat signal; ${pct(ambiguous, c.total_runs)}% ambiguous/unmapped.`,
  };
}

export function taxaInsight(
  rows: V2TopRow[] | null | undefined,
): Insight | null {
  if (!rows || rows.length === 0) return null;
  const top = rows.slice(0, 3);
  return {
    id: "taxa",
    title: "Taxonomic leaders",
    text:
      `Most-sequenced organisms: ` +
      top.map((r) => `${r.name} (${fmt(r.runs)})`).join(", ") + ".",
  };
}

export function scaleInsight(
  ip: InstitutionProjectsAgg | null | undefined,
): Insight | null {
  if (!ip) return null;
  let best: { canon: string; p: InstitutionProjectsAgg[string]["projects"][number] } | null = null;
  for (const [canon, entry] of Object.entries(ip)) {
    for (const p of entry.projects || []) {
      if (!best || p.runs > best.p.runs) best = { canon, p };
    }
  }
  if (!best) return null;
  return {
    id: "scale",
    title: "Scale leader",
    text:
      `Largest single project: "${best.p.title || best.p.accession}" ` +
      `(${best.p.accession}) — ${fmt(best.p.runs)} runs from ${best.canon}.`,
    link: { href: `/study?id=${encodeURIComponent(best.p.accession)}`, label: "Open project" },
  };
}

export function qualityInsight(
  rows: InstitutionAgg[] | null | undefined,
): Insight | null {
  if (!rows || rows.length === 0) return null;
  const curated = rows.filter((r) => r.state === "curated").length;
  const predicted = rows.filter((r) => r.state === "predicted").length;
  const unmapped = rows.length - curated - predicted;
  return {
    id: "quality",
    title: "Curation coverage",
    text:
      `Of ${rows.length} leaderboard institutions: ${curated} dictionary-validated ` +
      `(curated), ${predicted} LLM-predicted (review recommended), ${unmapped} unmapped.`,
    link: { href: "/institution", label: "Review institutions" },
  };
}

export function methodsInsight(
  platform: V2TopRow[] | null | undefined,
  strategy: V2TopRow[] | null | undefined,
): Insight | null {
  const parts: string[] = [];
  if (platform && platform.length > 0) {
    const total = sumRuns(platform);
    if (total > 0) {
      parts.push(`${platform[0].name} dominates sequencing (${pct(platform[0].runs, total)}% of runs)`);
    }
  }
  if (strategy && strategy.length > 0) {
    const total = sumRuns(strategy);
    if (total > 0) {
      parts.push(`${strategy[0].name} is the leading library strategy (${pct(strategy[0].runs, total)}%)`);
    }
  }
  if (parts.length === 0) return null;
  return { id: "methods", title: "Method mix", text: parts.join("; ") + "." };
}

/** Generate the ranked insight list from whatever aggregates are available. */
export function generateInsights(inputs: InsightInputs): Insight[] {
  const out: Insight[] = [];
  const push = (i: Insight | null) => { if (i) out.push(i); };
  push(momentumInsight(inputs.byMonth, inputs.summary));
  push(concentrationInsight(inputs.bySubmitter));
  push(saudiIntlInsight(inputs.institutions));
  push(environmentInsight(inputs.byEnvironment));
  push(scaleInsight(inputs.institutionProjects));
  push(taxaInsight(inputs.byOrganism));
  push(methodsInsight(inputs.byPlatform, inputs.byStrategy));
  push(qualityInsight(inputs.institutions));
  return out;
}