/**
 * Pure curation logic for the /curate review console.
 *
 * The center-name map (sync/curation/center-name-map.json) is the frozen
 * input: raw center_name -> proposed canonical institution + state. The
 * console stages curator decisions as an overlay and exports them as a
 * patch file; nothing here ever rewrites the map itself (overlay rule).
 */

export type CurationState = "curated" | "predicted" | "unmapped";

export interface MapEntry {
  canonical: string | null;
  state: CurationState;
  is_institution: boolean;
  is_saudi: boolean;
  /** model confidence for predicted entries (absent for curated/unmapped) */
  confidence?: number | null;
}

export interface CenterNameMap {
  _meta: {
    generated_at: string;
    purpose?: string;
    counts?: Record<string, number>;
    entries?: number;
    /** provenance of the last applied curator decision patch (apply_decisions.py / save endpoint) */
    last_patch?: {
      curator: string | null;
      exported_at: string;
      applied_at: string;
      base_generated_at: string | null;
      decisions_applied: number;
      by_kind: Record<string, number>;
    };
  };
  center_names: Record<string, MapEntry>;
}

export type DecisionKind = "approved" | "rejected" | "edited" | "mapped";

export interface Decision {
  center_name: string;
  decision: DecisionKind;
  canonical: string | null;
  is_institution: boolean;
  is_saudi: boolean;
  previous_state: CurationState;
  decided_at: string;
  note?: string;
}

export interface ReviewGroup {
  /** stable id: the canonical for predicted groups, the raw key for unmapped */
  id: string;
  canonical: string | null;
  keys: string[];
  /** first few keys, for compact list rows */
  sample: string[];
  is_saudi: boolean;
  is_institution: boolean;
  /** how many variants are flagged non-institution (company/consortium/...) */
  non_institution: number;
  entries: { key: string; entry: MapEntry }[];
}

function toGroup(canonical: string | null, list: { key: string; entry: MapEntry }[]): ReviewGroup {
  return {
    id: canonical ?? list[0].key,
    canonical,
    keys: list.map((x) => x.key),
    sample: list.slice(0, 6).map((x) => x.key),
    is_saudi: list.some((x) => x.entry.is_saudi),
    is_institution: list[0].entry.is_institution,
    non_institution: list.filter((x) => !x.entry.is_institution).length,
    entries: list,
  };
}

/**
 * Build review units. Predicted entries group by their proposed canonical
 * name — one approval covers every raw variant of it, biggest groups first
 * so review throughput follows impact. Unmapped entries stay individual:
 * a curator maps each one by hand (or confirms it stays raw).
 */
export function buildGroups(
  map: CenterNameMap,
  state: "predicted" | "unmapped",
): ReviewGroup[] {
  if (state === "unmapped") {
    return Object.entries(map.center_names)
      .filter(([, e]) => e.state === "unmapped")
      .map(([key, entry]) => toGroup(null, [{ key, entry }]))
      .sort((a, b) => a.id.localeCompare(b.id));
  }
  const byCanon = new Map<string, { key: string; entry: MapEntry }[]>();
  for (const [key, entry] of Object.entries(map.center_names)) {
    if (entry.state !== "predicted" || !entry.canonical) continue;
    const list = byCanon.get(entry.canonical) ?? [];
    list.push({ key, entry });
    byCanon.set(entry.canonical, list);
  }
  return [...byCanon.entries()]
    .map(([canon, list]) => toGroup(canon, list))
    .sort((a, b) => b.keys.length - a.keys.length || a.id.localeCompare(b.id));
}

export interface DecisionOverrides {
  canonical?: string | null;
  is_saudi?: boolean;
  is_institution?: boolean;
  note?: string;
}

/** Expand one review action into per-entry decisions (audit granularity
 *  stays per center_name even though the curator approves a whole group). */
export function groupDecisions(
  group: ReviewGroup,
  kind: DecisionKind,
  overrides: DecisionOverrides,
  decidedAt: string,
): Decision[] {
  return group.entries.map(({ key, entry }) => {
    const canonical =
      kind === "rejected"
        ? null
        : overrides.canonical !== undefined
          ? overrides.canonical
          : (group.canonical ?? entry.canonical);
    const d: Decision = {
      center_name: key,
      decision: kind,
      canonical,
      is_institution: overrides.is_institution ?? entry.is_institution,
      is_saudi: overrides.is_saudi ?? entry.is_saudi,
      previous_state: entry.state,
      decided_at: decidedAt,
    };
    if (overrides.note) d.note = overrides.note;
    return d;
  });
}

export interface DecisionPatch {
  schema: "ksadb-curation-decisions/v1";
  base: { generated_at: string; entries: number };
  curator: string | null;
  exported_at: string;
  decisions: Decision[];
}

export function buildPatch(
  map: CenterNameMap,
  decisions: Record<string, Decision>,
  curator: string | null,
  exportedAt: string,
): DecisionPatch {
  return {
    schema: "ksadb-curation-decisions/v1",
    base: {
      generated_at: map._meta.generated_at,
      entries: Object.keys(map.center_names).length,
    },
    curator: curator && curator.trim() ? curator.trim() : null,
    exported_at: exportedAt,
    decisions: Object.values(decisions).sort((a, b) =>
      a.center_name.localeCompare(b.center_name),
    ),
  };
}

export function countByKind(
  decisions: Record<string, Decision>,
): Record<DecisionKind, number> {
  const out: Record<DecisionKind, number> = {
    approved: 0,
    rejected: 0,
    edited: 0,
    mapped: 0,
  };
  for (const d of Object.values(decisions)) out[d.decision] += 1;
  return out;
}

// ── Browser session storage (staged decisions survive reloads) ─────────

export const CURATE_STORAGE_KEY = "ksadb.curate.v1";

export interface StoredSession {
  curator: string | null;
  base: { generated_at: string; entries: number };
  decisions: Record<string, Decision>;
  updatedAt: string;
}

export function loadSession(): StoredSession | null {
  try {
    const raw = localStorage.getItem(CURATE_STORAGE_KEY);
    if (!raw) return null;
    const s = JSON.parse(raw) as StoredSession;
    if (!s || typeof s !== "object" || !s.decisions || typeof s.decisions !== "object") {
      return null;
    }
    return s;
  } catch {
    return null;
  }
}

export function saveSession(s: StoredSession): void {
  try {
    localStorage.setItem(CURATE_STORAGE_KEY, JSON.stringify(s));
  } catch {
    // private mode / quota — decisions stay in memory for this tab
  }
}

export function clearSession(): void {
  try {
    localStorage.removeItem(CURATE_STORAGE_KEY);
  } catch {
    // ignore
  }
}