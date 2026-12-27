# KSADB Phase 1 — Task List

Format: acceptance criteria + verification per task. Checkpoints gate progression.
Kanban goal card: board `ksadb` (persistent record; executed by Sanad in-session).

## Task 1: Stale-data warning (FR-2.3) — S ✅ 2026-12-21
**Description:** Warn visitors when `data_as_of` is older than 48h (sync failing or skipped).
**Acceptance criteria:**
- [x] `staleness(data_as_of, now)` pure helper in `functions/api/_lib/health.ts`: "fresh" (<48h) | "stale" (≥48h) | null (no date)
- [x] `FreshnessBadge` shows warning styling + "stale" wording when stale; unchanged when fresh
- [x] Unit tests cover threshold edges (47h59m fresh, 48h01m stale, null)
**Verification:** `npx vitest run`, `npx tsc --noEmit`, `npm run build`
**Dependencies:** None · **Files:** `functions/api/_lib/health.ts`, `functions/api/_lib/health.test.ts`, `components/FreshnessBadge.tsx`

## Task 2: Sync-failure alerting — S ✅ 2026-12-21
**Description:** Nightly sync failure opens/updates a GitHub issue instead of dying silently in Actions logs.
**Acceptance criteria:**
- [x] `sync.yml` gains a `failure()`-triggered job that creates (or comments on) an issue titled "KSADB nightly sync failed — <date>" with run link
- [x] Re-running after a fix closes the issue (comment + close via the same job)
- [x] Uses built-in `GITHUB_TOKEN` only — no new secrets
**Verification:** YAML parse OK; job logic reviewed (open/comment/auto-close paths)
**Dependencies:** None · **Files:** `.github/workflows/sync.yml`

## Checkpoint A (after Tasks 1–2) ✅ 2026-12-21
- [x] All gates green: typecheck, vitest (107), pytest (69), build
- [x] Preview deploy succeeds on branch (CI run on push)
- [x] Commit to `improve/free-tier-resilience`

## Task 3: Curation tables (FR-7.2) — M ✅ 2026-12-21
**Description:** Move pathogen keywords, institution aliases, country aliases into D1 tables editable without a deploy.
**Acceptance criteria:**
- [x] Migration `0008_curation_tables.sql`: `pathogen_taxa(pattern TEXT PK)`, `institution_aliases(alias TEXT PK, canonical TEXT NOT NULL)`, `country_aliases(alias TEXT PK, iso2 TEXT, region TEXT)` — all `IF NOT EXISTS` + `INSERT OR IGNORE` seeds matching current Python constants exactly (generated from the constants themselves)
- [x] `sync/curation.py`: `load_rules(query_fn) -> CurationRules` with code-constant fallback when tables empty/unavailable
- [x] `sync/normalize.py` + `sync/institutions.py` + `sync/star.py` consume rules (no behavior change when tables absent); `sync/cli.py` loads rules at the start of `pull` and `pull-v2`
- [x] pytest: seed-parity tests (migration seeds == constants, all three tables), fallback test, custom-row test, canonical-order grouping test
**Verification:** `.venv/bin/python -m pytest tests/ -q` (84 passed)
**Dependencies:** Checkpoint A · **Files:** `migrations/0008_curation_tables.sql`, `sync/curation.py`, `sync/normalize.py`, `sync/institutions.py`, `sync/star.py`, `sync/cli.py`, `tests/test_curation.py`

## Task 4: Re-embed on content hash (FR-7.4) — M ✅ 2026-12-21
**Description:** Studies whose title/abstract changed after first embedding get re-embedded; unchanged ones are skipped.
**Acceptance criteria:**
- [x] Migration `0009_embedded_content.sql`: `embedded_content(type, accession, content_hash, embedded_at)` — separate table (not ALTER) so it stays idempotent under re-application
- [x] `sync/embed.py`: pending selects carry `stored_hash`; `content_hash()` = sha256(text)[:16]; rows whose stored hash matches are skipped (no AI call, no writes); changed rows re-embed + store new hash via `INSERT OR REPLACE`
- [x] pytest: hash stability/null-safety, skip-on-match, re-embed-on-change, mixed batch, legacy two-arg behavior byte-identical
**Verification:** `.venv/bin/python -m pytest tests/test_embed.py -q` + full suite (84 passed)
**Dependencies:** Checkpoint A (parallel with Task 3 — disjoint files) · **Files:** `migrations/0009_embedded_content.sql`, `sync/embed.py`, `tests/test_embed.py`

## Checkpoint B (after Tasks 3–4) ✅ 2026-12-21 (local gates)
- [x] Full suite green; pytest 84 + vitest 107 + tsc + build
- [ ] Owner reviews seed data (pathogen list, institution map) before prod migration apply

