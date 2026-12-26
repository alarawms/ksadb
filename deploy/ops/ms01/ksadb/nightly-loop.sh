#!/bin/sh
# ksadb ms01 nightly replica sync loop.
# Fires once per day at/after 05:00 UTC (staggered from the 03:23 UTC prod
# sync so ENA load never overlaps). Sunday (dow=7) takes the full branch.
# State file survives container restarts; the daemon's restart policy keeps
# the loop alive across host reboots.
set -u
STATE=/ksadb/state/last-nightly
mkdir -p /ksadb/state
echo "[$(date -u +%FT%TZ)] nightly loop started (pid $$)"
while true; do
  NOW_HM=$(date -u +%H%M)
  TODAY=$(date -u +%F)
  DOW=$(date -u +%u)
  LAST=$(cat "$STATE" 2>/dev/null || echo "")
  if [ "$NOW_HM" -ge "0500" ] && [ "$LAST" != "$TODAY" ]; then
    echo "$TODAY" > "$STATE"
    echo "[$(date -u +%FT%TZ)] firing nightly pass (dow=$DOW)"
    if /bin/sh /ksadb/nightly.sh "$DOW" >> /ksadb/state/nightly.log 2>&1; then
      echo "[$(date -u +%FT%TZ)] nightly pass OK" >> /ksadb/state/nightly.log
    else
      echo "[$(date -u +%FT%TZ)] nightly pass FAILED rc=$?" >> /ksadb/state/nightly.log
    fi
  fi
  sleep 300
done