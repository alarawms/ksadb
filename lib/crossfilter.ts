// Cross-filter state machine for the Insights explorer. Pure functions over
// the precomputed institution-projects fact table — the UI holds ONE filter
// state and every view re-aggregates from it. No network, no D1, no React:
// everything here is testable in isolation.
//
// Cross-filter convention: each view aggregates over all filters EXCEPT its
// own dimension (applyFilters with `except`), so a view never hides its own
// selection; clicking the selected value again clears it (toggleFilter).

import type { InstitutionProject, InstitutionProjectsAgg } from "./api";

/** A project row with the institution canonical attached (fact-table grain). */
export interface FactProject extends InstitutionProject {
  institution: string;
}

export interface CrossFilterState {
  habitat: string | null;
  institution: string | null;
  state: string | null;
  keyword: string | null;
  // Month range (inclusive, "YYYY-MM") from first_date. A single month =
  // from === to (what a timeline click sets); a widened range comes from
  // the timeline's from/to selects. Null-month projects are excluded when
  // a range is active — they cannot be placed on the timeline.
  monthFrom: string | null;
  monthTo: string | null;
}

export const EMPTY_FILTERS: CrossFilterState = {
  habitat: null, institution: null, state: null, keyword: null,
  monthFrom: null, monthTo: null,
};

export type FilterDim = "habitat" | "institution" | "state" | "keyword";

export const UNLIMITED = "__unknown__"; // month bucket for null first_date

/** Toggle semantics: clicking the same value again clears the dimension. */
export function toggleFilter(
  cur: CrossFilterState, dim: FilterDim, value: string,
): CrossFilterState {
  return { ...cur, [dim]: cur[dim] === value ? null : value };
}

/** Timeline click: single-month range; a repeat click on the same month clears. */
export function toggleMonth(
  cur: CrossFilterState, month: string,
): CrossFilterState {
  const same = cur.monthFrom === month && cur.monthTo === month;
  return same
    ? { ...cur, monthFrom: null, monthTo: null }
    : { ...cur, monthFrom: month, monthTo: month };
}

/** Widen/narrow the month range (from/to selects). Both ends empty clears. */
export function setMonthRange(
  cur: CrossFilterState, from: string | null, to: string | null,
): CrossFilterState {
  if (!from && !to) {
    return { ...cur, monthFrom: null, monthTo: null };
  }
  return { ...cur, monthFrom: from, monthTo: to };
}

export function clearMonth(cur: CrossFilterState): CrossFilterState {
  return { ...cur, monthFrom: null, monthTo: null };
}

/** Flatten the per-institution aggregate into one fact table. */
export function flattenProjects(
  ip: InstitutionProjectsAgg | null | undefined,
): FactProject[] {
  if (!ip) return [];
  const out: FactProject[] = [];
  for (const [canon, entry] of Object.entries(ip)) {
    for (const p of entry.projects || []) {
      out.push({ ...p, institution: canon });
    }
  }
  return out;
}

export function projectMonth(p: FactProject): string | null {
  return p.first_date ? p.first_date.slice(0, 7) : null;
}

function matches(p: FactProject, f: CrossFilterState): boolean {
  if (f.habitat && !p.environments.includes(f.habitat)) return false;
  if (f.institution && p.institution !== f.institution) return false;
  if (f.state && p.state !== f.state) return false;
  if (f.keyword &&
      !p.keywords.some((k) => k.toLowerCase() === f.keyword!.toLowerCase())) {
    return false;
  }
  if (f.monthFrom || f.monthTo) {
    const m = projectMonth(p);
    if (!m) return false;
    if (f.monthFrom && m < f.monthFrom) return false;
    if (f.monthTo && m > f.monthTo) return false;
  }
  return true;
}

/** AND across dimensions. `except` skips one dimension (cross-filter
 * rollups: a view sees the selection it owns); "month" clears both range
 * ends. */
export function applyFilters(
  projects: FactProject[], f: CrossFilterState,
  except?: FilterDim | "month" | null,
): FactProject[] {
  let eff = f;
  if (except === "month") {
    eff = { ...f, monthFrom: null, monthTo: null };
  } else if (except) {
    eff = { ...f, [except]: null } as CrossFilterState;
  }
  return projects.filter((p) => matches(p, eff));
}

export interface DimRow {
  key: string;
  runs: number;
  projects: number;
}

/** Runs + project counts per key for one dimension, sorted by runs desc.
 * Habitats count once per project-term (a project in two habitats appears
 * in both). Null months land in UNLIMITED. */
export function aggregateDimension(
  projects: FactProject[],
  dim: "habitat" | "institution" | "state" | "keyword" | "month",
): DimRow[] {
  const map = new Map<string, { runs: number; projects: number }>();
  const bump = (key: string, runs: number) => {
    const cur = map.get(key) ?? { runs: 0, projects: 0 };
    cur.runs += runs;
    cur.projects += 1;
    map.set(key, cur);
  };
  for (const p of projects) {
    if (dim === "habitat") {
      for (const e of p.environments) bump(e, p.runs);
    } else if (dim === "institution") {
      bump(p.institution, p.runs);
    } else if (dim === "state") {
      bump(p.state, p.runs);
    } else if (dim === "keyword") {
      for (const k of p.keywords) bump(k, p.runs);
    } else if (dim === "month") {
      bump(projectMonth(p) ?? UNLIMITED, p.runs);
    }
  }
  return [...map.entries()]
    .map(([key, v]) => ({ key, runs: v.runs, projects: v.projects }))
    .sort((a, b) => b.runs - a.runs);
}

export interface SliceTotals {
  projects: number;
  runs: number;
  samples: number;
  bytes: number;
}

export function sliceTotals(projects: FactProject[]): SliceTotals {
  return projects.reduce(
    (acc, p) => ({
      projects: acc.projects + 1,
      runs: acc.runs + p.runs,
      samples: acc.samples + p.samples,
      bytes: acc.bytes + p.bytes,
    }),
    { projects: 0, runs: 0, samples: 0, bytes: 0 },
  );
}