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

## Task 3: Curation tables (FR-7.2) — M
**Description:** Move pathogen keywords, institution aliases, country aliases into D1 tables editable without a deploy.
**Acceptance criteria:**
- [ ] Migration `0008_curation_tables.sql`: `pathogen_taxa(pattern TEXT PK)`, `institution_aliases(alias TEXT PK, canonical TEXT NOT NULL)`, `country_aliases(alias TEXT PK, iso2 TEXT, region TEXT)` — all `IF NOT EXISTS` + `INSERT OR IGNORE` seeds matching current Python constants exactly
- [ ] `sync/curation.py`: `load_rules(d1_query_fn) -> CurationRules` with code-constant fallback when tables empty/unavailable
- [ ] `sync/normalize.py` + `sync/star.py` consume rules (no behavior change when tables absent)
- [ ] pytest: seed-parity test (migration file seeds == constants), fallback test, custom-row test via fake D1
**Verification:** `.venv/bin/python -m pytest tests/ -q`, podman fixture smoke if time allows
**Dependencies:** Checkpoint A · **Files:** `migrations/0008_curation_tables.sql`, `sync/curation.py`, `sync/normalize.py`, `sync/star.py`, `tests/test_curation.py`

## Task 4: Re-embed on content hash (FR-7.4) — M
**Description:** Studies whose title/abstract changed after first embedding get re-embedded; unchanged ones are skipped.
**Acceptance criteria:**
- [ ] Migration `0009_embedded_content_hash.sql`: `ALTER TABLE embedded_entities ADD COLUMN content_hash TEXT` (SQLite supports ADD COLUMN; guard for existing tables)
- [ ] `sync/embed.py` stores `sha256(text)[:16]` per entity; pending query excludes rows whose stored hash matches current text hash
- [ ] pytest: changed-hash → re-embed; same-hash → skip; fake HTTP for AI/Vectorize
**Verification:** `.venv/bin/python -m pytest tests/test_embed.py tests/test_curation.py -q` + full suite
**Dependencies:** Checkpoint A (parallel with Task 3 OK — disjoint files) · **Files:** `migrations/0009_embedded_content_hash.sql`, `sync/embed.py`, `tests/test_embed.py`

## Checkpoint B (after Tasks 3–4)
- [ ] Full suite green; owner reviews seed data (pathogen list, institution map) before prod migration apply

## Task 5: v1 in-D1 rebuild (FR-7.1) — L
**Description:** Rebuild v1 `runs` ENA-covered rows inside D1 from the star schema; nightly write cost ~47k → ~3 statements. NCBI-only rows keep the weekly full pull.
**Acceptance criteria:**
- [ ] `sync/v1_rebuild.py`: `REBUILD_SQL` (DELETE ENA-source rows + INSERT…SELECT from ena_runs⨝samples⨝studies⨝submitters, SA scope, field mapping incl. year extraction + is_pathogen via curation rules) + `run_rebuild(d1_client)`; `sync.cli rebuild-v1` subcommand
- [ ] Parity fixture test: rebuild output == upsert-path output for the same podman fixture rows (row counts + field-level diff)
- [ ] `sync.yml` nightly: run `rebuild-v1` after `pull-v2`; keep legacy `pull` job disabled-by-default (workflow_dispatch) until 3 clean nights
- [ ] Local end-to-end: d1-shim + fixtures + rebuild → aggregate → counts match fixture expectations
**Verification:** pytest suite; podman smoke loop per `deploy/podman/README.md`
**Dependencies:** Task 3 (curation rules feed is_pathogen) · **Files:** `sync/v1_rebuild.py`, `sync/cli.py`, `.github/workflows/sync.yml`, `tests/test_v1_rebuild.py`

## Task 6: Write-budget measurement — M
**Description:** Quantify the nightly write reduction from Task 5 and update PRD §12.
**Acceptance criteria:**
- [ ] Statement-count measurement script or test: old pull path vs rebuild path on fixture scale
- [ ] PRD §12 metrics row updated with measured numbers; CRITIQUE #8 marked addressed
**Verification:** numbers reproducible from the measurement test
**Dependencies:** Task 5 · **Files:** `tests/test_v1_rebuild.py`, `docs/PRD.md`, `docs/CRITIQUE.md`

## Checkpoint C (after Tasks 5–6)
- [ ] Parity verified on preview D1 (owner-run or owner-approved)
- [ ] Merge `improve/free-tier-resilience` → main (or new `phase1-consolidation` branch → PR)
- [ ] Owner monitors one nightly cycle post-deploy

## Phase 1D (post-merge, optional)
- [ ] Task 7: Search-count precompute (FR-7.3) — gated on analytics data
- [ ] Task 8: CF Web Analytics snippet (FR-4.4) — needs owner zone token

## Phase 2 backlog (blocked on owner answers, PRD §15)
- [ ] FR-8.1 downloads (format decision) · FR-8.2 DOI · FR-8.3 Arabic (depth) · FR-8.4 partner API (demand) · FR-8.5 digest