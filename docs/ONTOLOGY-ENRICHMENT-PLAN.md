# Ontology Enrichment Plan (OE-PLAN)

Status: APPROVED (owner decisions 2026-12-24) — O1 starts on
`feat/ontology-enrichment`, a fresh branch off `main` after the UI/UX
P1–P3 merge (Q1 resolved: trunk-based; the `feat/rdf-linked-data` branch
stays focused on KG serving). ENVO = latest release (Q2). Environment
facets surface on ALL result pages — search/explore plus
institution/compare (Q3). Two new owner requirements folded in as
increments O5 (institution canonical display) and O6 (project about
from source).

Scope: enrich the KSADB corpus with external ontology vocabulary (ENVO,
NCBI Taxonomy, later Uberon/DO) **without ever mutating original data** —
all enrichment lands as FHRS overlay events, per the standing owner rule.

## 1. Goal

The corpus's highest-value discovery axis is currently trapped in free
text. The top "organisms" are metagenome strings — `coral metagenome`
(4,350 runs), `soil metagenome` (3,484), `marine metagenome` (2,649),
`sediment metagenome` (1,833), `seawater metagenome` (1,575),
`wastewater metagenome` (1,292), and ~25 more habitat descriptors — while
real binomials (`Homo sapiens` 3,194, `Klebsiella pneumoniae 11227-1`
1,986, `Staphylococcus aureus` 1,929, `Acinetobacter baumannii` 1,765,
`Pseudomonas aeruginosa` 1,511, `Aedes aegypti` 628, `Phoenix
dactylifera` 472, …) carry no taxonomic structure.

Enrichment turns both into queryable facets:

- **Habitat-first discovery**: "show me all marine runs" across metagenome
  labels (ENVO classes), not exact-string matching.
- **Taxon-first browsing**: browse by rank/family/lineage via local NCBI
  taxdump joins; rank-aware labels in the UI.
- **KG-accessible enrichment**: SPARQL over Fuseki — "all runs annotated
  to ENVO:00002191 (coral reef environment)" — served from the
  CORRECTIONS overlay plane.

### Non-goals

- No automatic clinical/disease assertions (DO/OntoBIO mappings require
  curation; deferred to a later increment with review gates).
- No mutation of ingested originals (ENA strings stay frozen; enrichment
  is additive annotation).
- No new hot-path D1 reads — every new facet is aggregate-backed or
  sync-time computed (free-tier constraint, unchanged).
- No new search semantics beyond facets + existing `q=`/semantic paths.

## 2. Current state (what exists)

| Piece | State |
|---|---|
| Knowledge graph | Fuseki `fuseki-ksadb` on ms01, dataset `/ksadb`, 2,997,600 triples, nightly full refresh (05:00 UTC cron, `scripts/kg-nightly.sh`) |
| Export pipeline | `fhrs-rdf` (FHRS repo, `feat/kg-bridge`): dependency-free Turtle, two planes — ORIGINAL (frozen) + CORRECTIONS (overlay events: `fhrs:wasOverlayOf` / `prov:wasRevisionOf`), plus SKOS (institutions) + PROV (source events) |
| Curation machinery | FHRS Tier-C proposer: deterministic fast path (~97% of queue at DB speed), vLLM proposals with auto-discovered model, judgment flags retire uncertain cases to the review UI, circuit breaker escalates persistent failures |
| Aggregate pipeline | `sync/aggregate.py` → 9 JSON files → R2; nightly sync; served via `cachedJson` (6h TTL); submitter alias-merge precedent (`_merge_submitter_rows`) |
| Facet vocabulary | 50 organism strings cover the bulk of runs (facet endpoint `/api/v2/search/facets`) |
| Quota model | Unfiltered totals + hot paths read R2 aggregates, never live D1 counts; filtered COUNTs are narrow and accepted |

## 3. Ontology stack (ranked by value/cost)

1. **ENVO (Environment Ontology)** — highest value. Classes for every
   habitat descriptor in the corpus (coral reef, soil, marine sediment,
   seawater, wastewater, rhizosphere, hydrothermal vent, biofilm, …).
   A curated string→ENVO-class table covers the 50-string vocabulary;
   the LLM proposer handles the long tail with review gates.
