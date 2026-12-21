# KSADB Code Review & Gap Analysis

**Date:** 2026-12-21 · **Scope:** `main` @ `2e15e42` (portal-v2 merged) · **Reviewer:** Hermes agent
**Constraint under review:** everything runs on Cloudflare **free tier** (Pages, Functions, D1, R2, Vectorize, Workers AI, Cache API).

---

## 1. What is already good (keep and protect)

This is unusually disciplined code for a side-project database. The following patterns should be treated as load-bearing and not "optimized away":

1. **Parameterized SQL everywhere.** Every user-facing value goes through `.bind()` / `sql_literal` escaping; the only raw SQL fragments are internal (`RawSQL` subselects, fixed column lists). No injection surface found in any endpoint.
2. **Saudi scope enforced at every read path.** `v2/_lib/filters.ts` hard-codes `s.country = 'SA'` as the first condition; semantic resolution re-filters SA in SQL; `records/[accession]` v2 fallback is SA-restricted; an explicit `country=` param ANDs rather than replaces. The "store GCC, serve KSA" decision is implemented consistently.
3. **Quota-aware caching architecture.** Three layers: edge Cache API for hot endpoints (6h stats / 30min search), R2 precomputed aggregates regenerated nightly, and a baked-in fallback snapshot (`fallback-data.ts`) served when the D1 limiter closes. The `x-ksadb-cache: FALLBACK` + `no-store` discipline prevents edge-cache poisoning.
4. **Sync resume logic is genuinely careful.** Watermark in `sync_meta`, `filter_new_rows` resume against existing D1 rows, `V2_MAX_RUNS` pacing cap, watermark advanced only after success and never on capped runs (so the tail isn't skipped forever). Comments explain *why*, including the failure modes.
5. **Local dev parity.** The podman stack (d1-shim + embedder + sync) runs the whole pipeline with zero credentials via env seams (`CF_API_BASE_URL`, `AI_BASE_URL`, `VECTORIZE_BASE_URL`, `AGGREGATES_BASE_URL`). Rare and valuable.
6. **Test discipline.** 65 offline pytest tests with fake HTTP, vitest for SQL builders, typecheck in CI. Tests encode real behavior (pagination truncation warnings, FK prefix ordering, SA-only embedding).
7. **Defensive runtime details.** Percent-decode of path params, `caches.default` resolution guard, UI retry-with-backoff on 503 (`useQuery`), migration-after-deploy ordering lesson baked into CI.

---

## 2. Gaps found

Severity: **P0** = fixed in branch `improve/free-tier-resilience` · **P1** = next iteration · **P2** = ideas/backlog.

### P0 — fixed in this branch

| # | Gap | Evidence | Fix |
|---|-----|----------|-----|
| 1 | **Deploy has no test gate.** `deploy.yml` ran `npm ci && npm run build && pages deploy` — a type error or broken SQL builder could ship to production. | `.github/workflows/deploy.yml` (old) | New `test` job (typecheck + vitest + pytest) that `deploy` needs. |
| 2 | **No abuse protection on the expensive endpoints.** `/api/search` runs a filtered `COUNT(*)` full scan per request; `/api/export` reads up to 50k rows. A single script at 10 req/s could burn the 5M rows/day D1 read quota in under an hour, closing the limiter for *all* users. | `functions/api/search.ts`, `functions/api/export.ts` | Cache-API-backed per-IP rate limiter (30 req/min search, 6/min export), fail-open, zero extra quota, no new bindings. 429 + `Retry-After`. |
| 3 | **No health endpoint / freshness signal.** Operators had no way to see binding status; visitors saw numbers with no idea of their age. `data_as_of` existed only inside `sync_meta`. | live probe: `/api/health` → 404 | `GET /api/health` (D1 ping + watermark + R2 head, cached 60s, never 5xx) + `FreshnessBadge` in the header. |
| 4 | **No SEO surface.** No `sitemap.xml`, no own `robots.txt` (Cloudflare's managed content-signals file doesn't reference a sitemap or protect `/api`), no description/OG/canonical metadata. The site is invisible to search engines beyond the homepage title. | live probe: `/sitemap.xml` → 404 | `app/sitemap.ts`, `app/robots.ts` (disallow `/api/`, reference sitemap), full root `Metadata` (description, keywords, OG, Twitter, canonical). |
| 5 | **`fallback-data.ts` has no generator.** An 8,461-line generated snapshot with a comment saying "Regenerate after each daily sync" — but no script in the repo does it. Regeneration was tribal knowledge; the file will silently rot. | `grep -rl fallback-data` → only the consumer | `sync/harvest_fallbacks.py` (harvests the public API, writes the TS module in the exact shape `fallback.ts` consumes) + pytest + CI freshness warning (>14 days → `::warning::`). |
| 6 | **Preview CI was dead.** `preview.yml` was hard-coded to `branches: [portal-v2]` — a branch already merged. Every other branch got zero CI. | `.github/workflows/preview.yml` (old) | `branches-ignore: [main]` → full test gate + per-branch Pages preview deploy. |
| 7 | **Accessibility basics missing.** No skip-to-content link, no `aria-current` on nav, search input had no label/role. | `components/AppShell.tsx` | Skip link, `aria-label="Main"`, `aria-current="page"`, `role="search"` + labeled input, `id="main"` target. |

Tests added: `ratelimit.test.ts` (4), `health.test.ts` (7), `test_harvest_fallbacks.py` (4). **Gate: 101 vitest + 69 pytest, typecheck clean, static build OK.** (The harvest test immediately caught a real crash-on-malformed-items bug — fixed before commit.)

### P1 — next iteration (needs prod access / design decisions)

| # | Gap | Why it matters | Suggested fix |
|---|-----|----------------|--------------|
| 8 | **Dual data-model debt.** v1 flat `runs` (48k rows, NCBI+ENA) and v2 star schema (44k rows, ENA) are both synced nightly and both served. The v1 full re-push costs ~47k writes/day — roughly half the 100k/day free-tier write budget — to upsert rows that mostly didn't change. | Quota is the binding constraint of the whole project. | Interim: rebuild v1 ENA rows *inside D1* from the star schema (one batched `INSERT ... SELECT`, zero external fetches); keep the ~4.5k NCBI-only rows static. End state: retire v1, migrate UI to v2, drop the table. |
| 9 | **`COUNT(*)` per search request.** Even cached 30min, every new filter combination full-scans. | Read-quota drain under diverse filtering. | Precompute per-filter-hash counts at sync time into R2 (same pipeline as aggregates), or a `search_counters` table; fall back to live count only for novel filters. |
| 10 | **`is_pathogen` is a 7-organism keyword tuple** in `sync/normalize.py`. | The single most policy-laden column in the DB is the least extensible; adding MRSA-adjacent species requires a code change + deploy. | Move to a `pathogen_taxa` D1 table (organism pattern + optional tax_id), matched at sync; editable without redeploy. |
| 11 | **Institution normalization is a 30-entry Python dict** with fragile keywords (`"kau "`, `"qu "` — trailing-space matching). | Same class of problem: curation data trapped in code. | `institution_aliases` D1 table + sync-time normalization job; keep the Python dict as bootstrap seed. |
| 12 | **No API documentation.** Consumers must read the functions to learn the surface. | Blocks partners/researchers from using the API — the whole point of a public DB. | `openapi.yaml` in repo + a `/api/docs` JSON index; or generate from the endpoint list in README. |
| 13 | **No analytics.** Zero visibility into real usage, popular filters, or abuse patterns. | Prioritization is guesswork. | Cloudflare Web Analytics (free, cookie-less, fits the privacy posture) — one script tag. |
| 14 | **No re-embed on metadata change.** `embedded_entities` marks a study embedded once; title/abstract updates never re-embed. | Semantic index rots silently as studies update. | Store a content hash in `embedded_entities`; re-embed when it changes (cheap: embed batch is already incremental). |
| 15 | **Sync failures are silent.** A failed nightly sync is visible only if someone opens Actions. | The site can serve stale data for days unnoticed. | On `failure()`: open a GitHub issue or ping a webhook (free). Pair with the freshness badge: `data_as_of` older than 2 days → header warning. |
| 16 | **No Arabic.** The database is about Saudi genomic infrastructure; the UI is English-only. | Audience mismatch with the primary user base. | Minimum: Arabic meta description + an Arabic `/about` methodology page. Full i18n toggle is a Phase 2 item (see PRD). |

**Implementation update (2026-12-21, branch `improve/free-tier-resilience`):** #8 addressed with a *corrected* design — D1 meters **row operations, not statements**, so the suggested `INSERT … SELECT` rebuild (~44k rows → ~88k writes/day) would be *worse* than the status quo. Shipped instead: `refresh-v1`, a nightly **incremental** refresh (`fetch_ena_changed` + `v1_last_refresh` watermark) pushing only portal-changed rows — measured ENA churn on the Saudi slice is **25 rows/week** (`scripts/measure_write_budget.py`), cutting nightly v1 writes from ~47k to single digits. Full pull retained weekly (Sunday cron). #10 and #11 addressed by migration 0008 (`pathogen_taxa`, `institution_aliases`, `country_aliases` tables + `sync/curation.py` with code-constant fallback; owner edits without a deploy). #14 addressed by migration 0009 (`embedded_content`) + content-hash re-embedding in `sync/embed.py`. #15 addressed by the stale-data badge (48h threshold) + the sync-failure issue-alert job. #9, #12, #13, #16 remain open (Phase 1D / Phase 2).

### P2 — backlog / creative

17. **Data downloads.** A public DB you can't download is half a database. Nightly SQLite dump → R2 (`ksadb-latest.sqlite`, a few MB) + a `/download` page. Researchers get the whole catalog offline; D1 stays the query layer.
18. **Zenodo DOI.** Versioned dataset snapshots with a concept DOI — citable in papers, free, and exactly the kind of artifact a genomics center needs to show impact.
19. **Monthly digest worker.** A cron-triggered Worker that posts "KSA sequencing this month" (new runs, top organisms, new institutions) — free cron triggers, turns the DB into a publication.
20. **Partner API tier.** Stable `/api/v2` + optional API keys (Workers free tier) for MoU partners who want programmatic access — ties directly into the partnerships agenda.
21. **Facet-driven search suggestions.** Precomputed top-organisms/centers list → instant autocomplete on the header search (cheap, no D1 reads).
22. **WCAG AA contrast audit** of the theme variables in both modes.
23. **PWA manifest** so the dashboard is installable for field/clinical teams.
24. **`/status` page**: health + last sync + estimated quota headroom, human-readable.

---

## 3. Cross-cutting observations

- **The free tier is the architecture.** Every good decision in this repo (aggregates in R2, fallback snapshots, Cache API caching, pacing caps, resume logic) exists because of D1's 5M-reads/100k-writes-per-day meters. New features should be evaluated against that meter *first*: does it read D1 per request, or can it be precomputed, cached, or served from R2?
- **The Cache API is underused as infrastructure.** It already serves response caching; this branch adds rate-limit counters on the same substrate. A future KV-based counter would be more precise but costs KV write quota — the Cache API version is the free-tier-native choice (documented trade-off in `ratelimit.ts`).
- **Curation data wants to leave the repo.** Pathogen list, institution aliases, country aliases — all belong in D1 tables eventually, so curators (the user, not a developer) can edit them without a deploy.
- **The v1/v2 split is the biggest structural risk.** Two schemas, two sync paths, two API generations, two UI generations. The star schema is strictly better modeled; v1 exists only for historical NCBI rows and CSV-export compatibility. PRD Phase 1 retires it gradually.
- **Docs live in code comments.** Exceptionally good ones — but they're invisible to contributors. The PRD + this review are the first repo-level docs; keep `docs/` as the home for decisions.

## 4. Verification performed

- Baseline gate on `main`: 90 vitest + 65 pytest passed, typecheck clean, build OK.
- Branch gate after changes: 101 vitest + 69 pytest passed, typecheck clean, static export OK with `sitemap.xml` + `robots.txt` emitted.
- Live probes (2026-12-21): `/api/stats/summary` 200 (48,357 runs), `/api/v2/stats/summary` 200 (43,790 runs), `/api/health` 404 (pre-change), `/sitemap.xml` 404 (pre-change).