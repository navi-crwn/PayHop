#!/usr/bin/env bash
# install.sh run again over an install: the port, the database, the hub and the key for saved data stay, unless a flag
# says otherwise. Runs in a scratch folder with stand-ins for go, node, npm, php and curl. Nothing is downloaded and no hub is asked.
set -eu
root=$(cd "$(dirname "$0")/.." && pwd)
tmp=$(mktemp -d); trap 'rm -rf "$tmp"' EXIT
bad=0
check() { if [ "$2" = 1 ]; then echo "ok   $1"; else echo "FAIL $1"; sed 's/^/     /' "$tmp/log"; bad=1; fi; }
is() { if "$@" >/dev/null 2>&1; then echo 1; else echo 0; fi; }
stub() { printf '#!/bin/sh\n%s\n' "$2" >"$tmp/bin/$1"; chmod +x "$tmp/bin/$1"; }
secret=0123456789012345678901234567890123456789

installed() {   # an install that belongs to the hub in $tmp/hub and runs on port 18931
  rm -rf "$tmp/bin" "$tmp/app" "$tmp/hub" "$tmp/hel-hub"; mkdir -p "$tmp/bin" "$tmp/app/bin" "$tmp/hub" "$tmp/store"
  stub go 'echo go version go1.99.0 linux/amd64'; stub node 'echo v24.0.0'; stub npm :; stub curl 'echo "$*" >>"'"$tmp"'/asked"'
  stub git 'case "$*" in *clone*) echo "$*" >>"'"$tmp"'/cloned"; exit 1;; esac; echo v1'
  stub php 'echo "$*" >>"'"$tmp"'/php"; case "$*" in *list*) echo "hop:app-add x";; *) echo '"$secret"';; esac'
  printf '#!/bin/sh\nsleep 5\n' >"$tmp/app/bin/payhop"; chmod +x "$tmp/app/bin/payhop"
  cp "$root/install.sh" "$tmp/app/"; echo 'module x' >"$tmp/app/go.mod"
  echo 'APP_URL=http://localhost:18930' >"$tmp/hub/.env"; : >"$tmp/hub/artisan"; rm -f "$tmp/asked" "$tmp/cloned" "$tmp/php"
  cat >"$tmp/app/.env" <<ENV
PAYHOP_ADDR=0.0.0.0:18931
PAYHOP_DB=$tmp/store/payhop.db
PAYHOP_BASE_URL=http://localhost:18931
PAYHOP_PROFILE_KEY=a2V5
PAYHOP_SSO_URL=http://localhost:18930
PAYHOP_SSO_SECRET=$secret
HOP_HUB_DIR=$tmp/hub
ENV
}
again() { rc=0; (cd "$tmp/app" && PATH="$tmp/bin:$PATH" PHP_BIN=php bash ./install.sh --yes --no-star "$@" </dev/null) >"$tmp/log" 2>&1 || rc=$?; }
has() { grep -qxF "$1" "$tmp/app/.env"; }

installed; again
check "again with no flags: works" "$([ "$rc" = 0 ] && echo 1 || echo 0)"
check "no second hub is installed" "$([ ! -e "$tmp/cloned" ] && [ ! -e "$tmp/hel-hub" ] && echo 1 || echo 0)"
check "the hub hears the port that is really used" "$(is grep -q -- 'hop:app-add payhop --url http://localhost:18931 .*--port 18931' "$tmp/php")"
check "the self-test asks that port" "$(is grep -q ':18931/healthz' "$tmp/asked")"
check "the settings are the same as before" "$(for l in PAYHOP_ADDR=0.0.0.0:18931 "PAYHOP_DB=$tmp/store/payhop.db" PAYHOP_BASE_URL=http://localhost:18931 PAYHOP_PROFILE_KEY=a2V5 PAYHOP_SSO_URL=http://localhost:18930 "PAYHOP_SSO_SECRET=$secret"; do has "$l" || { echo 0; exit; }; done; echo 1)"
check "the summary names the folder of the database" "$(is grep -q "Data  *$tmp/store" "$tmp/log")"

installed; rm -r "$tmp/hub"; again
check "a hub on another computer: kept, with its secret" "$([ "$rc" = 0 ] && [ ! -e "$tmp/cloned" ] && has PAYHOP_SSO_URL=http://localhost:18930 && has "PAYHOP_SSO_SECRET=$secret" && echo 1 || echo 0)"

installed; printf 'PAYHOP_SSO_URL=https://hub.example.test\nPAYHOP_SSO_SECRET=%s\n' "$secret" >"$tmp/app/.env"; again -y
check "only the hub's address and secret in .env: that hub stays, no new one" "$([ "$rc" = 0 ] && [ ! -e "$tmp/cloned" ] && [ ! -e "$tmp/php" ] && has PAYHOP_SSO_URL=https://hub.example.test && has "PAYHOP_SSO_SECRET=$secret" && is grep -q 'from the hub https://hub.example.test' "$tmp/log" || echo 0)"

installed; again --port 18941
check "--port moves the server, its address and what the hub knows" "$([ "$rc" = 0 ] && has PAYHOP_ADDR=0.0.0.0:18941 && has PAYHOP_BASE_URL=http://localhost:18941 && is grep -q -- '--port 18941' "$tmp/php" || echo 0)"

installed; printf 'services:\n    ports:\n      - "127.0.0.1:18951:8080"\n    volumes:\n      - "%s/store:/data"\n' "$tmp" >"$tmp/app/compose.local.yml"
sed -i.bak -e 's#^PAYHOP_ADDR=.*#PAYHOP_ADDR=:8080#' -e 's#^PAYHOP_DB=.*#PAYHOP_DB=/data/payhop.db#' "$tmp/app/.env"; stub docker :; again
check "docker: stays docker, on its port and with its folder" "$([ "$rc" = 0 ] && has PAYHOP_ADDR=:8080 && grep -q '127.0.0.1:18951:8080' "$tmp/app/compose.local.yml" && is grep -q "$tmp/store:/data" "$tmp/app/compose.local.yml" || echo 0)"

for o in --port --hub-url; do
  installed; again "$o"
  check "$o without a value: says so and stops" "$([ "$rc" = 2 ] && is grep -q -- "$o needs a value" "$tmp/log" || echo 0)"
done

# what the scripts make in the folder never shows up as something to commit
git init -q "$tmp/repo"; cp "$root/.gitignore" "$tmp/repo/"
check "git leaves settings, database and program alone" "$(cd "$tmp/repo" && for f in .env .env.backup-20260101000000 data/payhop.db data/payhop.db-wal backups/x.db bin/payhop start.sh compose.local.yml deploy/generated/payhop.service; do git check-ignore -q "$f" || { echo 0; exit; }; done; echo 1)"
exit "$bad"
