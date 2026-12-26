# Ops — KSADB / FHRS deployment topology

Codifies the infrastructure that used to live only on GB10 and ms01, so the
stack can be rebuilt from the repo alone. Two planes (RDF-LINKED-DATA-PLAN §2):
**FHRS owns curation; KSADB catalogues and serves.**

## What runs where

| Machine | Role | Pieces |
|---|---|---|
| GitHub Actions | Public sync + deploy | `sync.yml` (03:23 UTC nightly; Sunday full), `deploy.yml` (build → Pages → D1 migrations) |
| GB10 | Curation backbone | `~/dev/fhrs`: Postgres + API (compose), `fhrs-curate`, `fhrs-rdf`; crontab in `deploy/ops/crontab` |
| ms01 (tailnet-only) | KG store + replica | Fuseki `:3033/ksadb/sparql`, ksadb-pages replica `:8788`, local D1-shim + embedder, nightly daemon |
| Cloudflare (free tier) | Public site | Pages (static), D1 (data), R2 (aggregates), Functions (`/api/subscribe`, `/api/admin/followers`) |

## Nightly data flow (all UTC)

1. **03:23** — GH Actions `sync.yml`: incremental v1 refresh + v2 star sync → D1/R2.
2. **04:30** — GB10 `fhrs-curate --limit 1500`: curation overlays (originals frozen; null never overwrites).
3. **05:00** — GB10 `scripts/kg-nightly.sh` (fhrs repo): `fhrs-rdf` exports Postgres → TTL → scp ms01 `fuseki/data-staging/` → atomic `mv` into `data/` → `kg-reload.sh` (TDB2 bulk load + restart + verify).
4. **05:00** — ms01 `ksadb-nightly` daemon: `nightly-loop.sh` → `nightly.sh` (refresh-v1, pull-v2, SQL apply to d1-shim + pages local D1, aggregate, embed; Sunday = full branch).
5. **05:15** — GB10 `scripts/kg-gaps.py`: gap reports against the live KG → `scripts/gaps-summary.json`.

## File map (this directory)

```
deploy/ops/
  crontab                  GB10 cron entries (install: crontab deploy/ops/crontab)
  ms01/fuseki/
    run.sh                 recreate fuseki-ksadb container (docker run; tailnet :3033)
    kg-reload.sh           TDB2 full reload from data/*.ttl + restart + verify
    rotate-password.sh     rotate the Fuseki admin password (stores in ~/dev/fhrs/.env)
    base/config.ttl        Fuseki server config (stock)
    base/shiro.ini         auth config — PASSWORD PLACEHOLDER; real value on ms01 only
  ms01/ksadb/
    ms01-override.yml      compose override for the pages/d1-shim/embedder stack
    nightly.sh             one nightly replica-sync pass (header lists the 3 baked-in constraints)
    nightly-loop.sh        daemon: fires nightly.sh once/day at/after 05:00 UTC
    run-nightly.sh         recreate the ksadb-nightly container
```

KG scripts live in the repo proper: `scripts/kg-gaps.py` (gap reports) and
`scripts/kg-ksadb-export.py` (star-schema → TTL export; runs on ms01 where the
replica SQLite lives).

## Rebuild ms01 from zero

1. Clone + checkout:
   ```sh
   git clone https://github.com/alarawms/ksadb ~/docker/ksadb/repo
   cd ~/docker/ksadb/repo && git checkout main
   ```
2. Fuseki KG store:
   ```sh
   mkdir -p ~/docker/fuseki/{base,data,data-staging,tdb2}
   cp deploy/ops/ms01/fuseki/base/* ~/docker/fuseki/base/
   # set the real admin password in ~/docker/fuseki/base/shiro.ini (repo ships REPLACE_ME)
   sh deploy/ops/ms01/fuseki/run.sh
   ```
3. Pages replica stack (repo `deploy/podman/compose.yml` + override):
   ```sh
   mkdir -p ~/docker-compose/ksadb
   cp deploy/ops/ms01/ksadb/ms01-override.yml ~/docker-compose/ksadb/
   cd ~/docker/ksadb/repo/deploy/podman
   docker compose -f compose.yml -f ~/docker-compose/ksadb/ms01-override.yml up -d
   ```
4. Nightly daemon:
   ```sh
   mkdir -p ~/docker/ksadb/state
   cp deploy/ops/ms01/ksadb/nightly*.sh ~/docker/ksadb/ && chmod +x ~/docker/ksadb/nightly*.sh
   sh deploy/ops/ms01/ksadb/run-nightly.sh
   ```
5. KG data — populate `~/docker/fuseki/data/`: FHRS plane via GB10
   `kg-nightly.sh`; KSADB plane via `python3 scripts/kg-ksadb-export.py`
   (on ms01). Then reload: `sh deploy/ops/ms01/fuseki/kg-reload.sh`.
6. GB10 crontab: `crontab deploy/ops/crontab`.

## Secrets (never committed)

- `FOLLOWER_EXPORT_TOKEN` — Cloudflare Pages env (KSADB Functions). Local copy: `~/dev/fhrs/.env`.
- Fuseki admin password — `~/docker/fuseki/base/shiro.ini` on ms01 (repo ships `REPLACE_ME`).
- Cloudflare API token — GitHub Actions secrets (`CLOUDFLARE_API_TOKEN`, `CLOUDFLARE_ACCOUNT_ID`).
- FHRS credentials — `~/dev/fhrs/.env` (chmod 600) on GB10.