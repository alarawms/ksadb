import { describe, expect, it } from "vitest";

import {
  concentrationInsight, environmentInsight, generateInsights,
  momentumInsight, qualityInsight, saudiIntlInsight, scaleInsight,
  type InsightInputs,
} from "./insights";
import type {
  InstitutionAgg, InstitutionProjectsAgg, V2MonthPoint, V2StatsSummary,
  V2TopRow,
} from "./api";

const months: V2MonthPoint[] = [
  { month: "2026-09", runs: 80, bytes: 0 },
  { month: "2026-10", runs: 100, bytes: 0 },
  { month: "2026-11", runs: 150, bytes: 0 },
];
const summary: V2StatsSummary = {
  runs: 330, studies: 10, samples: 20, bytes: 0,
  date_min: "2026-09-01", date_max: "2026-11-20",
};

describe("momentumInsight", () => {
  it("computes the delta and flags the in-progress month", () => {
    const i = momentumInsight(months, summary);
    expect(i).not.toBeNull();
    // 100 -> 150 = +50%, and date_max month == last month => in progress
    expect(i!.text).toContain("+50%");
    expect(i!.text).toContain("month in progress");
    expect(i!.text).toContain("Peak month: 2026-11 (150 runs)");
  });

  it("returns null with fewer than two months", () => {
    expect(momentumInsight([{ month: "2026-11", runs: 1, bytes: 0 }], summary))
      .toBeNull();
    expect(momentumInsight(null, summary)).toBeNull();
  });

  it("does not flag in-progress when date_max is older than the last month", () => {
    const s = { ...summary, date_max: "2026-10-15" };
    const i = momentumInsight(months, s);
    expect(i!.text).not.toContain("in progress");
  });
});

describe("concentrationInsight", () => {
  const rows: V2TopRow[] = [
    { name: "A", runs: 500 }, { name: "B", runs: 300 }, { name: "C", runs: 100 },
    { name: "D", runs: 50 }, { name: "E", runs: 20 }, { name: "F", runs: 30 },
  ];
  it("computes the top-5 share", () => {
    const i = concentrationInsight(rows);
    expect(i!.text).toContain("97%"); // 970/1000
    expect(i!.text).toContain("A (500 runs)");
  });
  it("needs at least five rows", () => {
    expect(concentrationInsight(rows.slice(0, 3))).toBeNull();
  });
});

describe("saudiIntlInsight", () => {
  const rows: InstitutionAgg[] = [
    { name: "KAUST", runs: 800, studies: 5, total_bases: 0, state: "curated",
      is_saudi: true, is_institution: true, raw_variants: [] },
    { name: "Konstanz", runs: 200, studies: 3, total_bases: 0, state: "predicted",
      is_saudi: false, is_institution: true, raw_variants: [] },
  ];
  it("reports Saudi share and the largest international contributor", () => {
    const i = saudiIntlInsight(rows)!;
    expect(i.text).toContain("1 of 2");
    expect(i.text).toContain("80%"); // 800/1000
    expect(i.text).toContain("Konstanz (200 runs)");
  });
});

describe("environmentInsight", () => {
  it("reports the dominant habitat and honest coverage gaps", () => {
    const i = environmentInsight({
      coverage: { total_runs: 1000, environment: 460, organism_only: 400,
        ambiguous: 100, control: 10, unmapped: 30, environment_pct: 46 },
      environments: [
        { label: "coral reef", envo: "ENVO_00000150", runs: 105, pct: 10.5 },
        { label: "soil", envo: "ENVO_00001998", runs: 74, pct: 7.4 },
      ],
    })!;
    expect(i.text).toContain("46%");
    expect(i.text).toContain("coral reef (10.5% · 105 runs)");
    expect(i.text).toContain("40%"); // organism_only share
    expect(i.text).toContain("13%"); // ambiguous+unmapped share
  });
  it("returns null without habitats", () => {
    expect(environmentInsight(null)).toBeNull();
    expect(environmentInsight({ coverage: { total_runs: 0, environment: 0,
      organism_only: 0, ambiguous: 0, control: 0, unmapped: 0,
      environment_pct: 0 }, environments: [] })).toBeNull();
  });
});

