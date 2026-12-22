# KSADB Ontology & RDF / Linked-Data Plan — "best possible scenario"

Goal: make every aggregated datum in KSADB FAIR — findable, accessible, interoperable,
reusable — as RDF, **without leaving the Cloudflare free tier and without adding any
server**. Branch target: `feat/rdf-linked-data`.

## 1. Design principles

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

## 2. URI scheme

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

## 3. Generation pipeline (nightly, inside the existing sync)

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

## 4. Serving (Cloudflare free tier)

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

## 5. Cross-database linking (the actual LOD payoff)

Every run entity carries `sameAs`/`owl:sameAs`-style links out:
- ENA: `https://www.ebi.ac.uk/ena/browser/view/{run}`
- BioSample: `https://www.ncbi.nlm.nih.gov/biosample/{sample}`
- NCBI Taxonomy for organisms; GeoNames for countries/regions.
KSADB becomes a hub node in the INSDC metadata cloud rather than an island — search
engines and LOD browsers can traverse into it.

## 6. Delivery increments

1. `sync rdf` core: catalog + studies + aggregates + vocab (static, nightly) — no UI.
2. On-demand entity endpoints + content negotiation on `/id/*`.
3. Delta/weekly run dumps + R2 write-through caching.
4. Zenodo deposit automation + dump index page (`/rdf`).
5. UI integration: "Download RDF/TTL" buttons on run/study pages; `/id/taxon` links
   from organism chips (ties into P3 work items).
6. Validation: `pyshacl`/`rdflib` shape tests in CI (every generated graph parses;
   taxonomy links resolve; license/provenance present).

## 7. What we deliberately do NOT do

- No hosted triple store / SPARQL endpoint on the free tier (server cost, quota risk).
- No per-run on-demand generation without caching (D1 read amplification).
- No RDF for raw sequence data — metadata only (we store no reads; that's the archive's
  design principle).