# PRD — KSADB (Kingdom of Saudi Arabia Sequencing Database)

| | |
|---|---|
| **Version** | 1.0 |
| **Date** | 2026-12-21 |
| **Status** | Draft for review — Phase 0 implemented on branch `improve/free-tier-resilience` |
| **Product** | https://ksadb.malarawi.sa |
| **Repo** | https://github.com/alarawms/ksadb |
| **Companion doc** | `docs/CRITIQUE.md` (full code review & gap analysis) |

---

## 1. Executive summary

KSADB is a serverless, zero-cost-infra operations catalog of every genomic sequencing run Saudi Arabia has submitted to NCBI SRA and ENA — roughly 48k runs, 840+ BioProjects, 42k biosamples, ~106 Tb of data — with dashboards, run-level search, organism/institution analytics, pathogen views, and semantic study discovery. It runs entirely on Cloudflare's free tier: static Next.js export on Pages, Pages Functions as the API, D1 (serverless SQLite) as the store, R2 for precomputed aggregates, Workers AI + Vectorize for semantic search, and a Python ETL on GitHub Actions as the nightly sync.

The product's defining constraint is that **the free tier is the architecture**: D1 meters 5M row-reads and 100k row-writes per day, and every design decision (edge caching, R2 aggregates, baked-in fallback snapshots, pacing caps, resume logic) exists to live inside those meters. The PRD treats quota as a first-class product requirement, not an implementation detail.

**Phase 0 (this document, branch `improve/free-tier-resilience`)** hardens what exists: test-gated deploys, abuse-resistant endpoints, a health/freshness signal, SEO, a generator for the fallback snapshot, generalized branch CI, and accessibility basics. **Phase 1** consolidates the dual data model onto the star schema and moves curation data into the database. **Phase 2** expands reach: downloads, citations, Arabic, partner API.

## 2. Vision & goals

**Vision:** the authoritative, always-on public reference for Saudi genomic sequencing activity — usable by researchers, institutions, and policy partners without a server to manage, a bill to pay, or an ops team to wake up.

**Goals**

- G1. Be the default place to answer "what has Saudi Arabia sequenced?" — accurately, freshly, and publicly.
- G2. Stay within Cloudflare free tier at 10× current traffic without code changes.
- G3. Degrade gracefully: when a quota closes, the site keeps serving real (stale) data instead of error pages.
- G4. Be discoverable and citable: indexed by search engines, linkable, and eventually downloadable and DOI-registered.
- G5. Be maintainable by one person: tests gate every deploy; curation data is editable without a code deploy (Phase 1).

**Non-goals**

- Not a primary archive: FASTQ files stay in NCBI/ENA; KSADB is metadata + analytics + discovery.
- Not a write system: data enters only via the nightly ETL; no user submissions in this PRD's horizon.
- Not real-time: daily freshness is the product's contract; sub-day latency is explicitly out of scope.

## 3. Users & personas

| Persona | Need | Primary surface |
|---|---|---|
| **Genomics researcher** (KSA or foreign) | "Which Saudi labs sequenced X organism / what's the national capacity trend?" | Explore, Insights, Export, API |
| **Institutional coordinator** (university/hospital) | "How does my center's submission volume compare?" | Institutions, Compare |
| **Public-health / pathogen surveillance** | "What AMR-relevant organisms are being sequenced nationally?" | Pathogens, search with pathogen filter |
| **Policy & partnership staff** | Credible national numbers for reports and MoUs; a stable API for partners | Dashboard, API v2, (Phase 2) downloads & DOI |
| **Site operator (the owner)** | Zero-ops, quota-safe, test-gated pipeline; visible freshness | CI, /api/health, freshness badge |

## 4. Current state (baseline, 2026-12-21)

**Live numbers:** v1 catalog 48,357 runs / 838 BioProjects / 42,577 biosamples / 106.5 Tb; v2 star-schema slice 43,790 runs / 749 studies / 38,114 samples. Data as of 2026-11-05 (v1) / 2026-10-28 (v2 watermark) at time of writing.

