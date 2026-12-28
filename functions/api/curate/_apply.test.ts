import { describe, expect, it } from "vitest";

import type { CenterNameMap, Decision, DecisionPatch } from "../../../lib/curate";
import { applyPatch, mapStats } from "./_apply";

const BASE_GENERATED = "2026-12-28T00:00:00+00:00";

function baseMap(): CenterNameMap {
  return {
    _meta: { generated_at: BASE_GENERATED, entries: 4 },
    center_names: {
      KAUST: {
        canonical: "King Abdullah University of Science and Technology",
        state: "curated",
        is_institution: true,
        is_saudi: true,
      },
      SUB1: {
        canonical: "Predicted University",
        state: "predicted",
        confidence: 0.72,
        is_institution: true,
        is_saudi: false,
      },
      SUB2: {
        canonical: null,
        state: "unmapped",
        confidence: 0.2,
        is_institution: false,
        is_saudi: false,
      },
      SUB3: {
        canonical: "Another Predicted Lab",
        state: "predicted",
        confidence: 0.55,
        is_institution: true,
        is_saudi: false,
      },
    },
  } as unknown as CenterNameMap;
}

function decision(centerName: string, kind: Decision["decision"], over: Partial<Decision> = {}): Decision {
  return {
    center_name: centerName,
    decision: kind,
    canonical: kind === "rejected" ? null : `Canonical for ${centerName}`,
    is_institution: true,
    is_saudi: false,
    previous_state: "predicted",
    decided_at: "2026-12-28T04:00:00.000Z",
    ...over,
  } as Decision;
}

function patch(decisions: Decision[], baseGenerated = BASE_GENERATED): DecisionPatch {
  return {
    schema: "ksadb-curation-decisions/v1",
    base: { generated_at: baseGenerated, entries: 4 },
    curator: "tester",
    exported_at: "2026-12-28T05:00:00.000Z",
    decisions,
  } as unknown as DecisionPatch;
}

