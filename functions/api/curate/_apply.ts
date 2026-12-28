/// <reference types="@cloudflare/workers-types" />

import type { CenterNameMap, DecisionPatch } from "../../../lib/curate";
import baseMapJson from "../../../sync/curation/center-name-map.json";

/**
 * The frozen base map, bundled into the function at deploy time. This is
 * the repo artifact (sync/curation/center-name-map.json) — the overlay
 * rule: the base is never edited by the console; curator decisions are
 * patches applied on top of it, and the result lives in R2 as the overlay.
 */
export const BASE_MAP = baseMapJson as unknown as CenterNameMap;

export interface ApplyResult {
  map: CenterNameMap;
  applied: number;
  byKind: Record<string, number>;
  skipped: string[];
  /** patch.base.generated_at differs from the bundled base snapshot */
  baseDrift: boolean;
}

/**
 * Apply a ksadb-curation-decisions/v1 patch to the base map. Same
 * semantics as sync/curation/scripts/apply_decisions.py:
 *
 *   approved / edited / mapped -> curated, canonical as decided
 *   rejected                   -> unmapped, canonical null
 *
 * is_institution / is_saudi come from the decision (curator-flagged).
 * Applied-to-BASE (not to the current overlay) keeps saves idempotent
 * and undo honest: the overlay is always a pure function of
 * (base, latest full patch), so dropping a decision and re-saving
 * removes its effect.
 */
export function applyPatch(base: CenterNameMap, patch: DecisionPatch, nowIso: string): ApplyResult {
  const centerNames: CenterNameMap["center_names"] = JSON.parse(
    JSON.stringify(base.center_names),
  );
  const byKind: Record<string, number> = {};
  const skipped: string[] = [];
  let applied = 0;

  for (const d of patch.decisions ?? []) {
    const key = d?.center_name;
    if (typeof key !== "string" || !Object.prototype.hasOwnProperty.call(centerNames, key)) {
      if (typeof key === "string") skipped.push(key);
      continue;
    }
    const entry = centerNames[key];
    const kind = d.decision;
    if (kind === "rejected") {
      entry.canonical = null;
      entry.state = "unmapped";
    } else if (kind === "approved" || kind === "edited" || kind === "mapped") {
      const canonical = d.canonical;
      if (!canonical) {
        skipped.push(`${key} (no canonical in ${kind})`);
        continue;
      }
      entry.canonical = canonical;
      entry.state = "curated";
      entry.confidence = 1.0;
    } else {
      skipped.push(`${key} (unknown kind ${String(kind)})`);
      continue;
    }
    entry.is_institution = Boolean(d.is_institution);
    entry.is_saudi = Boolean(d.is_saudi);
    byKind[kind] = (byKind[kind] ?? 0) + 1;
    applied += 1;
  }

  const map: CenterNameMap = {
    _meta: {
      ...base._meta,
      generated_at: nowIso,
      last_patch: {
        curator: patch.curator ?? null,
        exported_at: patch.exported_at ?? nowIso,
        applied_at: nowIso,
        base_generated_at: patch.base?.generated_at ?? null,
        decisions_applied: applied,
        by_kind: byKind,
      },
    },
    center_names: centerNames,
  };

  const baseDrift =
    !!patch.base?.generated_at &&
    patch.base.generated_at !== base._meta.generated_at;

  return { map, applied, byKind, skipped, baseDrift };
}

export interface MapStats {
  total: number;
  curated: number;
  predicted: number;
  unmapped: number;
  saudi: number;
}

export function mapStats(map: CenterNameMap): MapStats {
  let curated = 0;
  let predicted = 0;
  let unmapped = 0;
  let saudi = 0;
  for (const e of Object.values(map.center_names)) {
    if (e.state === "curated") curated += 1;
    else if (e.state === "predicted") predicted += 1;
    else unmapped += 1;
    if (e.is_saudi) saudi += 1;
  }
  return {
    total: curated + predicted + unmapped,
    curated,
    predicted,
    unmapped,
    saudi,
  };
}