**Architecture**

```
NCBI SRA runinfo ─┐                          GitHub Actions (nightly 03:23 UTC)
                 ├─► sync/ (Python ETL) ──► D1 (SQLite) ──► aggregates ──► R2
ENA Portal API ───┘        │                     │                            │
                           │                     ▼                            ▼
                    embedded_entities      Pages Functions API ◄── edge Cache API
                           │                (search/stats/export/semantic)
                           ▼                            │
                    Workers AI (bge-small)               ▼
                           │                    Next.js 14 static export
                    Vectorize (studies-vec)      (Cloudflare Pages) + podman
                                                 local-dev stack
```

**Test/CI state before Phase 0:** 90 vitest + 65 pytest green locally; CI deployed on push to `main` **without running any tests**; preview workflow dead (hard-coded to a merged branch); no health endpoint; no sitemap/robots of our own; fallback snapshot regenerated by hand.

## 5. Scope

**In scope (Phase 0, implemented on this branch):** reliability, observability, abuse resistance, discoverability, CI integrity, accessibility basics — all free-tier-native, no new bindings, no schema changes.

**In scope (Phase 1):** v1 retirement path, curation tables, search-count precomputation, sync failure alerting, re-embed on change.

**In scope (Phase 2):** downloads, DOI, Arabic, partner API, monthly digest.

**Out of scope:** user accounts, write APIs, real-time ingestion, paid tiers, multi-region storage.

## 6. Functional requirements

MoSCoW: **M**ust (Phase 0) · **S**hould (Phase 1) · **C**ould (Phase 2).

### FR-1 Catalog & discovery (existing, protected)
- FR-1.1 **M** Run-level search across both catalogs with filters (organism, platform, institution, year range, source, flags) and pagination ≤200/page.
- FR-1.2 **M** All list views restricted to Saudi scope (ENA `country='SA'`); the store may hold the wider GCC slice, but no read path may leak non-Saudi rows.
- FR-1.3 **M** Detail pages: run record (with NCBI/ENA deep links), study, sample, institution, BioProject.
- FR-1.4 **M** Dashboards: summary stats, timeseries, top-N by organism/platform/institution, Saudi split, library strategies, WGS trend, human-vs-other, pathogens.
- FR-1.5 **M** CSV/JSON export of filtered results (≤50k rows).
- FR-1.6 **S** Semantic search (Workers AI embeddings + Vectorize) over study/sample/run metadata, SA-resolved at query time.
- FR-1.7 **S** NL query parsing (`/api/v2/parse-query`): free-text → filter JSON via LLM, allow-listed keys only.
- FR-1.8 **C** Collection (saved runs, localStorage) and Compare views — existing; keep working, no new scope.

### FR-2 Freshness & trust (Phase 0)
- FR-2.1 **M** `GET /api/health` returns `{status, data_as_of, checks}` — D1/R2/Vectorize/AI binding status plus the newest sync timestamp; cached 60s; **never returns 5xx** (a failed D1 probe yields `status:"degraded"`, not an error).
- FR-2.2 **M** Header freshness badge: "Data as of YYYY-MM-DD" normally; "DB degraded" when D1 is unreachable/quota-closed. Informational only — never blocks the page.
- FR-2.3 **S** Stale-data warning when `data_as_of` is >48h older than the current date.
- FR-2.4 **M** Fallback snapshot regeneration is scriptable: `python -m sync.harvest_fallbacks --base-url <site>` rewrites `functions/api/_lib/fallback-data.ts` from the live public API; CI warns when the file is >14 days old.

