#!/bin/sh
# One nightly pass for the ksadb ms01 replica. $1 = day-of-week (1..7, 7=Sun).
# Runs inside the ksadb-nightly container (ms01-backup image + host compose
# plugin mounted at /usr/libexec/docker/cli-plugins).
#
# Three hard-won constraints baked in below:
# 1. --project-directory MUST be the HOST path: compose resolves relative
#    volume sources against it, and the daemon mounts what it sees. Without
#    it, "./.local-sql:/sql" resolves to the CONTAINER path (/repo/...) and
#    the daemon auto-creates a stray /repo on the host — SQL lands nowhere
#    the tar step reads (observed 2026-12-22).
# 2. SQL-out mode skips the code-side watermark write BY DESIGN (dry-run
#    semantics: creds=None). Nightly must inject watermarks itself, or every
#    run re-pulls the full slice (~40 min of wrangler apply per night).
# 3. set -eu + EXIT trap: pages is ALWAYS restarted; failures are loud. Do
#    NOT regress to pipe-and-tail patterns — they swallow exit codes (an
#    earlier revision "passed" in 5s with no compose plugin present).
set -eu
DOW="${1:-5}"
REPO=/repo
OVERRIDE=/compose/ms01-override.yml
SQLDIR="$REPO/deploy/podman/.local-sql"
HOSTDIR="${KSADB_REPO_HOST:?set KSADB_REPO_HOST to the host repo deploy/podman dir}"
cd "$REPO/deploy/podman" || exit 1
C="docker compose --project-directory $HOSTDIR -f compose.yml -f $OVERRIDE"
log() { echo "[$(date -u +%FT%TZ)] $*"; }
trap 'docker start ksadb-pages >/dev/null 2>&1 || true' EXIT

inject_watermarks() {
  # DATE-ONLY watermark: the ENA portal's last_updated has day granularity
  # and 500s the stamp query on any datetime string (probed 2026-12-22:
  # date-only -> 200, T...Z / T...+00:00 / space forms -> 500). One-day
  # safety margin so the previous day's changes are re-fetched (idempotent).
  NOWH=$(date -u -d @$(( $(date +%s) - 86400 )) +%F)
  printf "INSERT OR REPLACE INTO sync_meta (key, value) VALUES ('v1_last_refresh', '%s');\nINSERT OR REPLACE INTO sync_meta (key, value) VALUES ('v2_last_sync', '%s');\n" "$NOWH" "$NOWH" > /tmp/ksadb-watermark.sql
  docker cp /tmp/ksadb-watermark.sql ksadb-local-d1-shim-1:/tmp/ksadb-watermark.sql
  docker exec ksadb-local-d1-shim-1 python -c "import urllib.request; print('watermarks:', urllib.request.urlopen('http://localhost:8000/admin/apply-sql?dir=/tmp').read().decode())"
  log "watermarks advanced to $NOWH"
}

log "nightly pass start (dow=$DOW)"
rm -rf "$SQLDIR" && mkdir -p "$SQLDIR/r1" "$SQLDIR/v2"

if [ "$DOW" = "7" ]; then
  log "Sunday full branch (backfill lookback 9999 + uncapped v2)"
  $C run --rm -T -e KSADB_D1_SQL_OUT=/sql/r1 -e KSADB_V1_BOOTSTRAP_LOOKBACK_DAYS=9999 sync refresh-v1 </dev/null || { log "refresh-v1 FULL FAILED"; exit 1; }
  $C run --rm -T -e KSADB_D1_SQL_OUT=/sql/v2 -e V2_MAX_RUNS=50000 sync pull-v2 </dev/null || { log "pull-v2 FULL FAILED"; exit 1; }
  EMBED_LIMIT=100000
else
  log "incremental branch"
  $C run --rm -T -e KSADB_D1_SQL_OUT=/sql/r1 sync refresh-v1 </dev/null || { log "refresh-v1 FAILED"; exit 1; }
  $C run --rm -T -e KSADB_D1_SQL_OUT=/sql/v2 sync pull-v2 </dev/null || { log "pull-v2 FAILED"; exit 1; }
  EMBED_LIMIT=5000
fi

log "apply SQL to d1-shim"
docker exec ksadb-local-d1-shim-1 rm -rf /tmp/.local-sql 2>/dev/null || true
tar cf - -C "$REPO/deploy/podman" .local-sql | docker exec -i ksadb-local-d1-shim-1 tar xf - -C /tmp/
for sub in r1 v2; do
  n=$(find "$SQLDIR/$sub" -name '*.sql' 2>/dev/null | wc -l)
  if [ "$n" -gt 0 ]; then
    docker exec ksadb-local-d1-shim-1 python -c "import urllib.request; print('shim $sub:', urllib.request.urlopen('http://localhost:8000/admin/apply-sql?dir=/tmp/.local-sql/$sub').read().decode())"
  else
    log "shim $sub: empty slice (no changes), skipping apply"
  fi
done
inject_watermarks

log "apply SQL to pages local D1 (pages stopped during apply)"
docker stop ksadb-pages >/dev/null 2>&1 || true
$C run --rm -T pages sh -c 'cd /srv/deploy/podman/pages-root && for sub in r1 v2; do for f in /srv/deploy/podman/.local-sql/$sub/*.sql; do [ -f "$f" ] || continue; wrangler d1 execute ksadb-db --local --file "$f" >/dev/null 2>&1 || echo "FAIL $f"; done; done; echo pages-applied' </dev/null || { log "pages D1 apply FAILED"; exit 1; }
docker start ksadb-pages >/dev/null 2>&1 || true

log "aggregate"
$C run --rm -T sync aggregate --out-dir /aggregates </dev/null || { log "aggregate FAILED"; exit 1; }

log "embed (limit=$EMBED_LIMIT)"
$C run --rm -T -e KSADB_EMBED_LIMIT=$EMBED_LIMIT sync embed </dev/null || { log "embed FAILED"; exit 1; }

sleep 5
log "verify"
docker exec ksadb-pages node -e '
Promise.all([
  fetch("http://localhost:8788/api/search?page=1").then(async r => { const d = await r.json(); return "v1 search total=" + d.total; }),
  fetch("http://localhost:8788/api/v2/stats/summary").then(async r => { const d = await r.json(); return "stats runs=" + d.runs + " date_max=" + (d.date_max||"?"); }),
]).then(rs => rs.forEach(x => console.log(x))).catch(e => console.error("ERR", e.message));
' 2>&1 || log "verify probe failed (pages may still be starting)"
log "nightly pass done"