describe("applyPatch", () => {
  it("turns approved decisions into curated entries with confidence 1", () => {
    const { map, applied, byKind } = applyPatch(
      baseMap(),
      patch([decision("SUB1", "approved", { is_saudi: true })]),
      "2026-12-28T05:00:01+00:00",
    );
    const e = map.center_names.SUB1;
    expect(e.state).toBe("curated");
    expect(e.canonical).toBe("Canonical for SUB1");
    expect(e.confidence).toBe(1.0);
    expect(e.is_saudi).toBe(true);
    expect(applied).toBe(1);
    expect(byKind.approved).toBe(1);
  });

  it("sends rejected decisions back to unmapped with a null canonical", () => {
    const { map, applied } = applyPatch(
      baseMap(),
      patch([decision("SUB2", "rejected", { canonical: "Whatever", is_institution: false })]),
      "2026-12-28T05:00:01+00:00",
    );
    const e = map.center_names.SUB2;
    expect(e.state).toBe("unmapped");
    expect(e.canonical).toBeNull();
    expect(e.is_institution).toBe(false);
    expect(applied).toBe(1);
  });

  it("treats edited and mapped like approved", () => {
    const { map, byKind } = applyPatch(
      baseMap(),
      patch([
        decision("SUB1", "edited", { canonical: "Renamed University" }),
        decision("SUB2", "mapped", { canonical: "Hand Mapped Center", is_institution: true }),
      ]),
      "2026-12-28T05:00:01+00:00",
    );
    expect(map.center_names.SUB1.canonical).toBe("Renamed University");
    expect(map.center_names.SUB1.state).toBe("curated");
    expect(map.center_names.SUB2.canonical).toBe("Hand Mapped Center");
    expect(map.center_names.SUB2.state).toBe("curated");
    expect(byKind.edited).toBe(1);
    expect(byKind.mapped).toBe(1);
  });

  it("skips approved decisions with no canonical and records why", () => {
    const { map, applied, skipped } = applyPatch(
      baseMap(),
      patch([decision("SUB1", "approved", { canonical: null as unknown as string })]),
      "2026-12-28T05:00:01+00:00",
    );
    expect(applied).toBe(0);
    expect(skipped).toHaveLength(1);
    expect(map.center_names.SUB1.state).toBe("predicted");
  });

  it("skips unknown center names without touching the map", () => {
    const { map, applied, skipped } = applyPatch(
      baseMap(),
      patch([decision("SUB999", "approved")]),
      "2026-12-28T05:00:01+00:00",
    );
    expect(applied).toBe(0);
    expect(skipped).toContain("SUB999");
    expect(Object.keys(map.center_names)).toHaveLength(4);
  });

  it("does not mutate the base map", () => {
    const base = baseMap();
    applyPatch(base, patch([decision("SUB1", "approved")]), "2026-12-28T05:00:01+00:00");
    expect(base.center_names.SUB1.state).toBe("predicted");
    expect(base._meta.generated_at).toBe(BASE_GENERATED);
  });

  it("flags base drift when the patch targets another snapshot", () => {
    const same = applyPatch(baseMap(), patch([]), "2026-12-28T05:00:01+00:00");
    expect(same.baseDrift).toBe(false);
    const drift = applyPatch(baseMap(), patch([], "2026-12-20T00:00:00+00:00"), "2026-12-28T05:00:01+00:00");
    expect(drift.baseDrift).toBe(true);
  });

  it("is idempotent: the same patch applied twice yields the same map", () => {
    const p = patch([decision("SUB1", "approved"), decision("SUB2", "rejected")]);
    const once = applyPatch(baseMap(), p, "2026-12-28T05:00:01+00:00");
    const twice = applyPatch(once.map, p, "2026-12-28T05:00:02+00:00");
    expect(twice.map.center_names.SUB1).toEqual(once.map.center_names.SUB1);
    expect(twice.map.center_names.SUB2).toEqual(once.map.center_names.SUB2);
    expect(twice.applied).toBe(2);
  });

  it("undo semantics: a patch without a decision leaves that entry at base state", () => {
    const full = patch([decision("SUB1", "approved"), decision("SUB3", "approved")]);
    const withoutSub1 = patch([decision("SUB3", "approved")]);
    const appliedOnce = applyPatch(baseMap(), full, "2026-12-28T05:00:01+00:00");
    const afterUndo = applyPatch(baseMap(), withoutSub1, "2026-12-28T05:00:02+00:00");
    expect(appliedOnce.map.center_names.SUB1.state).toBe("curated");
    // re-deriving from the BASE without SUB1's decision keeps SUB1 predicted
    expect(afterUndo.map.center_names.SUB1.state).toBe("predicted");
    expect(afterUndo.map.center_names.SUB3.state).toBe("curated");
  });

  it("records provenance in _meta.last_patch", () => {
    const { map } = applyPatch(
      baseMap(),
      patch([decision("SUB1", "approved")]),
      "2026-12-28T05:00:01+00:00",
    );
    expect(map._meta.generated_at).toBe("2026-12-28T05:00:01+00:00");
    expect(map._meta.last_patch?.curator).toBe("tester");
    expect(map._meta.last_patch?.decisions_applied).toBe(1);
    expect(map._meta.last_patch?.base_generated_at).toBe(BASE_GENERATED);
  });
});

describe("mapStats", () => {
  it("counts states and saudi flags", () => {
    const { map } = applyPatch(
      baseMap(),
      patch([decision("SUB1", "approved", { is_saudi: true })]),
      "2026-12-28T05:00:01+00:00",
    );
    const stats = mapStats(map);
    expect(stats.total).toBe(4);
    expect(stats.curated).toBe(2);
    expect(stats.predicted).toBe(1);
    expect(stats.unmapped).toBe(1);
    expect(stats.saudi).toBe(2);
  });
});