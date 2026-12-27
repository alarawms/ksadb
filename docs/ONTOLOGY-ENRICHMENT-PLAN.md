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

## Progress log

- **2026-12-27 — detail-view enrichment (shipped + verified; commits 4563f97, 69f9c89).** `/run` now shows a Sample card (sample-level metadata — tissue, host, tax id, geo, collection date — via `/api/v2/sample-metadata`), a Study section (title + abstract), and Linked publications (O9's aggregate, served through a slim `/api/v2/publications/[bioproject]` endpoint so detail views never pull the 309 KB whole file). `/project` shows the study abstract + the same publications list. The Study section advances O6 (source description) at run and project level. Everything surfaces data the catalog already holds — no new hot-path D1 reads, originals stay frozen.
- **2026-12-27 — FR-9 community curation flags (roadmap; commit 35aefec).** Added to `docs/PRD.md` as a future feature: a user flags a bioproject / sample / study for curation review (with a reason), and a curator triage queue works the flags. Blocked on user logins + a user space (PRD §5). Same overlay discipline — a flag is a review request, never a silent edit.

Both advances serve the one goal: a curated, ontology-enriched, FAIR knowledge graph for Saudi genomic data — KSADB as the public discovery surface, FHRS as the curation backbone.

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

### O2 — Aggregate extension  *(path pivoted 2026-12-24 — see note)*
`by-environment.json` in `sync/aggregate.py`, served via cachedJson.
Acceptance:
- [x] nightly sync produces `by-environment.json`; counts cross-check
      against the explorer's habitat filter totals (soil 5,083 / ocean
      3,942 / sediment 2,826 runs — ms01 replica)
- [x] `/api/v2/stats/by-environment` serves via cachedJson like the others
- [x] zero new hot-path D1 reads (aggregate path only)
- [ ] `by-taxon-rank.json` — DEFERRED until the facet work needs
      rank-aware labels

**Pivot note:** the planned `ontology_annotations` D1 table was never
built. O7's offline scan (one extra Saudi-scoped pass grouping by
accession/organism/submitter) folds both `institution-projects.json` and
`by-environment.json` from the committed O1 artifacts — no D1 annotation
table, no extra hot-path reads, strictly quota-safer. The D1-table row in
§3 is superseded by this note.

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
- [x] every submitter row on /institution carries a curated/predicted state
      (2bf3bd8); shared `StateBadge` extended to the preview drawer +
      compare page 2026-12-24 — raw names resolve via `institutions.json`
      `raw_variants`, unknown names get NO badge (never guessed). Remaining:
      search-table submitter cells (follow-up).
- [ ] canonical name shown with evidence link where curation exists
      (evidence link NOT shipped); predicted rows visibly marked as
      unconfirmed ✓ (badge-warn amber, dark-theme contrast pass 57dafe5)
- [ ] aggregate cross-check: curated count matches FHRS applied
      institution overlays — NOT YET RUN (needs FHRS-side comparison)
- [ ] originals byte-identical (frozen-plane regression check) —
      FHRS-side check, not re-verified here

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
- [ ] prod aggregates arrive with the first post-quota nightly sync
      (PENDING — cron 2026-12-25 00:15 UTC dispatches + verifies all five
      endpoints; ms01 replica already verified)

### O8 — Insights explorer (owner-approved 2026-12-24, shipped same day)
Dynamic cross-filtering overview replacing the static Insights charts.
Design approved in chat ("A + C — explorer now, time-first aggregates as
fast follow"); everything runs client-side over precomputed aggregates —
zero new D1 reads, zero new npm dependencies.

- **Cross-filter state machine** (`lib/crossfilter.ts`): one filter state
  (habitat / institution / state / keyword / month-range), every view
  aggregates with `except` its own dimension (a view never hides its own
  selection; clicking the selected value clears it), null-date projects
  excluded from month ranges but kept in totals. 18 vitest cases.
- **Explorer** (`components/CrossFilterExplorer.tsx`): habitat treemap,
  institution bars, month timeline (stacked areas over `by-month-dim.json`
  with Habitats/Institutions toggle + from/to range selects + ReferenceArea
  highlight; falls back to fact-table month bars until the aggregate
  exists), curation-state donut, keyword chips, runs×samples scatter,
  collapsible institution→habitat Sankey. Filter bar with removable chips
  + honest "Showing X of Y projects · runs · Tb" status line.
- **`by-month-dim.json`** (13th aggregate): one extra Saudi-scoped sync
  scan grouped by (month, center_name, accession, organism) → pivoted to
  {months, total, habitat, institution (top-15/month), state}; NULL
  organisms kept so month totals stay consistent with `by-month.json`;
  non-fatal wiring; worker + shim allow-lists; explicit sync.yml r2 put.
  ms01: 146 months (2011-12 → 2026-12), all-month total 46,045 = the
  explorer's run total exactly.
- **Slice table** (`components/ExplorerProjects.tsx`): "Projects in this
  slice" — dense table over the same fact table, sort (runs/samples/
  newest/title), 25/page pagination, expandable rows (ENVO habitat
  badges, taxon keyword chips, organisms, date range, ENA link),
  accessions link to /study?id=…, adaptive Gb/Mb sizes.
- Old insight cards + classic charts preserved in a collapsed `<details>`
  (nothing removed). Generated insight statements (`lib/insights.ts`)
  unchanged.
