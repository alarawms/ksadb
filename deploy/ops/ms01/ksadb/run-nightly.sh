#!/bin/sh
# run-nightly.sh — (re)create the ksadb-nightly daemon container on ms01.
# Idempotent. The daemon runs nightly-loop.sh: fires nightly.sh once per day
# at/after 05:00 UTC (Sunday = full branch), staggered from the 03:23 UTC
# prod sync so ENA load never overlaps.
#
# Needs the host docker socket + compose plugin so nightly.sh can drive the
# compose stack from inside. Any image with sh works; the running deploy
# reuses ms01-backup:latest.
set -eu
docker rm -f ksadb-nightly >/dev/null 2>&1 || true
docker run -d --name ksadb-nightly \
  --restart unless-stopped \
  -e KSADB_REPO_HOST=/home/alarawms/docker/ksadb/repo/deploy/podman \
  -e TZ=Asia/Riyadh \
  -v /var/run/docker.sock:/var/run/docker.sock \
  -v /usr/libexec/docker/cli-plugins/docker-compose:/usr/libexec/docker/cli-plugins/docker-compose:ro \
  -v /home/alarawms/docker/ksadb:/ksadb \
  -v /home/alarawms/docker/ksadb/repo:/repo \
  -v /home/alarawms/docker-compose/ksadb:/compose:ro \
  --entrypoint sh \
  ms01-backup:latest \
  /ksadb/nightly-loop.sh
echo "[run] ksadb-nightly daemon up"