## Task 5: v1 incremental refresh (FR-7.1) — L→M ✅ 2026-12-21
**Description (corrected):** D1 meters *row operations*, not statements — an in-D1 rebuild (DELETE + INSERT…SELECT over ~44k rows) would cost ~88k writes/day, worse than today. The real saving is pushing fewer rows: `refresh-v1` re-fetches only ENA runs whose portal `last_updated` moved past a watermark, maps them through the exact same pipeline as the full pull, and pushes only those.
**Acceptance criteria:**
- [x] `sync/fetch.py`: `last_updated` added to ENA_FIELDS; `_ena_records` extracted; `fetch_ena_changed(since)` → (rows, max_last_updated) with NaN-safe stamp extraction
- [x] `sync/cli.py`: `refresh-v1` subcommand — reads `v1_last_refresh` watermark from sync_meta, fetches changed slice, pushes via existing `_deliver` (same push_rows path), advances watermark only after success; dry-run + SQL-file modes skip watermark
- [x] `.github/workflows/sync.yml`: nightly job runs `refresh-v1` (not full `pull`); full `pull` moves to weekly Sunday cron job; alert job watches all three; manual dispatch runs the incremental refresh
- [x] Parity pinned by test: `fetch_ena_changed` rows == `fetch_ena` rows for identical records; curation rules flow through the refresh path (is_pathogen, institution_name)
- [x] Watermark tests: first run (no watermark → since=None), stored watermark used, blank stamps don't advance, no-changes writes nothing, dry-run writes nothing, SQL-out mode skips watermark
**Verification:** `.venv/bin/python -m pytest tests/test_refresh_v1.py -q` + full suite
**Dependencies:** Task 3 (curation rules feed is_pathogen in the mapping) · **Files:** `sync/fetch.py`, `sync/cli.py`, `.github/workflows/sync.yml`, `tests/test_refresh_v1.py`

## Task 6: Write-budget measurement — M ✅ 2026-12-21
**Description:** Quantify the nightly write reduction from Task 5 and update PRD §12.
**Acceptance criteria:**
- [x] Live measurement via `scripts/measure_write_budget.py`: SA slice 47,340 runs; 7-day churn 25 rows → implied daily ~3.6 → refresh-v1 ~4 row-writes/night vs ~47k full re-push (**99.99% reduction**)
- [x] PRD §12 metrics row updated with measured numbers; NFR-1 write row updated; FR-7.1 design corrected (row-ops, not statements)
- [x] CRITIQUE #8 marked addressed (corrected design), #10/#11/#14/#15 also marked addressed
**Verification:** `python scripts/measure_write_budget.py --days 7` re-runnable against the live ENA portal
**Dependencies:** Task 5 · **Files:** `scripts/measure_write_budget.py`, `docs/PRD.md`, `docs/CRITIQUE.md`

## Checkpoint C (after Tasks 5–6) — READY FOR OWNER REVIEW
- [x] All Task 1–6 code complete on `improve/free-tier-resilience`; gates green (107 vitest + 91 pytest, tsc, build, YAML)
- [x] Parity is structural + test-pinned (same `_ena_row`/`finalize_row`/`push_rows` path); write-budget delta measured live (99.99% nightly reduction)
- [ ] **Owner review #1:** curation seed data (7 pathogens, 71 institution aliases, 9 country aliases in `migrations/0008_curation_tables.sql`) before prod migration apply
- [ ] **Owner review #2 / decision:** merge `improve/free-tier-resilience` → main (prod deploy + migrations 0008/0009 + first refresh-v1 run)
- [ ] Owner monitors one nightly cycle post-merge (Actions run + `/api/health` + badge)
- Note: first refresh-v1 run after merge is a one-time ~47k bootstrap (no watermark yet → full-slice push); within the 100k budget alongside paced v2 (≤40k). Subsequent nights: ~4–25 rows. Sunday full pull self-heals weekly.

## Phase 1D (post-merge, optional)
- [ ] Task 7: Search-count precompute (FR-7.3) — gated on analytics data
- [ ] Task 8: CF Web Analytics snippet (FR-4.4) — needs owner zone token

## Phase 2 backlog (blocked on owner answers, PRD §15)
- [ ] FR-8.1 downloads (format decision) · FR-8.2 DOI · FR-8.3 Arabic (depth) · FR-8.4 partner API (demand) · FR-8.5 digest

## Future (blocked on user logins + user space — PRD §5 / FR-9)
- [ ] FR-9.x community curation flags — a user flags a bioproject / sample / study for curation review (with a reason); a curator triage queue works the flags. Roadmap-only until user auth + a user space exist; originals stay frozen, a flag is a review request not an edit.