describe("scaleInsight", () => {
  it("finds the largest project across institutions", () => {
    const ip: InstitutionProjectsAgg = {
      "KAUST": { runs: 300, projects_count: 2, projects: [
        { accession: "PRJ1", title: "Coral study", runs: 200, samples: 5,
          bytes: 0, state: "curated", first_date: null, last_date: null,
          keywords: [], environments: [], organisms: [] },
        { accession: "PRJ2", title: null, runs: 100, samples: 2, bytes: 0,
          state: "curated", first_date: null, last_date: null,
          keywords: [], environments: [], organisms: [] },
      ] },
      "KAIMRC": { runs: 50, projects_count: 1, projects: [
        { accession: "PRJ3", title: "Small", runs: 50, samples: 1, bytes: 0,
          state: "predicted", first_date: null, last_date: null,
          keywords: [], environments: [], organisms: [] },
      ] },
    };
    const i = scaleInsight(ip)!;
    expect(i.text).toContain("Coral study");
    expect(i.text).toContain("PRJ1");
    expect(i.text).toContain("200 runs");
    expect(i.text).toContain("KAUST");
    expect(i.link!.href).toBe("/study?id=PRJ1");
  });
  it("returns null without the aggregate", () => {
    expect(scaleInsight(null)).toBeNull();
  });
});

describe("qualityInsight", () => {
  it("counts curation states", () => {
    const rows: InstitutionAgg[] = [
      { name: "A", runs: 1, studies: 1, total_bases: 0, state: "curated",
        is_saudi: true, is_institution: true, raw_variants: [] },
      { name: "B", runs: 1, studies: 1, total_bases: 0, state: "predicted",
        is_saudi: false, is_institution: true, raw_variants: [] },
      { name: "C", runs: 1, studies: 1, total_bases: 0, state: "unmapped",
        is_saudi: false, is_institution: true, raw_variants: [] },
    ];
    const i = qualityInsight(rows)!;
    expect(i.text).toContain("1 dictionary-validated");
    expect(i.text).toContain("1 LLM-predicted");
    expect(i.text).toContain("1 unmapped");
  });
});

describe("generateInsights", () => {
  it("produces nothing from empty inputs", () => {
    expect(generateInsights({})).toEqual([]);
  });

  it("ranks momentum first and only includes what has data", () => {
    const inputs: InsightInputs = { summary, byMonth: months };
    const out = generateInsights(inputs);
    expect(out.map((i) => i.id)).toEqual(["momentum"]);
  });

  it("includes every generator when all inputs are present", () => {
    const inputs: InsightInputs = {
      summary, byMonth: months,
      bySubmitter: Array.from({ length: 6 }, (_, k) =>
        ({ name: `S${k}`, runs: 100 - k * 10 })),
      byOrganism: [{ name: "metagenome", runs: 50 }],
      byPlatform: [{ name: "ILLUMINA", runs: 90 }, { name: "ION", runs: 10 }],
      byStrategy: [{ name: "WGS", runs: 60 }, { name: "AMICON", runs: 40 }],
      institutions: [
        { name: "KAUST", runs: 80, studies: 5, total_bases: 0,
          state: "curated", is_saudi: true, is_institution: true,
          raw_variants: [] },
        { name: "Konstanz", runs: 20, studies: 2, total_bases: 0,
          state: "predicted", is_saudi: false, is_institution: true,
          raw_variants: [] },
      ],
      institutionProjects: {
        "KAUST": { runs: 80, projects_count: 1, projects: [
          { accession: "PRJ1", title: "T", runs: 80, samples: 2, bytes: 0,
            state: "curated", first_date: null, last_date: null,
            keywords: [], environments: [], organisms: [] },
        ] },
      },
      byEnvironment: {
        coverage: { total_runs: 100, environment: 46, organism_only: 40,
          ambiguous: 10, control: 2, unmapped: 2, environment_pct: 46 },
        environments: [
          { label: "coral reef", envo: "ENVO_00000150", runs: 10, pct: 10 },
        ],
      },
    };
    const out = generateInsights(inputs);
    expect(out.map((i) => i.id)).toEqual([
      "momentum", "concentration", "saudi-intl", "environment", "scale",
      "taxa", "methods", "quality",
    ]);
    // every statement carries real numbers, not placeholders
    for (const i of out) {
      expect(i.text).toMatch(/\d/);
    }
  });
});