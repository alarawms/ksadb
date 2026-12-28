# Submitter / institution curation

Curated mapping from raw ENA/NCBI submitter names (and opaque `SUB…`
submitter IDs) to harmonized institution names. Feeds **O5** (institution
facets with curated/predicted states) in
`docs/ONTOLOGY-ENRICHMENT-PLAN.md`.

## Artifacts

| file | what |
|---|---|
| `center-name-map.json` | raw center_name (incl. `SUB…` IDs) → `{canonical, state, is_institution, is_saudi, confidence}` — applied at sync time |
| `institution-harmonization.json` | richer committed artifact: resolved names → `{canonical, state, is_institution, confidence, saudi_runs, note}` |
| `submitter-resolution.json` | D1 `submitters.id` → `{org, via}` (BioProject-resolved) |
| `saudi-canonicals.json` | the curated Saudi canonical set driving `is_saudi` (not derivable from run counts) |
| `scripts/extract_submitters.py` | step 0: pull the submitter corpus from the ms01 D1 replica |
| `scripts/resolve_submitters.py` | step 1: resolve `SUB…` IDs → organization |
| `scripts/harmonize.py` | step 2: dictionary + LLM + consolidation + corrections |
| `scripts/build_center_name_map.py` | step 3: derive the map + harmonization artifacts |

`state`: `curated` = deterministic dictionary match; `predicted` = LLM-resolved
(review recommended). `is_institution=false` flags companies / consortia /
named individuals that are not institutes. `is_saudi` is a curated property
of the canonical name — extend `saudi-canonicals.json` (or flip the flag in
the curation console) when a new canonical is Saudi-linked.

## The resolution problem

ENA carries **only the opaque `SUB…` ID** in both `read_run` and `read_study`
`center_name` — it is a dead end. The working source is **NCBI BioProject**:
`submitters.center_name` (a `SUB…` ID) → the submitter's `studies.accession`
(a `PRJNA…`) → NCBI `esearch(db=bioproject)` → `esummary` →
**`Submitter_Organization`**. Verified: `SUB14861649` → PRJNA1187299 →
"king Abdulaziz University". 1,098 of 1,099 SUB-IDs with studies resolve;
the 239 unresolved are zero-study orphans that never surface in Saudi views.

## The harmonization method

Three passes, cheapest and most reproducible first:

1. **Deterministic dictionary** — the curated `SAUDI_INSTITUTION_KEYWORDS`
   (+ KAUST sub-centres: Red Sea Research Center, BSE). Short acronym keywords
   match on **word boundaries** so `nbu` does not fire inside `edinburgh`.
2. **LLM residual** — everything the dictionary missed, batched through the
   local reasoning model (`qwen3.8-27b`, `enable_thinking:false`) with an
   *is this an institution?* gate and a never-merge-distinct-institutes rule
   (KAUST ≠ KAIMRC ≠ King Abdulaziz University).
3. **Consolidation** — the model reconciles distinct canonical names that are
   the same institution (e.g. all KAUST variants → the formal name).

Then a **curated corrections layer** (raw-keyed, so it is robust to whatever
the consolidation model hallucinates) pins known traps — e.g. KAIMRC is
repeatedly confused with the similarly-named *King Abdulaziz Medical City*;
the correction forces `kaimrc` / `king abdullah international medical` →
**King Abdullah International Medical Research Center**. Honest `Unknown (...)`
refusals become `state=unresolved` rather than polluting the canonical space.

## Verified results

- **KAUST**: 25 raw variants (`KAUST`, `WDRC KAUST`, `…;KAUST`, `…(KAUST)`,
  `…& Technology`, `4700 …`, double-space, `BCL, KAUST`, `Red Sea Research
  Center`, even the `Abudullah` typo) → **one** canonical, 28,423 Saudi runs.
- **KAIMRC** stays **distinct** from KAUST (566 runs).
- `University of Edinburgh` / `Royal Botanic Garden Edinburgh` no longer
  mis-route to Northern Border University.
- 568 mappings: 57 curated + 511 predicted; 54 non-institutions flagged.

## Regenerating

Full chain (not part of the nightly sync):

```sh
# step 0 — corpus extract (needs the ms01 D1 replica; read-only, immutable=1)
python3 sync/curation/scripts/extract_submitters.py        # -> scripts/submitters-extract.json

# step 1 — SUB-ID resolution (needs NCBI eutils; cached in resolved-cache.json)
python3 sync/curation/scripts/resolve_submitters.py        # -> scripts/resolved-institutions.json

# step 2 — harmonization (needs the local vLLM endpoint, FHRS_LLM_BASE_URL, default :11434)
python3 sync/curation/scripts/harmonize.py                 # -> scripts/harmonized-institutions.json

# step 3 — derive the committed artifacts
python3 sync/curation/scripts/build_center_name_map.py \
    --baseline /path/to/previous/center-name-map.json      # -> center-name-map.json + institution-harmonization.json
```

`harmonize.py` is incremental — it resumes from `harmonized-partial.json`, so
re-running after a partial failure is cheap. Corrections live inline in
`harmonize.py` (`raw_correction` / `CORRECTIONS`); add a raw-keyed entry to fix
a newly-spotted error, never edit the model output by hand.

`--baseline` freezes previously curated entries: when the prior map says
`curated` for a key but the new harmonization run only *predicted* it (LLM
sampling variance between runs), the committed curated fact wins. A fresh
dictionary hit always takes over — deterministic beats frozen. LLM output
alone never overwrites a curated fact.

## Live curation API (web-console writes)

The `/curate` console can save decisions straight to the server instead of
exporting patch files. Four Pages Functions (`functions/api/curate/`) back it:

| Route                  | Method | Purpose                                              |
| ---------------------- | ------ | ---------------------------------------------------- |
| `/api/curate/session`  | GET    | is this browser signed in?                           |
| `/api/curate/login`    | POST   | `{user, pass}` → signed session cookie (7 days)      |
| `/api/curate/state`    | GET    | live map: R2 overlay when present and current, else the bundled base |
| `/api/curate/save`     | POST   | apply a `ksadb-curation-decisions/v1` patch to the base → write overlay + ledger |

**Configure:** set `CURATE_USER` and `CURATE_PASS` in the Pages environment
(dashboard → Settings → Environment variables, or
`wrangler pages secret put`). While either is unset every curate route answers
404 and the console falls back to local-only staging + export. The session
signing key is derived from `CURATE_PASS`, so rotating the password
invalidates all sessions.

**Storage** (R2, `ksadb-aggregates` bucket):

- `curation/overlay.json` — the derived live map (base + latest full patch).
- `curation/patches/<stamp>-<curator>.json` — append-only ledger; every
  saved patch is kept for provenance.

Saves always apply to the **bundled base map**, never to the current overlay:
the overlay is a pure function of (base, latest patch), so saves are
idempotent and undo is honest — drop a decision and re-save, and its effect
is gone. When a new base map is committed (regeneration), overlays built on
the old base are invalidated automatically and the console shows the new
base until the curator re-saves.

**The committed map stays the frozen base.** To reflect live curation in
the repo and the public site, run the maintainer applier on the ledger
patch and commit:

```sh
python3 sync/curation/scripts/apply_decisions.py --patch <patch.json> --ledger
```

The CLI applier and the `/save` endpoint share semantics: approved / edited /
mapped → curated with the decided canonical; rejected → unmapped with a null
canonical; `is_saudi` / `is_institution` come from the decision.