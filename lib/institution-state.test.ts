import { describe, expect, it } from "vitest";

import type { InstitutionAgg } from "./api";
import {
  buildSubmitterStateMap, lookupSubmitterState, type SubmitterState,
} from "./institution-state";

function inst(
  name: string,
  state: InstitutionAgg["state"],
  raw_variants: string[] = [],
): InstitutionAgg {
  return {
    name, runs: 1, studies: 1, total_bases: 1,
    state, is_saudi: true, is_institution: true, raw_variants,
  };
}

describe("buildSubmitterStateMap", () => {
  it("maps canonical names and raw variants to the same entry", () => {
    const map = buildSubmitterStateMap([
      inst("King Abdullah University of Science and Technology", "curated", [
        "KAUST (;KAUST)",
        "CBRC, Computational Bioscience Research Center, KAUST",
      ]),
      inst("Muséum National d'Histoire Naturelle", "predicted"),
    ]);
    const kaust: SubmitterState = {
      canonical: "King Abdullah University of Science and Technology",
      state: "curated",
    };
    expect(map.get("kaust (;kaust)")).toEqual(kaust);
    expect(map.get("cbrc, computational bioscience research center, kaust"))
      .toEqual(kaust);
    expect(lookupSubmitterState(map, "KAUST (;KAUST)")).toEqual(kaust);
    expect(lookupSubmitterState(map, "  Muséum   National d'Histoire   Naturelle "))
      .toEqual({
        canonical: "Muséum National d'Histoire Naturelle",
        state: "predicted",
      });
  });

  it("normalises case and whitespace but never guesses unknown raws", () => {
    const map = buildSubmitterStateMap([
      inst("King Abdulaziz University", "unmapped", ["KAU"]),
    ]);
    expect(lookupSubmitterState(map, "king   abdulaziz   university"))
      .toEqual({ canonical: "King Abdulaziz University", state: "unmapped" });
    expect(lookupSubmitterState(map, "KAU Research Institute")).toBeNull();
    expect(lookupSubmitterState(map, null)).toBeNull();
    expect(lookupSubmitterState(map, undefined)).toBeNull();
  });

  it("a canonical name always wins over another entry's variant", () => {
    const map = buildSubmitterStateMap([
      inst("B", "predicted", ["Shared Name"]),
      inst("Shared Name", "curated"),
    ]);
    expect(lookupSubmitterState(map, "Shared Name"))
      .toEqual({ canonical: "Shared Name", state: "curated" });
  });

  it("tolerates null/undefined aggregates (aggregate not built yet)", () => {
    expect(buildSubmitterStateMap(null).size).toBe(0);
    expect(buildSubmitterStateMap(undefined).size).toBe(0);
  });
});