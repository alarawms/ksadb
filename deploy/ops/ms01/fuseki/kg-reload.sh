#!/bin/bash
# kg-reload.sh — full reload of the Fuseki KG store on ms01 (tailnet-only).
# Wipes the TDB2 directory, bulk-loads every *.ttl in data/ with tdbloader2,
# then restarts the server. Runs ON ms01 (rootful docker, uid-1000 container).
# Nightly deltas (SPARQL Update) are a later refinement; weekly full reload
# heals drift (RDF-LINKED-DATA-PLAN §2).
set -euo pipefail
export DOCKER_HOST=unix:///run/docker.sock

BASE="$HOME/docker/fuseki"
IMAGE="stain/jena-fuseki:latest"

echo "[reload] stopping server..."
docker stop fuseki-ksadb >/dev/null 2>&1 || true

echo "[reload] wiping TDB2..."
rm -rf "$BASE/tdb2"
mkdir -p "$BASE/tdb2"

echo "[reload] bulk loading..."
FILES=""
for f in "$BASE"/data/*.ttl; do FILES="$FILES /data/$(basename "$f")"; done
# shellcheck disable=SC2086
docker run --rm --user 1000:1000 --entrypoint /jena-fuseki/tdbloader2 \
  -v "$BASE/tdb2:/fuseki/tdb2" -v "$BASE/data:/data:ro" -v "$BASE/base:/fuseki" \
  "$IMAGE" --loc=/fuseki/tdb2 $FILES

echo "[reload] starting server..."
docker start fuseki-ksadb >/dev/null

echo "[reload] verifying..."
sleep 8
curl -s --max-time 30 -G "http://100.123.139.125:3033/ksadb/sparql" \
  --data-urlencode "query=SELECT (COUNT(*) AS ?n) WHERE { ?s ?p ?o }" \
  --data-urlencode "format=json" | grep -oE '"value": ?"[0-9]+"' | head -1
echo "[reload] done"