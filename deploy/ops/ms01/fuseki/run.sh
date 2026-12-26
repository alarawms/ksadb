#!/bin/sh
# run.sh — (re)create the fuseki-ksadb container on ms01. Idempotent.
# Mirrors the running definition (docker inspect, 2026-12-26):
#   stain/jena-fuseki:latest (5.1.0), TDB2 store + configs under
#   ~/docker/fuseki, dataset /ksadb, tailnet-only bind on :3033.
#
# NOTE: the host bind IP below is ms01's tailnet address. On a new host,
# replace 100.123.139.125 with that machine's tailnet IP (or 0.0.0.0 only
# if the host is otherwise firewalled — the store is tailnet-private by
# design; RDF-LINKED-DATA-PLAN §2).
set -eu
BASE="$HOME/docker/fuseki"
mkdir -p "$BASE/tdb2" "$BASE/data" "$BASE/data-staging" "$BASE/base"
docker rm -f fuseki-ksadb >/dev/null 2>&1 || true
docker run -d --name fuseki-ksadb \
  --restart unless-stopped \
  -p 100.123.139.125:3033:3033 \
  -v "$BASE/tdb2:/fuseki/tdb2" \
  -v "$BASE/base:/fuseki" \
  stain/jena-fuseki:latest \
  /jena-fuseki/fuseki-server --loc=/fuseki/tdb2 --port=3033 --update /ksadb
echo "[run] fuseki-ksadb up — SPARQL at http://100.123.139.125:3033/ksadb/sparql (tailnet)"