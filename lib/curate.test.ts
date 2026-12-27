import { describe, expect, it } from "vitest";

import {
  buildGroups,
  buildPatch,
  countByKind,
  groupDecisions,
  type CenterNameMap,
  type Decision,
} from "./curate";

const MAP: CenterNameMap = {
  _meta: { generated_at: "2026-12-24T07:16:08+00:00" },
  center_names: {
    KYOTO_GM: { canonical: "Kyoto University", state: "predicted", is_institution: true, is_saudi: false },
    KYOTO_UNI: { canonical: "Kyoto University", state: "predicted", is_institution: true, is_saudi: false },
    SUB7563189: { canonical: null, state: "unmapped", is_institution: true, is_saudi: false },
    SUB99: { canonical: null, state: "unmapped", is_institution: false, is_saudi: false },
    KAUST: { canonical: "King Abdullah University of Science and Technology", state: "curated", is_institution: true, is_saudi: true },
    ACME: { canonical: "Acme Corp", state: "predicted", is_institution: false, is_saudi: false },
  },
};

describe("buildGroups", () => {
  it("groups predicted entries by proposed canonical, biggest first", () => {
    const groups = buildGroups(MAP, "predicted");
    expect(groups.map((g) => g.id)).toEqual(["Kyoto University", "Acme Corp"]);
    expect(groups[0].keys).toEqual(["KYOTO_GM", "KYOTO_UNI"]);
  });

  it("never mixes in curated entries", () => {
    for (const state of ["predicted", "unmapped"] as const) {
      const ids = buildGroups(MAP, state).flatMap((g) => g.keys);
      expect(ids).not.toContain("KAUST");
    }
  });

  it("keeps unmapped entries individual with null canonical", () => {
    const groups = buildGroups(MAP, "unmapped");
    expect(groups.map((g) => g.id)).toEqual(["SUB7563189", "SUB99"]);
    expect(groups.every((g) => g.canonical === null)).toBe(true);
    expect(groups.every((g) => g.keys.length === 1)).toBe(true);
  });

  it("tracks the non-institution flag per group", () => {
    const acme = buildGroups(MAP, "predicted").find((g) => g.id === "Acme Corp")!;
    expect(acme.is_institution).toBe(false);
    expect(acme.non_institution).toBe(1);
  });
});

describe("groupDecisions", () => {
  const at = "2026-12-27T12:00:00.000Z";
  const kyoto = buildGroups(MAP, "predicted").find((g) => g.id === "Kyoto University")!;

  it("approve stamps every variant with the group canonical", () => {
    const ds = groupDecisions(kyoto, "approved", {}, at);
    expect(ds).toHaveLength(2);
    expect(ds.every((d) => d.decision === "approved" && d.canonical === "Kyoto University")).toBe(true);
    expect(ds.every((d) => d.previous_state === "predicted" && d.decided_at === at)).toBe(true);
  });

  it("edited decision carries the curator's replacement name", () => {
    const ds = groupDecisions(kyoto, "edited", { canonical: "Kyoto University (confirmed)" }, at);
    expect(ds.every((d) => d.canonical === "Kyoto University (confirmed)")).toBe(true);
  });

  it("rejected decision clears the canonical", () => {
    const ds = groupDecisions(kyoto, "rejected", {}, at);
    expect(ds.every((d) => d.decision === "rejected" && d.canonical === null)).toBe(true);
  });

  it("flag and note overrides land on every decision", () => {
    const ds = groupDecisions(kyoto, "approved", { is_saudi: true, note: "checked with registry" }, at);
    expect(ds.every((d) => d.is_saudi === true && d.note === "checked with registry")).toBe(true);
  });

  it("unmapped map decision requires a typed canonical", () => {
    const solo = buildGroups(MAP, "unmapped").find((g) => g.id === "SUB99")!;
    const ds = groupDecisions(solo, "mapped", { canonical: "Private Lab" }, at);
    expect(ds[0].canonical).toBe("Private Lab");
    expect(ds[0].previous_state).toBe("unmapped");
  });
});

describe("buildPatch", () => {
  it("emits the v1 schema with base fingerprint and sorted decisions", () => {
    const decisions: Record<string, Decision> = {
      ZED: { center_name: "ZED", decision: "approved", canonical: "Z", is_institution: true, is_saudi: false, previous_state: "predicted", decided_at: "2026-12-27T12:00:00.000Z" },
      ALPHA: { center_name: "ALPHA", decision: "rejected", canonical: null, is_institution: true, is_saudi: false, previous_state: "predicted", decided_at: "2026-12-27T12:01:00.000Z" },
    };
    const patch = buildPatch(MAP, decisions, "  M. Alarawi  ", "2026-12-27T13:00:00.000Z");
    expect(patch.schema).toBe("ksadb-curation-decisions/v1");
    expect(patch.base).toEqual({ generated_at: "2026-12-24T07:16:08+00:00", entries: 6 });
    expect(patch.curator).toBe("M. Alarawi");
    expect(patch.decisions.map((d) => d.center_name)).toEqual(["ALPHA", "ZED"]);
  });

  it("blank curator exports as null", () => {
    const patch = buildPatch(MAP, {}, "   ", "2026-12-27T13:00:00.000Z");
    expect(patch.curator).toBeNull();
  });
});

describe("countByKind", () => {
  it("counts every decision kind", () => {
    const decisions: Record<string, Decision> = {
      A: { center_name: "A", decision: "approved", canonical: "x", is_institution: true, is_saudi: false, previous_state: "predicted", decided_at: "" },
      B: { center_name: "B", decision: "approved", canonical: "x", is_institution: true, is_saudi: false, previous_state: "predicted", decided_at: "" },
      C: { center_name: "C", decision: "mapped", canonical: "y", is_institution: true, is_saudi: false, previous_state: "unmapped", decided_at: "" },
      D: { center_name: "D", decision: "rejected", canonical: null, is_institution: true, is_saudi: false, previous_state: "predicted", decided_at: "" },
    };
    expect(countByKind(decisions)).toEqual({ approved: 2, rejected: 1, edited: 0, mapped: 1 });
  });
});