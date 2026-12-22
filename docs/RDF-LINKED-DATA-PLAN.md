# KSADB Ontology & RDF / Linked-Data Plan — "best possible scenario" (REV 2)

Goal: make every aggregated datum in KSADB FAIR — findable, accessible, interoperable,
reusable — as RDF, **with a local knowledge graph that can be queried, explored for
concept linkage, and used to find gaps** — without adding cost now and without leaving
the Cloudflare free tier for the public site. Branch target: `feat/rdf-linked-data`.

## 0. Revision (2026-12-22, owner direction)

Not all data is RDF-linked yet, and the owner wants more than static dumps:
a **local RDF store** (extra hosting cost deferred to a later stage) that supports
(a) concept-linkage discovery, (b) SPARQL querying, (c) a knowledge graph summarizing
the current state of the data, and (d) **gap identification** (what is unlinked,
unresolved, or missing → improvement areas). The public Cloudflare site stays
static-first; the live store and KG tooling run on ms01 (tailnet, free).

## 1. Architecture (two planes)

**Public plane (Cloudflare free tier, unchanged from REV 1):** nightly RDF artifacts
in R2, content-negotiated `/id/*` URIs, static vocab/SKOS files, citable Zenodo dumps
(later stage).

**Local plane (ms01, new):** a triple store + knowledge-graph tooling:
- **Store**: Apache Jena Fuseki (image `stain/jena-fuseki`) with **TDB2** persistent
  storage + built-in full-text search (Lucene). Chosen over Oxigraph/GraphDB for
  homelab maturity, plain SPARQL-1.1, and zero license friction. Alternative if
  resource-tight: single-binary Oxigraph.
- **Network**: tailnet-only (`ksadb-kg` service, port 3030), no public exposure;
  Traefik route `kg.alarawms.com` optional later for tailnet users.
- **Load pipeline**: `sync rdf` writes Turtle chunks into a shared volume; nightly
  job POSTs SPARQL UPDATE `INSERT DATA` deltas (study/run/sample/vocab/aggregate);
  weekly full reload (`DELETE ALL` + chunked re-insert) to heal drift.
- **KG surface**: a new `/knowledge-graph` page in the KSADB app (ms01 dev instance
  first): SPARQL-driven concept browser, neighbor exploration, graph view
  (cytoscape.js), and **gap reports** (below). Public site gets only the *published
  summary* of the same graphs (static JSON → R2), so the public dashboard benefits
  without exposing the store.

## 2. Knowledge-graph content (what the store holds)

- Full entity graph: studies, runs, samples, submitters, institutions, organisms,
  countries/regions — with `ksadb:` + reused BioModel/Dcat/Taxonomy/GeoNames/ENVO/PROV
  vocabulary (REV 1 §3 classes unchanged).
- **Linkage edges that matter for discovery**: run→study→sample→organism→taxon,
  run→platform/strategy, sample→geo, submitter→institution (curated), organism→
  ENVO environment (metagenomes), pathogen↔study (curation), study→publication (when
  present), sameAs cross-DB links (ENA/BioSample/NCBI Taxonomy).
- **Aggregate summary graphs** (small, always-current): counts by country/organism/
  platform/month; linkage-coverage stats; freshness watermarks.

## 3. Gap analysis — the "identify gaps & improvement areas" deliverable

Pre-built SPARQL gap reports (each = one query + a human-readable interpretation),
run nightly against the store, rendered on /knowledge-graph/gaps and published as a
static summary for the public site:

1. **Taxonomy resolution rate** — runs whose organism string resolves to no curated/
   NCBI taxon (string-vs-taxon coverage per organism class).
2. **Institution mapping coverage** — submitters not mapped to any institution
   (curation.py queue size, by volume).
3. **Study completeness** — studies without publications, without BioSample links,
   without ENVO environment (metagenomes), without geo resolution.
4. **Temporal coverage gaps** — months/scopes with zero submissions; per-province
   sparse-coverage map.
5. **Pathogen linkage** — curated pathogen detections not tied to any study/run
   (orphan curation hits).
