# KSADB UI/UX Audit & Enhancement Plan — 2026-12-22

Branch: `feat/uiux-discovery-refresh` · Audit basis: headless-Chromium screenshots of the
ms01 real-data instance (1440×1600, virtual-time 20s) for /dashboard, /search, /explore,
/collection, /compare, /insights, /pathogens, /samples.

## 1. Audit findings

### Search & Explore (the core discovery surfaces)
Both pages share one filter card + one dense table. Strengths: clear sidebar nav, grouped
filters, high density, sticky Collection footer. Weaknesses (user complaint: "not rich",
weak discovery/navigation):
- **Monotone text wall**: no visual differentiation; near-duplicate rows (same study,
  submitter, date) dominate the first screen with no grouping.
- **No sort affordances** (no arrows, no visible current sort) and **no pagination /
  load-more cues** despite 47k+ results.
- **Facet counts missing** everywhere except COUNTRY — users can't gauge result volumes
  before committing to a filter → trial-and-error.
- **Redundant fields**: ORGANISM and HOST both free-text organism names; unclear roles.
- **No inline preview**: opening each record is the only way to learn more.
- **Three overlapping search paths** (global top-bar, NL bar, TEXT field) with no guidance.
- Missing values ambiguous: "—" (SIZE) and "0" (READS) unexplained.

### Dashboard (landing)
Good skeleton: hero search → 5 KPI cards → 4 feature cards → trend chart → bar charts.
- **Charts render EMPTY** (axes/labels/gridlines but no marks) — data is present (labels
  list real organisms/submitters) so marks fail to draw; investigate rendering timing vs.
  real bug. Top submitters shows **duplicate KAUST entries** (data-quality issue).
- Big dual-axis trend chart has **no title or legend** (left axis counts vs right axis GB).
- Feature cards are static text with no CTAs into the workflows they describe.
- Redundant search inputs (top bar + hero).

### Collection (the "bucket")
- Empty state = one sentence on a black canvas; **no CTA button**, no illustration, no
  preview of the populated state or export workflow.
- **No counter badge** on the nav item; no progress feedback while selecting.
- No bulk affordances: select-all, per-item remove, dedupe, notes, named collections.
- Export-readiness cues absent (formats, limits, validation).

### Cross-cutting
- Low-contrast axis/label text on dark theme; focus states not visible; color-only cues.
- Date inputs mm/dd/yyyy ambiguous for a Saudi audience.

## 2. Enhancement plan (work items, in delivery order)

### P1 — Discovery basics (Search/Explore)
1. **Facet counts** on every dropdown (platform, strategy, submitter, top-N organism,
   top-N country) from a nightly `facets.json` aggregate → R2 → UI (zero D1 quota).
2. **Sortable columns** with visible sort state; server-side ORDER BY where indexed
   (published_dt), client-side sort of current page otherwise; document the cap.
3. **Pagination controls**: page X of Y, page-size selector, jump-to-page; respects the
   10k deep-paging cap with honest messaging.
4. **Study-grouped results**: collapse N runs of one study into a summary row
   ("PRJNA… — coral metagenome, KAUST, 142 runs") with expand; kills the duplicate wall.
5. **Inline preview drawer**: row click opens a side panel (metadata summary, semantic
   similarity hits, add-to-collection) instead of full navigation.
6. **One search path**: merge top-bar + NL bar into the single primary search; move the
   TEXT field into an "advanced" toggle.
7. Missing-value semantics: tooltips on "—", muted badge on 0-reads.

### P2 — Collection (bucket) UX
8. Nav **badge counter** + persistent selection across pages; quick-add buttons on
   detail pages and hover-add on result rows.
9. Rich empty state (CTA "Browse runs to add"); populated state = manageable table:
   per-row remove, per-item note, group-by-study, **dedupe detection**, **named
   collections** (save/load, JSON export/import), manifest export (accessions.txt,
   CSV, sra-tools, samplesheet).
10. Export-readiness cues: item count, size estimate, format preview.

### P3 — Visual richness & accessibility
11. Color chips for platform/strategy; italic species + taxonomy links; friendly labels
    for raw codes (ILLUMINA → Illumina, etc.).
12. Dashboard: fix empty charts, add titles/legends, dedupe submitters, CTA buttons on
    feature cards.
13. Density toggle (comfortable/compact) + sticky column headers.
14. Onboarding: first-visit tips + curated "start here" collections (MERS surveillance,
    coral-reef monitoring, AMR pathogens…).
15. A11y pass: focus-visible states, contrast, keyboard table nav, ARIA on the
    collection bar, locale-consistent date formats.

### Testing protocol (per increment, on ms01)
- `npm run build` gate locally; rsync → ms01; rebuild `ksadb-pages` image; restart.
- Headless-Chromium screenshot diff vs. this audit's baseline (pipeline proven 2026-12-22).
- Playwright/vitest where components have tests; no D1 quota cost (local d1-shim).

### Deployment (after ms01 sign-off)
- Merge to main → `deploy.yml` (test → Pages deploy → migrations) — unchanged flow.
- New R2 aggregate keys ship with the nightly sync (`facets.json`); schema-only D1
  changes via the existing quota-safe migration step.

## 3. Out of scope here
RDF/linked-data layer → separate branch `feat/rdf-linked-data`
(see `docs/RDF-LINKED-DATA-PLAN.md`).