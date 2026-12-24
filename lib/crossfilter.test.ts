import { describe, expect, it } from "vitest";

import {
  UNLIMITED, aggregateDimension, applyFilters, clearMonth, EMPTY_FILTERS,
  flattenProjects, projectMonth, setMonthRange, sliceTotals, toggleFilter,
  toggleMonth,
  type CrossFilterState, type FactProject,
} from "./crossfilter";
import type { InstitutionProjectsAgg } from "./api";

function fp(over: Partial<FactProject> = {}): FactProject {
  return {
    accession: "PRJX", title: "T", runs: 10, samples: 2, bytes: 100,
    state: "curated", first_date: "2023-05-11", last_date: "2024-01-02",
    keywords: ["Escherichia", "Enterobacteriaceae"], environments: ["coral reef"],
    organisms: [], institution: "KAUST", ...over,
  };
}

const ip: InstitutionProjectsAgg = {
  "KAUST": {
    runs: 30, projects_count: 2,
    projects: [
      { accession: "PRJ1", title: "A", runs: 20, samples: 4, bytes: 200,
        state: "curated", first_date: "2023-05-11", last_date: null,
        keywords: ["coral"], environments: ["coral reef", "seawater"],
        organisms: [] },
      { accession: "PRJ2", title: null, runs: 10, samples: 1, bytes: 50,
        state: "predicted", first_date: null, last_date: null,
        keywords: [], environments: [], organisms: [] },
    ],
  },
  "KAIMRC": {
    runs: 5, projects_count: 1,
    projects: [
      { accession: "PRJ3", title: "B", runs: 5, samples: 1, bytes: 10,
        state: "unmapped", first_date: "2024-07-01", last_date: null,
        keywords: ["Staphylococcus"], environments: ["soil"], organisms: [] },
    ],
  },
};

describe("flattenProjects", () => {
  it("attaches the canonical institution to every project", () => {
    const flat = flattenProjects(ip);
    expect(flat).toHaveLength(3);
    expect(flat[0].institution).toBe("KAUST");
    expect(flat[2].institution).toBe("KAIMRC");
  });
  it("degrades to [] without the aggregate", () => {
    expect(flattenProjects(null)).toEqual([]);
  });
});

describe("toggleFilter", () => {
  it("sets then clears on repeat click; replaces on a new value", () => {
    let f = toggleFilter(EMPTY_FILTERS, "habitat", "coral reef");
    expect(f.habitat).toBe("coral reef");
    f = toggleFilter(f, "habitat", "coral reef");
    expect(f.habitat).toBeNull();
    f = toggleFilter(f, "habitat", "soil");
    f = toggleFilter(f, "state", "curated");
    expect(f).toMatchObject({ habitat: "soil", state: "curated" });
  });
});

describe("applyFilters", () => {
  const flat = flattenProjects(ip);
  it("matches habitat membership", () => {
    const f: CrossFilterState = { ...EMPTY_FILTERS, habitat: "coral reef" };
    expect(applyFilters(flat, f).map((p) => p.accession)).toEqual(["PRJ1"]);
  });
  it("ANDs multiple dimensions", () => {
    const f: CrossFilterState = {
      ...EMPTY_FILTERS, habitat: "coral reef", state: "predicted",
    };
    expect(applyFilters(flat, f)).toHaveLength(0);
    const f2: CrossFilterState = { ...f, state: "curated" };
    expect(applyFilters(flat, f2).map((p) => p.accession)).toEqual(["PRJ1"]);
  });
  it("month range filter excludes null first_date projects", () => {
    const f: CrossFilterState = {
      ...EMPTY_FILTERS, monthFrom: "2024-07", monthTo: "2024-07",
    };
    expect(applyFilters(flat, f).map((p) => p.accession)).toEqual(["PRJ3"]);
  });
  it("month range is inclusive on both ends", () => {
    const f: CrossFilterState = {
      ...EMPTY_FILTERS, monthFrom: "2023-05", monthTo: "2024-07",
    };
    expect(applyFilters(flat, f).map((p) => p.accession).sort())
      .toEqual(["PRJ1", "PRJ3"]);
  });
  it("keyword filter is case-insensitive", () => {
    const f: CrossFilterState = { ...EMPTY_FILTERS, keyword: "escherichia" };
    expect(applyFilters([fp()], f).map((p) => p.accession)).toEqual(["PRJX"]);
  });
  it("except skips one dimension (cross-filter rollups)", () => {
    const f: CrossFilterState = { ...EMPTY_FILTERS, habitat: "coral reef" };
    const rows = applyFilters(flat, f, "habitat");
    // habitat filter ignored: all three projects remain visible to the
    // habitat view itself
    expect(rows).toHaveLength(3);
  });
});