- Dark-theme contrast pass: badge-warn/badge-danger state badges, visible
  expand triangles, truncated institution axis labels (tooltip keeps full
  names). Start-here packs are text-only (no emoji).

Acceptance:
- [x] every explorer interaction CDP-verified on the ms01 replica:
      soil → 33 projects/5,083 runs; +month 2024-10 → 1 project/2,067
      runs; range 2017-08..2020-12 → 2 projects; reset restores 730/
      46,045/103.03 Tb; screenshots vision-verified (dark + light states)
- [x] gates: pytest (aggregate 14), vitest (25 files/150 tests incl. 18
      crossfilter + 4 institution-state), tsc, build
- [x] degradation honest: missing by-month-dim → fact-table bars, never
      a fake chart
- [ ] prod aggregates land with the first post-quota nightly sync
      (see O7 — pending)

### O9 — Publication linkage & impact (owner-approved 2026-12-24)
Links every Saudi BioProject to the papers that published/used it, with
citation counts — "where was this data published, and how much impact".

- **Sources (probed on real data, 10-project sample):** Europe PMC
  accession search = workhorse (~60% coverage; papers whose text mentions
  the accession — data-availability statements). NCBI elink bioproject→
  pubmed = formal links, sparse (0/2 probes) but authoritative; badged
  separately, never blurred with mentions. OpenAlex `cited_by_count` +
  Crossref fallback = citation counts per unique DOI. ENA study XML xrefs
  measured ~0% — skipped.
- **`sync/literature.py`** — offline, ZERO D1 reads (scope from
  `institution-projects.json` or the committed flat snapshot
  `sync/literature/saudi-projects.json`); injectable HTTP seams (offline
  tests); fail-soft per accession; polite rate limits (0.4s/0.25s);
  retries with linear backoff. Dedup by DOI (normalised) + PMID; source
  attribution merged per paper.
- **Serving:** `publications.json` aggregate → R2; allow-listed in the
  worker + shim (3-step); weekly `literature.yml` workflow (Sunday
  05:53 UTC, R2 put only, no D1; scope from R2 with snapshot fallback).
- **UI:** /study "Publications & impact" card — title links (DOI/PubMed),
  journal · year · citations, formal/mention badges, PubMed/PMC/DOI links,
  honest empty state ("absence of links is not absence of impact").
  Insights stat line: linked/papers/citations totals.

Acceptance:
- [x] 8 offline tests (sources merge, dedup, formal-only metadata,
      fail-soft, both scope shapes); pytest 127 total
- [x] live smoke (GB10): 3 accessions → 3/3 linked, 5 papers, 73 citations
- [x] full 730-run completes on ms01 — **327/730 linked · 474 papers · 19,982 citations** (2026-12-24);
      **prod: literature.yml run 51628357639 SUCCESS — identical numbers served from R2** (17:12 UTC)
- [x] /study card CDP-verified with real papers (PRJNA1061359 → desert-plant paper, mention badge, DOI/PubMed/PMC links)

### O10 — Collection-date lens (owner-approved 2026-12-24)

**Question:** can the harvest be unlocked from an open date other than 2011 — cover samples before that date?

**Finding (triple-verified):** there is NO date floor in the code — `fetch_country` requests every run with `country="Saudi Arabia"`. The archive itself starts 2011-12-13 (4 runs, one Streptococcus study): ENA country-tagged ≤2011 = 4; ENA location/title text search pre-2012 = 0; NCBI SRA "Saudi Arabia" 1990–2011 = 0. Saudi genomic data effectively did not exist in public archives before Dec 2011.
**Samples *collected* before 2011 ARE already harvested:** 175 Saudi samples with collection dates < 2011 (ENA portal level: 320 runs), oldest real 1990-10-26 — published 2016–2025, already inside the 47,206 Saudi runs. The timeline started at 2011-12 because it plots publication months.
**Data-quality finding:** `samples.collection_date` is free text and dirty — 22,413 Saudi samples (55%) carry garbage (empty strings, "restricted access", malformed years like 2922-08-23); only 18,560 have real dates.

**Shipped:**
- `by-collection-year` aggregate: one Saudi-scoped scan grouping by raw collection_date; deterministic Python normalisation (`_collection_year`: accepts YYYY/YYYY-MM/YYYY-MM-DD in [1900, current+1]; garbage → counted as unparsed, never silently dropped). Raw samples stay frozen — corrections are overlays, not mutations.
- `tests/test_collection_year.py`: 4 offline tests (normalisation rules, boundary years, counted-not-dropped, empty input).
- Timeline panel toggle: **Publication time** (existing stacked month view) ↔ **Sampling time** (bars per collection year, descriptive lens; cross-filters still apply to publication time; note shows the unparsed-run count).
- Allow-lists (worker + shim) + `sync.yml` R2 put line; nightly sync builds it.

- [x] 4 offline tests green
- [x] ms01: aggregate run builds by-collection-year.json — **52 year buckets (1900–2027), 39,338 dated runs, 7,868 unparsed counted**
- [x] CDP: Sampling time toggle renders 52 bars + note with real unparsed count
- [ ] Prod: nightly sync publishes by-collection-year.json (00:15 UTC cron 2026-12-25)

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