### FR-3 Abuse resistance (Phase 0)
- FR-3.1 **M** Per-IP rate limiting on the three expensive endpoints: `/api/search`, `/api/v2/search` (30 req/min each), `/api/export` (6 req/min). Blocked requests get 429 + `Retry-After` + a human message.
- FR-3.2 **M** The limiter is **fail-open**: cache misses, missing `cf-connecting-ip`, or any cache error resolve to "allow". It throttles abuse; it is never an availability risk.
- FR-3.3 **M** Zero additional quota: counters ride `caches.default` (the same substrate as response caching). No KV, no D1 writes, no new bindings.
- FR-3.4 **S** Document the limiter in README; revisit limits only with analytics data (FR-4.3).

### FR-4 Discoverability (Phase 0)
- FR-4.1 **M** `sitemap.xml` covering all 11 public routes, regenerated at build time.
- FR-4.2 **M** Own `robots.txt`: allow all crawlers on pages, **disallow `/api/`** (crawler traffic on search endpoints burns read quota), reference the sitemap.
- FR-4.3 **M** Root metadata: title template, description, keywords, OpenGraph, Twitter card, canonical URL.
- FR-4.4 **C** Cloudflare Web Analytics (free, cookie-less) to inform FR-3.4 and Phase 2 prioritization.

### FR-5 CI integrity (Phase 0)
- FR-5.1 **M** `main` deploys are gated: typecheck + vitest + pytest must pass before build/deploy.
- FR-5.2 **M** Every non-`main` branch push gets the same gate plus a per-branch Pages preview deployment (replaces the dead `portal-v2`-only workflow).
- FR-5.3 **S** Migrations remain applied *after* Pages deploy (established lesson: a quota-blocked migration must never block code).

### FR-6 Accessibility (Phase 0)
- FR-6.1 **M** Skip-to-content link; `aria-current="page"` on nav; labeled search input with `role="search"`; `id="main"` landmark.
- FR-6.2 **S** WCAG AA contrast audit of both themes (Phase 1).

### FR-7 Data model consolidation (Phase 1)
- FR-7.1 **S** ~~Rebuild v1 `runs` ENA rows inside D1 from the star schema (`INSERT … SELECT`, one batch)~~ **Corrected 2026-12-21:** D1 meters *row operations*, not statements — an in-D1 rebuild of ~44k rows would cost ~88k writes/day, worse than the status quo. Shipped instead: `refresh-v1`, a nightly **incremental** refresh pushing only ENA rows whose portal `last_updated` moved past a watermark (measured churn: ~25 rows/week vs ~47k full re-push). Full pull retained weekly for NCBI-only rows and self-healing.
- FR-7.2 **S** Curation tables: `pathogen_taxa`, `institution_aliases`, `country_aliases` in D1; sync reads them; owner edits rows without a deploy.
- FR-7.3 **S** Precomputed per-filter-hash search counts in R2 (same pipeline as aggregates); live `COUNT(*)` only for novel filters.
- FR-7.4 **S** Re-embed entities whose content hash changed (title/abstract updates).
- FR-7.5 **C** Retire v1 API + pages once UI consumers migrate to v2.

### FR-8 Reach (Phase 2)
- FR-8.1 **C** Nightly SQLite dump → R2 + a Download page (the whole catalog, a few MB).
- FR-8.2 **C** Zenodo DOI for versioned snapshots (citable dataset).
- FR-8.3 **C** Arabic: at minimum an Arabic `/about` methodology page + Arabic meta; full i18n toggle stretch.
- FR-8.4 **C** Partner API: stable `/api/v2`, optional API keys, documented OpenAPI spec.
- FR-8.5 **C** Monthly digest Worker ("KSA sequencing this month") — free cron triggers.

### FR-9 Community curation flags (Future — blocked on user accounts)
- FR-9.1 **C** Users can flag a bioproject, sample, or study for curation review — "this looks wrong", "annotation needed", "follow up with the submitter" — with a short reason. A flag is a write event tied to an account, not a change to the record.
- FR-9.2 **C** Curator triage queue: a private view of flagged records with reason and status, for the owner to work through. The human side of the FHRS curation overlay — originals stay frozen; a flag is a review request, never a silent edit.
- FR-9.3 **C** Prerequisite: user logins and a user space, explicitly out of scope today (§5). Until those exist a flag cannot be tied to an accountable identity, so this stays roadmap-only.