6. **Alias/ synonym health** — SKOS concepts with no alt labels or with colliding
   preferred labels (curation quality).
7. **Linkage density** — per entity type: edges/entity, sameAs coverage, dangling
   references — the KG's own health score.
8. **Data-volume anomalies** — runs with 0 reads / missing SIZE (the "—" rows from
   the UI audit) quantified per study, as a fetch-quality signal.

Each gap maps to a concrete improvement action (curate alias X, fetch BioSample Y,
request province Z from submitter W) — the report is a work queue, not just a chart.

## 4. Design principles

1. **Reuse, don't invent.** Align with existing vocabularies so KSADB plugs into the
   INSDC/LOD cloud instead of sitting in a namespace of one:
   - **Dcat + schema.org + DCT/FOAF**: catalog, datasets, distributions, license, dates.
   - **EMBL BioModel / BioSamples** (`biosample:`, `biomodel:`): the community model for
     sequencing metadata — align property names where they exist.
   - **NCBI Taxonomy** (`ncbi:taxonID` + `sameAs` links), **GeoNames** (countries/regions),
     **ENVO** (environmental context — the corpus is metagenome-heavy: coral, soil,
     marine, sediment; ENVO classes describe these directly).
   - **PROV-O**: provenance of every sync generation (watermark → activity → entities).
   - **SKOS**: the curation tables (7 pathogens, 29 institutions, 9 countries, aliases)
     become published concept schemes — curation rules become linked data for free.
2. **Stable, dereferenceable URIs** with content negotiation (HTML for browsers, Turtle
   for agents) — the same identifier links people and machines.
3. **Static-first serving**: generate RDF nightly into R2; serve as plain files (zero
   D1 quota, CDN-cached). On-demand generation only for single entities, write-through
   cached.
4. **Honest SPARQL story**: no hosted triple store on the free tier. Publish citable
   dumps + document how to load them into any store; optional browser-side SPARQL over
   the JSON-LD dump for casual users.

## 5. URI scheme

| Entity | URI | Resolution |
|---|---|---|
| Run | `/id/run/{accession}` | 303 → `/run?accession=…` (HTML) or Turtle |
| Study | `/id/study/{accession}` | 303 → study page / Turtle |
| Sample | `/id/sample/{accession}` | Turtle + 303 |
| Submitter | `/id/submitter/{id}` | Turtle + 303 |
| Institution | `/id/institution/{slug}` | Turtle + 303 |
| Organism | `/id/taxon/{name-or-taxid}` | Turtle + 303, `sameAs` NCBI Taxonomy |
| Catalog | `/id/catalog` | dcat:Catalog of the whole archive |
| Aggregates | `/id/aggregates/{slice}` | summary graphs (by-country, by-organism, by-month…) |
| Vocabulary | `/vocab/ksadb.ttl`, `/vocab/skos/*.ttl` | static files |

## 6. Generation pipeline (nightly, inside the existing sync)

New `sync rdf` subcommand reads the star schema + curation tables + aggregates and emits:

- `rdf/ksadb-catalog.ttl` — one dcat:Dataset per country scope with distributions
  (ENA search URL, BioSample search URL, export endpoint, API endpoint).
- `rdf/studies/{accession}.ttl` — 774 studies, one file each (~1–2 KB).
- `rdf/runs/{aa}/{accession}.ttl` — chunked two-level dirs; nightly writes ONLY the
  delta runs (~25 files → R2 Class-A ops stay far under the 1M/month free tier);
  weekly full re-dump (47k PUTs ≈ 200k Class-A/month budget).
- `rdf/aggregates.ttl` — summary graph straight from the aggregates JSON:
  counts by country/organism/platform/month as triples (zero D1 cost).
- `vocab/ksadb.ttl` — the KSADB ontology itself (classes: ksadb:Study, ksadb:Run,
  ksadb:Sample; object properties: ksadb:hasRun, ksadb:sequencedOn, ksadb:hasPlatform,
  ksadb:hasStrategy, ksadb:geoScope, ksadb:curatedAs…).
