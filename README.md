# KSADB — KSA sequencing database

Serverless dashboard for Saudi Arabia genomics submissions across NCBI SRA and ENA.

- Frontend: Next.js 14 static export (Cloudflare Pages)
- API: Pages Functions (`functions/api/`) on Cloudflare D1 (serverless SQLite)
- Sync: Python ETL (`sync/`) run daily by GitHub Actions, pushing batch upserts to D1

## Layout

- `app/ components/ lib/` — Next.js app (client-rendered, fetches same-origin `/api/*`)
- `functions/api/` — Pages Functions (one file per endpoint)
- `sync/` — Python ETL: `fetch.py` (NCBI/ENA), `normalize.py`, `institutions.py`,
  `loader.py` (`rows_from_csv`), `d1_push.py` (D1 write path), `cli.py`
- `sync/seed.csv` — seed snapshot (44,543 runs)
- `migrations/` — D1 schema migrations
- `tests/` — pytest (sync, offline, fake HTTP)

## Local development

```bash
npm install
npm run dev            # next dev (frontend only)
npm run build          # static export to .next/out
npx wrangler d1 migrations apply ksadb-db --local
KSADB_D1_SQL_OUT=.tmp-sql .venv/bin/python -m sync.cli seed --csv sync/seed.csv
for f in .tmp-sql/*.sql; do npx wrangler d1 execute ksadb-db --local --file "$f"; done
npm run pages:dev      # site + functions + local D1 on http://127.0.0.1:8788
```

## Tests

```bash
.venv/bin/python -m pytest tests/ -v   # Python sync (offline)
npm test                                # vitest (_lib SQL builders)
npm run typecheck && npm run build
```

## Deployment

1. `npx wrangler login`, then `npx wrangler d1 create ksadb-db` and put the
   returned `database_id` into `wrangler.toml`.
2. Push to `main` — `.github/workflows/deploy.yml` applies migrations and deploys.
3. GitHub secrets: `CLOUDFLARE_API_TOKEN`, `CLOUDFLARE_ACCOUNT_ID`,
   `D1_DATABASE_ID`, `CLOUDFLARE_D1_TOKEN` (needs D1 edit permission).
4. Run the `sync` workflow once (Actions → sync → Run workflow) to populate D1;
   it then re-syncs daily at 03:23 UTC.

## API

`GET /api/health` · `GET /api/search` · `/api/records/{acc}` · `/api/projects/{acc}` · `/api/institutions/{name}` ·
`/api/samples/{acc}` · `/api/export?format=csv|json` ·
`/api/stats/summary` · `/api/stats/timeseries` · `/api/stats/top?dimension=` ·
`/api/stats/saudi-split` · `/api/stats/library-strategies` · `/api/stats/wgs-trend` · `/api/stats/human` · `/api/pathogens`

`GET /api/health` reports binding status (D1/R2/Vectorize/AI) and `data_as_of`
(the newest sync timestamp); it is edge-cached 60s and never returns 5xx —
a closed D1 quota shows up as `"status": "degraded"`. The UI header badge
reads it to show data freshness.

### Rate limiting

`/api/search`, `/api/v2/search` (30 req/min per IP) and `/api/export`
(6 req/min per IP) are protected by a Cache-API-backed limiter
(`functions/api/_lib/ratelimit.ts`). It is deliberately fail-open — cache
errors or missing client IPs resolve to "allow" — and costs zero extra
quota (counters ride `caches.default`, the same substrate as the response
cache). Blocked requests get 429 + `Retry-After`.

### Fallback snapshots

When the D1 daily read quota closes, aggregate endpoints serve the baked-in
snapshot in `functions/api/_lib/fallback-data.ts` (marked
`x-ksadb-cache: FALLBACK`). Regenerate it from the live public API after
each daily sync:

```bash
.venv/bin/python -m sync.harvest_fallbacks --base-url https://ksadb.malarawi.sa
# writes functions/api/_lib/fallback-data.ts — commit + push
```

CI warns (non-blocking) when the snapshot is older than 14 days.

## Discovery

`sitemap.xml` and `robots.txt` are generated at build time (`app/sitemap.ts`,
`app/robots.ts`). robots.txt disallows `/api/` — crawler traffic on search
endpoints would burn the D1 read quota.

## Branches & previews

Pushes to any branch other than `main` run the full test gate (typecheck +
vitest + pytest) and deploy a per-branch preview to Cloudflare Pages
(`.github/workflows/preview.yml`). Pushes to `main` run the same gate before
deploying production.

## License

KSADB is free software: you can redistribute it and/or modify it under the
terms of the GNU General Public License as published by the Free Software
Foundation, either version 3 of the License, or (at your option) any later
version. See [LICENSE](LICENSE).

The catalogued data originates from the public ENA and NCBI SRA archives and
remains under the terms of those sources; this license covers the KSADB
platform code (sync pipeline, API, and web UI).