## 7. Non-functional requirements

### NFR-1 Free-tier budget (the core constraint)

Verify current limits in the CF dashboard; figures as commonly published for the free plan:

| Resource | Free limit | KSADB consumption (est.) | Headroom strategy |
|---|---|---|---|
| D1 row **reads** | 5M/day | Cached endpoints ≈0; search scans only on cache miss; fallback serves when closed | R2 aggregates, Cache API, fallback snapshots, rate limiter |
| D1 row **writes** | 100k/day | nightly: refresh-v1 ~4–25 rows (measured) + v2 incremental ≤40k paced; weekly full pull ~47k (Sunday) | **FR-7.1 cut nightly v1 writes ~47k → single digits**; pacing caps already in place |
| D1 storage | GB-scale | ~48k + ~44k rows, small | Monitor; v1 retirement halves it |
| Workers requests | 100k/day | Static site ≈0 Functions; API only | Cache-hit responses still count as requests — keep TTLs |
| Pages builds | 500/month | ~30/mo (daily-ish deploys + branch previews) | Branch previews are the main consumer; acceptable |
| R2 | 10 GB + ops/month | 8 aggregate JSONs + (Phase 2) SQLite dumps | Negligible |
| Workers AI | 10k neurons/day | Embed query + nightly embed batch (≤5k×3 entities) + parse-query LLM | Incremental embedding only |
| Vectorize | Limited free quota | One index, ~tens of thousands of vectors | SA-only embedding keeps it small |
| KV | 100k reads / 1k writes /day | **Not used** — Cache API chosen deliberately (FR-3.3) | — |
| Cache API | Bundled with Workers | Response cache + rate-limit counters | No separate meter |

**Rule for every new feature:** does it read D1 per request? If yes, it must ship with a caching/precompute/fallback plan, or it doesn't ship.

### NFR-2 Reliability & degradation matrix

| Failure | Behavior | User sees |
|---|---|---|
| D1 read quota closed | Aggregate endpoints serve fallback snapshot (`x-ksadb-cache: FALLBACK`); search/export/detail return 503 with explanation; UI retries with backoff (~45s) then shows the message | Stale-but-real dashboards; honest 503 on search |
| D1 write quota closed | Nightly sync fails loudly in Actions (Phase 1: + alert); site keeps serving previous data | Freshness badge ages → warning (FR-2.3) |
| R2 aggregates missing | `/api/v2/stats/*` → 404 "not built yet"; v1 stats still work from D1/cache | Partial degradation |
| Vectorize/AI down | Semantic search 503; keyword search unaffected | Feature-level degradation |
| Rate-limit abuse | 429 + Retry-After on the abused endpoint only | Throttled attacker, unaffected users |
| Cache eviction | Rate-limit counters undercount (fail-open); response cache rebuilds | Invisible |
| Migration blocked | Code deploys anyway (ordering rule FR-5.3) | New code, old schema until migration retries |

### NFR-3 Performance
- First load: static export, shared JS ~87 kB + page chunks; no server render needed.
- API p50 target: <150ms cache-hit; cache-miss search <2s on 48k rows.
- Nightly sync completes within the Actions window; v2 pacing cap tunable via `V2_MAX_RUNS`.

### NFR-4 Security
- Parameterized SQL on every path (existing invariant — preserved by all new code).
- Saudi scope enforcement is a hard invariant on every read path (existing invariant — preserved).
- LLM output (`parse-query`) is allow-list-filtered before touching SQL.
- No secrets in repo; CI uses GitHub secrets; `.dev.vars` gitignored.
- Rate limiting is defense-in-depth against quota drain, not an auth boundary.