2. **NCBI Taxonomy (local taxdump)** — cheap and immediate. taxdump SQLite
   (~50MB, free, no API quota): taxon IDs, ranks, lineage for real
   binomials. Refreshed opportunistically (not nightly-critical).
3. **Uberon / host anatomy** — later. Human gut/oral/lung metagenome
   strings map to anatomy terms; vector hosts (Aedes aegypti) link to
   host taxa.
4. **Disease Ontology / OntoBIO** — deferred. Disease context requires
   curation discipline (overlay + review), never auto-assertion.

## 4. Architecture

```
curated mapping table (repo data file)          LLM proposer (long tail)
        │                                            │
        ▼                                            ▼
D1 seed table `ontology_annotations`   ──  review queue (judgment flags)
  (sample/run accession → envo_term,                  │
   taxon_id, rank, confidence, source)                ▼
        │                                      applied overlay events
        ▼                                     (FHRS CORRECTIONS plane)
sync/aggregate.py  ──────────────►  by-environment.json, by-taxon-rank.json → R2
        │                                            │
        ▼                                            ▼
/search + /explore facets            fhrs-rdf export → Fuseki SPARQL
(aggregate-backed counts)              (overlay-plane annotations)
```

- **Mapping table** lives in the repo (`sync/ontology_map.yaml` or JSON),
  reviewed like code; seeded into D1 by an additive migration.
- **Annotations are overlays**: a run's ENA organism string is never
  rewritten; the annotation table records `annotates → accession`,
  term, confidence, and provenance (`source: curated|taxdump|llm-curation`).
- **Aggregates**: `by-environment.json` (counts per ENVO class + label)
  and `by-taxon-rank.json` (counts per rank) computed at sync time by
  joining the annotation table — zero hot-path cost, same pattern as
  `by-submitter` dedupe.
- **Facets**: `/api/v2/search/facets` gains an `environments` key backed
  by the aggregate (or a narrow sync-time GROUP BY — decided at O2
  implementation against the quota budget).
- **KG export**: applied annotations become CORRECTIONS-plane triples
  (`fhrs:annotatedWith` / envo term references, PROV attribution to
  `curated|llm-curation`), queryable at
  `http://100.123.139.125:3033/ksadb/sparql`.

## 5. Increments

### O1 — Vocabulary mapping (deterministic core) — DONE 2026-12-24
Curated mapping over the FULL organism vocabulary (917 distinct strings,
47,206 runs — not just the top-50 facet cap), in two layers:
- **Taxon layer**: every distinct `samples.tax_id` resolved against a
  local NCBI taxdump (name, rank, root-to-organism lineage). Bonus
  discovery: ENA populates `tax_id` on 100% of Saudi samples, and the
  metagenome strings carry real NCBI nodes under the official
  "metagenomes" branch (e.g. 410658 → soil metagenome).
- **Environment layer**: curated string→ENVO rules (`habitat-rules.json`,
  priority-ordered: body-site 30 > specific habitat 20 > generic host 10 >
  generic marine 5) + explicit overrides for ambiguous/control strings.

Acceptance:
- [x] ≥90% of Saudi runs annotated with ≥1 of {environment, taxon}
      — **100% union** (taxon-resolved covers all 47,206 runs; environment
      layer adds habitat semantics on 46.1%, ambiguous 13.3% explicitly
      flagged, control 0.2%)
- [x] mapping file committed with per-row provenance + unit tests
      (`sync/ontology/`: build_map.py, habitat-rules.json,
      vocabulary-snapshot.json fixture, taxa.json,
      organism-environment.json, envo-subset.json, build-meta.json with
      ENVO v2026-10-23 + taxdump pins; tests/test_ontology_map.py —
      8 offline tests incl. subset resolution, rank/lineage shape,
      coverage ≥90%, rule-application semantics)
- [x] no UI changes yet (data only)

