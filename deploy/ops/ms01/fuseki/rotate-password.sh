#!/bin/sh
# rotate-password.sh — rotate the Fuseki KG admin password. Runs on GB10.
#
# Generates a fresh password, stores it in ~/dev/fhrs/.env as
# FUSEKI_ADMIN_PASSWORD, applies it to ms01's shiro.ini, restarts the
# Fuseki container, and verifies auth (anon reads OK, admin protected).
# Verification curls ms01's tailnet bind IP (100.123.139.125:3033, same as
# kg-reload.sh) — the host port is bound to the tailnet IP, not localhost.
# The password is never printed. Requires ssh ms01 key auth + openssl.
set -eu
umask 077

ENV_FILE="$HOME/dev/fhrs/.env"
PW_FILE=/tmp/fuseki-pw
APPLY_FILE=/tmp/fuseki-apply.sh

# 1. Fresh password.
PW="$(openssl rand -hex 24)"

# 2. Upsert into the credential home (chmod 600).
touch "$ENV_FILE"
if grep -q '^FUSEKI_ADMIN_PASSWORD=' "$ENV_FILE"; then
  sed -i "s/^FUSEKI_ADMIN_PASSWORD=.***" "$ENV_FILE"
else
  echo "FUSEKI_ADMIN_PASSWORD=***" >> "$ENV_FILE"
fi
chmod 600 "$ENV_FILE"

# 3. Stage the password + an apply-script for ms01.
printf '%s' "$PW" > "$PW_FILE"
cat > "$APPLY_FILE" <<'EOS'
set -eu
umask 077
export DOCKER_HOST=unix:///run/docker.sock
PW="$(cat /tmp/fuseki-pw)"
sed -i "s|^admin=.*|admin=$PW|" "$HOME/docker/fuseki/base/shiro.ini"
docker restart fuseki-ksadb >/dev/null
sleep 6
echo "container: $(docker inspect fuseki-ksadb --format '{{.State.Status}}')"
echo "anon sparql read (expect 200): $(curl -s -o /dev/null -w '%{http_code}' -G 'http://100.123.139.125:3033/ksadb/sparql' --data-urlencode 'query=SELECT (COUNT(*)) WHERE { ?s ?p ?o }')"
echo "admin no-auth (expect 401): $(curl -s -o /dev/null -w '%{http_code}' 'http://100.123.139.125:3033/$/server')"
echo "admin new-pw (expect 200): $(curl -s -o /dev/null -w '%{http_code}' -u "admin:$PW" 'http://100.123.139.125:3033/$/server')"
shred -u /tmp/fuseki-pw
EOS
chmod 700 "$APPLY_FILE"

# 4. Ship + run on ms01.
scp -q "$PW_FILE" "$APPLY_FILE" ms01:/tmp/
ssh ms01 "sh /tmp/fuseki-apply.sh; shred -u /tmp/fuseki-apply.sh"

# 5. Clean up GB10 staging.
shred -u "$PW_FILE" "$APPLY_FILE" 2>/dev/null || rm -f "$PW_FILE" "$APPLY_FILE"

echo "ROTATED — new Fuseki admin password is in $ENV_FILE (FUSEKI_ADMIN_PASSWORD)."