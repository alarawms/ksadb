# KSADB — Product Truth

## What it is
KSADB (KSA Sequencing Database) is the open catalog of Saudi genomic sequencing
submissions, harvested from the public ENA and NCBI SRA archives and scoped hard to
`country = SA`. It turns ~47k public runs into a trustworthy national lens: harmonized
institutions, ontology-mapped organisms, publication linkage, and sampling timelines.

## Who it serves
- Saudi researchers and students (search, browse, compare runs/samples)
- National institutions (AMR surveillance, public health, biotech programs)
- The general public (open data page — every aggregate downloadable, zero keys)
- International partners (SHAMS, ministry delegations) — credibility through honest data

## What it must never do
- Mutate original data. Curation is an overlay; raw archives stay frozen and citable.
- Silently drop garbage. Unparseable fields are counted and surfaced ("unparsed_runs"),
  never hidden.
- Spend metered resources at serve time. Cloudflare free tier only: every read path is a
  precomputed R2 aggregate; zero live D1 on public views.
- Guess. Unknown institution names get no badge; unknown values are shown raw.

## Surfaces (mode: Operate, with Read moments)
dashboard · explore · insights · collection · search · samples · pathogens · genomes ·
human · compare · institution · data (open data) · follow · study/[accession]

## Facts the UI states plainly
- Scope: Saudi Arabia (ENA country=SA)
- Data: ENA / NCBI SRA public archives, nightly incremental + Sunday full harvest
- Publications: 327/730 projects linked · 474 papers · ~20k citations (weekly refresh)
- License: code GPL-3.0-or-later (The Wisdom Servant); data keeps ENA/NCBI terms

## Technical constraints the design must respect
- Next.js static export + Cloudflare Pages/Functions; ms01 replica serves the same build
- Two themes (dark default, light) via `data-theme`, WCAG AA contrast in both
- No paid dependencies; no external font CDN at runtime (self-hosted at build)
- Arabic content may appear (institution names, study titles) — RTL-tolerant