### O2 — Aggregate extension
`ontology_annotations` D1 table (additive migration, quota-safe apply) +
seed from the mapping; `by-environment.json` + `by-taxon-rank.json` in
`sync/aggregate.py`. Acceptance:
- [ ] nightly sync produces both aggregates; counts cross-check against
      filtered-search totals (spot-check 3 habitats)
- [ ] `/api/v2/stats/by-environment` serves via cachedJson like the others
- [ ] zero new hot-path D1 reads (aggregate path only)

### O3 — UI facets
Environment facet on /search + /explore (V2Filters select, counts,
Saudi scope); rank-aware organism labels (species italic — existing —
genus/other ranks get honest neutral labels). Acceptance:
- [ ] environment facet filters correctly (counts match aggregate)
- [ ] quota accounting recorded in the increment commit (worst-case
      row-reads per cache miss)
- [ ] CDP verification: filter click → counts change → URL reflects filter

### O4 — LLM long tail + KG overlay export
Proposer maps unmapped strings → ENVO/taxon with confidence; uncertain
cases → existing review queue (judgment flags); applied annotations
export as CORRECTIONS-plane triples. Acceptance:
- [ ] long-tail strings proposed with confidence scores; review UI shows
      annotation context (the raw string, the proposed term, the evidence)
- [ ] applied annotations appear in Fuseki SPARQL results (overlay plane)
- [ ] originals remain byte-identical (frozen-plane regression check)

### O5 — Institution canonical display (owner requirement, 2026-12-24)
Institution names must show whether they are **curated** (human-validated
canonical name, from FHRS institution curation / SKOS plane) or
**predicted** (raw ENA center_name, or an auto/LLM-suggested match not
yet human-confirmed).

Data path: FHRS curation results (approve_geo institution overlays, SKOS
institution records) → new R2 aggregate `institutions.json` mapping raw
center_name → { canonical_name, status: curated|predicted, evidence } →
served like the other aggregates (cachedJson).

**Artifacts landed (2026-12-24)**: `sync/curation/institution-harmonization.json`
(raw center_name → {canonical, state: curated|predicted, is_institution}) and
`sync/curation/submitter-resolution.json` (submitters.id → {org, via BioProject})
are committed and ready to seed the aggregate. Resolution chain: ENA carries
only the opaque `SUB…` ID (dead end) → NCBI BioProject `Submitter_Organization`
(1,098/1,099 resolved); harmonization = Saudi dictionary + LLM residual +
consolidation + raw-keyed corrections (see `sync/curation/README.md`). KAUST
collapses 25 variants → one; KAIMRC stays distinct.

UI: `/institution` page, the table's submitter cells, the preview drawer
and the compare page all badge the state — "curated" (confirmed) vs
"predicted" (raw/auto) — with the canonical name shown when one exists;
the raw center_name stays visible (never hidden, never mutated). The
badge is text-first (colour is decoration only, P3 convention).

Overlay discipline: canonical names are overlay events attributed to
`curated` or `llm-curation`; the star table's raw center_name is frozen.

Acceptance:
- [ ] every submitter row on /institution carries a curated/predicted state
- [ ] canonical name shown with evidence link where curation exists;
      predicted rows visibly marked as unconfirmed
- [ ] aggregate cross-check: curated count matches FHRS applied
      institution overlays
- [ ] originals byte-identical (frozen-plane regression check)

### O6 — Project about from source (owner requirement, 2026-12-24)
The project-level view (`/project`) should show the project's about/description
populated from the original source (ENA project records / NCBI BioProject),
not hand-written copy.

Data path: sync pulls per-study descriptions (ENA portal `study_abstract`
or NCBI BioProject description — bounded: 774 studies, small payload) →
additive `studies.description` column (quota-safe migration) → `/project`
renders an About section with source attribution (ENA/NCBI + retrieval
date) and a "read more on ENA/NCBI" external link.

Hygiene: strip HTML to plain text, truncate with disclosure for long
abstracts; description absent → honest "no description available" state
(missing-value semantics, P1-⑦ convention); description is source data —
displayed as-is, never rewritten (frozen-plane discipline).