describe("aggregateDimension", () => {
  const flat = flattenProjects(ip);
  it("counts a project once per habitat term it belongs to", () => {
    const rows = aggregateDimension(flat, "habitat");
    const coral = rows.find((r) => r.key === "coral reef")!;
    expect(coral.runs).toBe(20);
    const sea = rows.find((r) => r.key === "seawater")!;
    expect(sea.runs).toBe(20); // same project counted in both terms
    expect(rows.find((r) => r.key === "soil")!.runs).toBe(5);
  });
  it("buckets null months under UNLIMITED", () => {
    const rows = aggregateDimension(flat, "month");
    const unknown = rows.find((r) => r.key === UNLIMITED)!;
    expect(unknown.runs).toBe(10); // PRJ2 only
    expect(rows.find((r) => r.key === "2023-05")!.runs).toBe(20);
    expect(rows.find((r) => r.key === "2024-07")!.runs).toBe(5);
  });
  it("aggregates states and institutions", () => {
    const states = aggregateDimension(flat, "state");
    expect(states.find((r) => r.key === "curated")!.runs).toBe(20);
    const insts = aggregateDimension(flat, "institution");
    expect(insts[0].key).toBe("KAUST");
    expect(insts[0].runs).toBe(30);
  });
  it("sorts by runs desc", () => {
    const rows = aggregateDimension(flat, "keyword");
    expect(rows[0].runs).toBeGreaterThanOrEqual(rows[rows.length - 1].runs);
  });
});

describe("month helpers", () => {
  it("toggleMonth sets a single-month range; a repeat click clears it", () => {
    let f = toggleMonth(EMPTY_FILTERS, "2024-06");
    expect(f).toMatchObject({ monthFrom: "2024-06", monthTo: "2024-06" });
    f = toggleMonth(f, "2024-06");
    expect(f.monthFrom).toBeNull();
    expect(f.monthTo).toBeNull();
  });
  it("setMonthRange widens; both ends empty clears", () => {
    let f = setMonthRange(EMPTY_FILTERS, "2024-01", "2024-08");
    expect(f).toMatchObject({ monthFrom: "2024-01", monthTo: "2024-08" });
    f = setMonthRange(f, null, null);
    expect(f.monthFrom).toBeNull();
    expect(f.monthTo).toBeNull();
  });
  it("clearMonth empties both ends", () => {
    const f = clearMonth(toggleMonth(EMPTY_FILTERS, "2024-06"));
    expect(f.monthFrom).toBeNull();
    expect(f.monthTo).toBeNull();
  });
});

describe("projectMonth / sliceTotals", () => {
  it("derives YYYY-MM from first_date, null-safe", () => {
    expect(projectMonth(fp())).toBe("2023-05");
    expect(projectMonth(fp({ first_date: null }))).toBeNull();
  });
  it("sums the slice honestly", () => {
    const t = sliceTotals(flattenProjects(ip));
    expect(t).toEqual({ projects: 3, runs: 35, samples: 6, bytes: 260 });
  });
});