### NFR-5 Maintainability
- Every deploy passes: typecheck, vitest, pytest (FR-5.1).
- Generated artifacts (`fallback-data.ts`) have in-repo generators; CI warns on staleness.
- Local dev parity via podman stack (existing) — extended seams documented in README.
- Docs live in `docs/` (PRD, this review); code comments keep explaining *why*.

### NFR-6 Accessibility & i18n
- Phase 0: skip link, landmarks, aria-current, labeled controls (FR-6.1).
- Phase 1+: AA contrast audit; Arabic content strategy (FR-8.3).

## 8. API surface (post-Phase 0)

| Endpoint | Method | Notes |
|---|---|---|
| `/api/health` | GET | **New.** Binding status + `data_as_of`; cached 60s; never 5xx |
| `/api/search` | GET | Rate-limited 30/min/IP |
| `/api/v2/search` | GET | Rate-limited 30/min/IP |
| `/api/export?format=csv\|json[&v2]` | GET | Rate-limited 6/min/IP; ≤50k rows |
| `/api/records/{acc}` · `/api/projects/{acc}` · `/api/samples/{acc}` · `/api/institutions/{name}` | GET | Detail endpoints, cached, 503-on-quota with message |
| `/api/stats/*` (summary, timeseries, top, saudi-split, library-strategies, wgs-trend, human) · `/api/pathogens` · `/api/search/facets` | GET | Cached 6h; fallback snapshots |
| `/api/v2/stats/{aggregate}` | GET | R2-backed aggregates (summary, by-month, by-country, by-region, by-organism, by-submitter, by-platform, by-strategy) |
| `/api/v2/search/facets` · `/api/v2/studies/{acc}` · `/api/v2/semantic` (POST) · `/api/v2/parse-query` (POST) | GET/POST | Star-schema + AI features |
| `sitemap.xml` · `robots.txt` | GET | **New.** Build-time static |

## 9. Data & sync specification (unchanged invariants + Phase 1 deltas)

**Invariants (do not break):**
1. Saudi scope: `samples.country = 'SA'` on every v2 read; GCC-wide storage is deliberate.
2. Watermark (`sync_meta.v2_last_sync`) advances only after a successful, uncapped push.
3. Batch statements apply as a strict prefix → resume de-dup is FK-safe.
4. Aggregates are regenerated nightly and pushed to R2 under `aggregates/<name>.json`; endpoints serve them without touching D1.

**Phase 1 deltas:** v1 ENA rows rebuilt in-D1 from star schema (FR-7.1); curation tables (FR-7.2); filter-hash count cache (FR-7.3); content-hash re-embedding (FR-7.4).

## 10. UX requirements

- Freshness is visible everywhere numbers are (FR-2.2) — trust is the product.
- Degradation is explained, not hidden: 503 bodies carry human messages; the UI surfaces them (existing `useQuery` behavior preserved).
- Keyboard/screen-reader path through nav and main content (FR-6.1).
- Dark/light theme (existing) preserved; badge colors respect theme variables.

## 11. Observability & operations

| Signal | Mechanism | Phase |
|---|---|---|
| Binding health | `/api/health` | 0 ✅ |
| Data freshness | Header badge + `data_as_of` | 0 ✅ |
| Snapshot staleness | CI warning >14 days | 0 ✅ |
| Sync failure alerts | GitHub issue / webhook on `failure()` | 1 |
| Usage analytics | CF Web Analytics | 1 (C) |
| Quota headroom | (future) `/status` page with D1 usage estimates | 2 |

**Runbooks:** regenerate fallback snapshot (`python -m sync.harvest_fallbacks --base-url https://ksadb.malarawi.sa`, commit); local full loop (podman README); migration retry (re-run deploy workflow).

## 12. Success metrics