- `vocab/skos/{pathogens,institutions,countries}.ttl` — SKOS concept schemes from the
  curation tables (preferred labels, alt labels, broader/narrower where derivable).
- Serializations: **Turtle** (canonical) + **JSON-LD** (API/dump) + optional N-Quads.
- Provenance on every graph: `prov:wasGeneratedBy` (sync activity + watermark),
  `dct:modified`, `dct:accrualPeriodicity` (nightly), `dct:license` (CC BY 4.0 —
  ENA metadata is open), `dct:publisher` (SHAMS / KSA).

## 7. Serving — public plane (Cloudflare free tier)

- **Static**: nightly artifacts → R2 (`ksadb-rdf` prefix) → Pages Functions route
  `/rdf/*` and `/vocab/*` with correct MIME (`text/turtle`, `application/ld+json`)
  and immutable cache headers. Cost: R2 reads (not D1), CDN-cached, ~free.
- **On-demand single entities**: `/api/rdf/run/{acc}` reads 1 row from D1, renders
  Turtle, caches 30 min in `caches.default` AND writes through to R2 → repeat hits are
  R2-only. Same quota-safe pattern as existing endpoints (bounded, cached, Saudi-scoped).
- **Content negotiation**: `/id/*` Functions check `Accept`; text/html → 303 to the
  Next.js page; text/turtle|application/ld+json → generated/serialized RDF.
- **Bulk dump for reuse**: weekly N-Quads/Turtle bundle + JSON-LD export served from
  R2; publish to **Zenodo** (concept DOI + versioned DOI) so the Linked Data is
  citable and survives even if this project doesn't. This is the single highest-value
  interoperability step on a free tier.
- **SPARQL**: documented recipes (load the dump into Apache Jena Fuseki / Blazegraph /
  GraphDB locally; or `rosdal`/`sparqljs` in-browser over the JSON-LD dump). If the
  project outgrows the free tier, a hosted endpoint becomes a Phase-2 decision.

## 8. Cross-database linking (the actual LOD payoff)

Every run entity carries `sameAs`/`owl:sameAs`-style links out:
- ENA: `https://www.ebi.ac.uk/ena/browser/view/{run}`
- BioSample: `https://www.ncbi.nlm.nih.gov/biosample/{sample}`
- NCBI Taxonomy for organisms; GeoNames for countries/regions.
KSADB becomes a hub node in the INSDC metadata cloud rather than an island — search
engines and LOD browsers can traverse into it.

## 9. Delivery increments (REV 2 order — local plane first)

1. `sync rdf` core: catalog + studies + samples + aggregates + vocab SKOS (static
   artifacts, nightly) — no UI, no store; validates the graph model end to end.
2. ms01 store: Fuseki container + TDB2 volume + nightly delta loader + weekly full
   reload; SPARQL endpoint tailnet-only; smoke-test queries per entity type.
3. Gap reports: the 8 SPARQL queries from §3 as runnable files + a nightly
   `gaps-summary.json` (counts + work-queue items).
4. `/knowledge-graph` page (ms01 dev instance): concept browser, neighbor
   exploration, cytoscape.js graph view, gap dashboard.
5. Public plane: R2 static artifacts + content-negotiated `/id/*` + summary JSON
   published for the public dashboard/insights.
6. UI integration: "Download RDF/TTL" on run/study pages; organism chips link to
   `/id/taxon/…` (ties into UX plan P3).
7. Validation in CI: rdflib/pyshacl shape tests (every generated graph parses;
   taxonomy links resolve; license/provenance present).
8. DEFERRED (owner call + cost): Zenodo DOI deposits, public/hosted SPARQL, LoD
   Cloud participation.

## 10. What we deliberately do NOT do

- No PUBLIC hosted SPARQL endpoint for now — the store lives on ms01 (tailnet) and
  public hosting is a later-stage decision with cost.
- No per-run on-demand generation without caching (D1 read amplification).
- No RDF for raw sequence data — metadata only (we store no reads; that's the
  archive's design principle).