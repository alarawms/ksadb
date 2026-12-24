import type { InstitutionAgg } from "./api";

export interface SubmitterState {
  canonical: string;
  state: InstitutionAgg["state"];
}

const norm = (s: string) => s.toLowerCase().replace(/\s+/g, " ").trim();

/**
 * Raw ENA center_name (the value v2 runs carry in `submitter`) →
 * harmonized canonical name + state. `institutions.json` is keyed by
 * canonical name and lists the raw variants folded into it; match
 * case/whitespace-insensitively — exact variant first, then the canonical
 * name itself (a canonical match always wins over another entry's
 * variant). Unknown raw → absent from the map: honest "no state", never
 * guessed.
 */
export function buildSubmitterStateMap(
  insts: InstitutionAgg[] | null | undefined,
): Map<string, SubmitterState> {
  const map = new Map<string, SubmitterState>();
  for (const inst of insts ?? []) {
    const entry: SubmitterState = { canonical: inst.name, state: inst.state };
    map.set(norm(inst.name), entry);
    for (const raw of inst.raw_variants ?? []) {
      const k = norm(raw);
      if (k && !map.has(k)) map.set(k, entry);
    }
  }
  return map;
}

export function lookupSubmitterState(
  map: Map<string, SubmitterState>,
  raw: string | null | undefined,
): SubmitterState | null {
  if (!raw) return null;
  return map.get(norm(raw)) ?? null;
}