| Metric | Baseline (2026-12-21) | Target |
|---|---|---|
| Deploys passing full test gate | 0% (ungated) | 100% |
| Quota-closed incidents served without error pages | partial (aggregates only) | all aggregate + detail endpoints |
| Search engine indexing | homepage only | all 11 routes + sitemap |
| Nightly D1 write consumption | ~47k (v1) + ≤40k (v2) | **measured after FR-7.1:** nightly v1 = 4–25 rows (25-row weekly churn on the 47,340-row slice); weekly full pull ~47k on Sunday |
| Abuse events (429s) per week | n/a (no limiter) | measured, >0 proves value |
| Fallback snapshot age | untracked | ≤14 days, CI-enforced warning |
| Test count | 90 + 65 | 107 vitest + 91 pytest (Phase 1 Tasks 1–6), growing |

## 13. Roadmap

| Phase | Contents | Gate |
|---|---|---|
| **0 — this branch** | FR-2, FR-3, FR-4, FR-5, FR-6 + harvester + tests | All tests green; preview deploy verifies on CF |
| **1** | FR-2.3, FR-7.1–7.4, sync alerting, analytics (C), AA audit | v1 write reduction measured in D1 metrics |
| **2** | FR-8.x (downloads, DOI, Arabic, partner API, digest) | Public interest signals (analytics, citations) |
| **3 — future** | FR-9.x community curation flags (users flag bioprojects / samples / studies for review) | User logins + user space shipped (out of scope today, §5) |

## 14. Risks & mitigations

| Risk | Likelihood | Impact | Mitigation |
|---|---|---|---|
| Rate-limit false positives (NAT/CGNAT office IPs) | Medium | Low — limits are generous; fail-open | 30/min is 2× a heavy human session; revisit with analytics |
| Cache-API counters undercount bursts | Certain (by design) | Low — bias is toward allowing | Documented; KV upgrade path noted if abuse persists |
| Fallback snapshot rots | Medium | Medium — stale-but-real is still useful | Generator + CI warning (FR-2.4) |
| Branch previews eat Pages builds | Low | Low — ~30/mo used of 500 | Drop previews to PR-only if needed |
| v1 retirement breaks CSV-export compatibility | Medium (Phase 1) | Medium | `RUN_FIELDS` order contract already documented in `columns.ts`; keep export headers stable |
| ENA portal limit-cap truncation | Low | Medium — silent partial sync | Existing ≥100k warning; Phase 1 adds count-vs-watermark sanity check |
| Free-tier limit changes by CF | Low | High | NFR-1 table flagged "verify in dashboard"; caching layers absorb most changes |

## 15. Open questions (for the owner)

1. **Arabic depth:** full i18n toggle vs. Arabic content pages only? (Affects Phase 2 sizing.)
2. **Partner API:** is there a known MoU partner asking for programmatic access? (Determines whether FR-8.4 is real or speculative.)
3. **Download format preference:** SQLite dump vs. Parquet vs. both? (Phase 2.)
4. **Rate-limit numbers:** keep 30/6 per minute, or set after analytics data arrives?

## 16. Appendix — Phase 0 change inventory

**New:** `functions/api/health.ts`, `functions/api/_lib/health.ts` (+test), `functions/api/_lib/ratelimit.ts` (+test), `components/FreshnessBadge.tsx`, `app/sitemap.ts`, `app/robots.ts`, `sync/harvest_fallbacks.py` (+test), `docs/PRD.md`, `docs/CRITIQUE.md`.

**Modified:** `functions/api/search.ts`, `functions/api/v2/search.ts`, `functions/api/export.ts` (rate-limit wiring), `functions/api/_lib/db.ts` (`json()` headers param), `functions/api/_lib/cache.ts` (export cache resolver), `app/layout.tsx` (metadata), `components/AppShell.tsx` (a11y + badge), `.github/workflows/{deploy,preview,sync}.yml`, `README.md`.

**Untouched (deliberately):** all sync pipeline behavior, schema/migrations, podman stack, fallback data content, v1/v2 endpoint logic.