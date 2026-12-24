# Ontology Enrichment Plan (OE-PLAN)

Status: DRAFT 1 — proposed next workstream after UI/UX P1–P3 merge.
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

### O1 — Vocabulary mapping (deterministic core)
Curate the 50-organism facet vocabulary → ENVO classes + taxon/rank
(via local taxdump). Acceptance:
- [ ] ≥90% of Saudi runs annotated with ≥1 of {environment, taxon}
- [ ] mapping file committed with per-row provenance + unit tests
      (every mapped ENVO term resolves in a vendored ENVO subset; every
      taxon resolves in taxdump)
- [ ] no UI changes yet (data only)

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

## 8. Open questions (for the owner)

1. Start O1 on `feat/rdf-linked-data` (KG territory) or a fresh branch
   off main after the UI branch merges?
2. ENVO edition to vendor (latest release vs. a pinned snapshot)?
3. Should environment facets also surface on /institution and /compare
   pages, or search/explore only for the first pass?