Acceptance:
- [ ] `/project` shows the source description with attribution + link
- [ ] additive migration applies quota-safe; sync refreshes descriptions
      incrementally (watermark on description changes where ENA exposes one)
- [ ] long abstracts truncate with disclosure; absent descriptions degrade
      honestly
- [ ] descriptions render safely (no HTML injection — plain-text sanitised
      at ingest)

### O7 — Institution BioProject lists + data-driven insights (owner requirement, 2026-12-24)
The institution detail view lists the institution's BioProjects with
per-project **keywords** (deepest Linnean taxon names of the project's
organisms, via the O1 taxa artifacts) and **ontologies** (ENVO habitat
labels where the O1 organism-environment map resolves the sample organisms).
The Insights tab is regenerated from the aggregates: ranked narrative
statements (momentum, concentration, Saudi-vs-international, habitat
profile, scale leader, taxonomic leaders, method mix, curation coverage)
computed at render time by `lib/insights.ts` — no hardcoded copy.

Data path: two extra Saudi-scoped sync-time scans (study+submitter groups,
study+organism groups) enriched offline with the committed O1 artifacts →
`institution-projects.json` (~180 KB) + `by-environment.json` (~1 KB) R2
aggregates → existing cached stats endpoint. Zero live D1 reads on the new
UI paths; both builders are non-fatal in `run_aggregates` (same discipline
as institutions).

Acceptance:
- [x] institution detail lists BioProjects with keyword + habitat chips
      (shipped `feat/ontology-enrichment`, verified against the ms01 local
      D1 replica: KAUST 304 projects, keywords genus/family-level)
- [x] full project list with client-side pagination + facets (search over
      title/accession/taxa/habitats, ENVO habitat filter with counts,
      curation-state filter, sort by runs/samples/title) — aggregate cap
      raised 15 → 500 so the R2 file carries every project; still zero
      live D1 reads
- [x] insights generated from aggregates with real numbers; absent inputs
      omit statements, never fake them (14 vitest cases)
- [x] `is_institution` badge uses strict false-majority (one noisy source
      must not taint a canonical)
- [ ] prod aggregates land with the first post-quota nightly sync

## 6. Quota & cost analysis

- All new reads happen at **sync time** (off-peak) or via **R2
  aggregates** — the hot-path quota model is unchanged.
- taxdump is a local file (~50MB SQLite); no NCBI API quota.
- ENVO/OntoBIO term lookups are local (vendored subsets); no network.
- LLM proposals reuse the existing vLLM endpoint + proposer machinery
  (no new services, no new quota surface).
- Nightly sync grows by one aggregate join + annotation seed — measured
  against the existing ~40-min wrangler apply budget at O2 time.

## 7. Risks & mitigations

| Risk | Mitigation |
|---|---|
| ENVO mapping ambiguity (a string fits ≥2 habitats) | curation review + confidence threshold; ambiguous → judgment flag, never auto-applied |
| taxdump drift/staleness | opportunistic refresh; ranks/lineages are stable enough for facets |
| Annotation table bloats D1 writes | seed is bounded by the vocabulary (50 strings → hundreds of rows), not per-run; per-run annotation rows only for the LLM long tail |
| Facet counts drift from search totals | O2 acceptance cross-checks 3 habitats against filtered-search counts |
| Overlay/KG plane divergence | existing two-plane export discipline; fhrs-rdf regression tests extended to annotations |

## 8. Owner decisions (resolved 2026-12-24)

1. **Branch**: O1 starts on `feat/ontology-enrichment`, a fresh branch
   off `main` (trunk-based; `feat/rdf-linked-data` stays focused on KG
   serving). — resolved by agent per owner delegation ("choose the best
   approach").
2. **ENVO edition**: latest release, vendored as a pinned snapshot at O1
   time (commit/date recorded in the mapping file).
3. **Facet scope**: ALL result surfaces — search/explore plus
   institution/compare.
4. **Institution names**: curated vs predicted state must be visible and
   highlighted everywhere institutions appear (→ O5).
5. **Project about**: populated from the original source (ENA/NCBI),
   with attribution (→ O6).