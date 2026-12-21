# Implementation Plan: KSADB PRD Phase 1 — Data-Model Consolidation & Curation

**Source of truth:** `docs/PRD.md` (v1.0, 2026-12-21) · **Review:** `docs/CRITIQUE.md`
**Phase 0:** DONE — branch `improve/free-tier-resilience`, commit `9043fb8`, CI green, preview deployed.
**Tracker:** this directory (`tasks/todo.md`) + kanban goal card on board `ksadb`.
**Branch strategy:** Phase 1 work continues on `improve/free-tier-resilience` until the Phase 1 checkpoint, then a fresh branch `phase1-consolidation` off it for review/merge.

## Overview

Phase 1 removes the two structural risks in the PRD: (1) the dual v1/v2 data models, where the nightly v1 full re-push burns ~47k of the 100k daily D1 write budget; (2) curation data (pathogens, institution aliases, country aliases) trapped in Python code, requiring deploys to edit. It also adds the freshness warning, sync-failure alerting, and re-embed-on-change. Everything is built and tested locally (podman/d1-shim + pytest + vitest); production D1 application happens only through the existing CI deploy path once the owner reviews.

## Architecture decisions

1. **Curation tables with code fallback.** Migration `0008_curation_tables.sql` seeds `pathogen_taxa`, `institution_aliases`, `country_aliases` from the current Python constants. `sync/curation.py` loads rules from D1 and falls back to the constants when a table is empty (local stacks without the migration). Seeds are asserted equal in pytest so code and DB can't drift silently.
2. **v1 rebuild inside D1, not a re-fetch.** `sync/v1_rebuild.py` issues one batched `DELETE … + INSERT … SELECT` from the star schema for ENA-covered rows; NCBI-only rows (~4.5k, rarely change) keep the weekly full pull. Nightly write cost drops from ~47k statements to ~3.
3. **Content-hash re-embedding.** `embedded_entities` gains a `content_hash` column (migration 0009); `sync/embed.py` re-embeds when the hash differs, skips when identical. Same incremental budget as today.
4. **Staleness is a pure function.** `staleness(data_as_of, now)` in `_lib/health.ts` with unit tests; the badge consumes it. No new endpoints.
5. **Search-count precompute (FR-7.3) is deferred to after the checkpoint** — it depends on FR-7.1 stabilizing the v1/v2 relationship, and its value should be measured against real analytics data first.

## Task list

### Phase 1A: Quick wins (independent)
- [ ] Task 1 (S): Stale-data warning — `staleness()` helper + badge warning state (FR-2.3)
- [ ] Task 2 (S): Sync-failure alerting — GitHub issue on nightly sync failure (CRITIQUE #15)

### Checkpoint A (after Tasks 1–2): gates green, preview deploy OK

### Phase 1B: Curation & embedding
- [ ] Task 3 (M): Curation tables migration + `sync/curation.py` + normalize/star integration + seed-parity tests (FR-7.2)
- [ ] Task 4 (M): Content-hash re-embedding — migration 0009 + `sync/embed.py` change + tests (FR-7.4)

### Checkpoint B (after Tasks 3–4): pytest+vitest green; owner reviews seed data before prod migration

### Phase 1C: Consolidation
- [ ] Task 5 (L): v1 in-D1 rebuild — `sync/v1_rebuild.py`, CLI subcommand, nightly workflow swap, parity fixture test (FR-7.1)
- [ ] Task 6 (M): Measure write-budget delta + document in PRD §12 metrics

### Checkpoint C (after Tasks 5–6): parity verified on preview D1; merge branch to main; owner monitors one nightly cycle

### Phase 1D (post-merge, optional)
- [ ] Task 7 (M): Search-count precompute (FR-7.3) — only if analytics justify it
- [ ] Task 8 (C): Cloudflare Web Analytics snippet (FR-4.4) — needs owner's zone token

## Phase 2 backlog (blocked on owner answers — PRD §15)

| FR | Item | Blocked on |
|----|------|-----------|
| FR-8.1 | SQLite dump → R2 + download page | format preference (Q3) |
| FR-8.2 | Zenodo DOI for snapshots | go/no-go |
| FR-8.3 | Arabic content / i18n | depth decision (Q1) |
| FR-8.4 | Partner API + keys + OpenAPI | known partner demand (Q2) |
| FR-8.5 | Monthly digest Worker | analytics signal |

## Risks and mitigations

| Risk | Impact | Mitigation |
|------|--------|------------|
| v1 rebuild mismatches upsert-path output | High — wrong catalog numbers | Parity fixture test: rebuild vs upsert on the same podman fixture rows; row-count + field-level diff before any prod run |
| Curation seeds drift from code constants | Medium — silent behavior change | pytest asserts migration seeds == Python constants |
| Empty curation tables on un-migrated D1 | Medium — sync crash | `curation.py` falls back to constants; migration is additive (CREATE TABLE IF NOT EXISTS + seed INSERT OR IGNORE) |
| Nightly workflow change breaks sync | High — data goes stale | Keep old `pull` job until rebuild-v1 runs clean for 3 consecutive nights; workflow_dispatch override retained |
| Prod D1 quota during migration apply | Low | Existing rule: migrations apply after deploy, never block code |

## Open questions

- (carried from PRD §15) Arabic depth, partner API demand, download format, rate-limit numbers — none block Phase 1.
- New: should the weekly NCBI full pull stay weekly, or move to on-demand only? (Default: weekly, revisited after Task 6 measurement.)