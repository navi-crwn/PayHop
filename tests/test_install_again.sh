#!/usr/bin/env bash
# install.sh on a computer without PayHop, and run again over an install: the first run ends with a program that has its
# settings; in the second one the port, the database, the hub and the key for saved data stay, unless a flag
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
sourced() { (set -a; . "$tmp/app/.env"; eval "printf %s \"\${$1-}\""); }   # the value the server gets from start.sh

# a sentence about a setting that starts with its name is not the setting
: >"$tmp/log"
for script in install.sh update.sh uninstall.sh; do
  put() { (eval "$(sed -n '/^set_env() {/,/^}/p' "$root/$script")"; set_env "$tmp/set" KEY "$1"); }
  printf '# KEY=off goes without it\nKEY=true\n' >"$tmp/set"; put false
  check "$script, set_env: the line in use changes, the comment above it stays" "$([ "$(cat "$tmp/set")" = "$(printf '# KEY=off goes without it\nKEY=false')" ] && echo 1 || echo 0)"
  printf 'A=1\n#KEY=\nB=2\n' >"$tmp/set"; put 'a\b'
  check "$script, set_env: with no line in use, the one behind a # is taken" "$([ "$(cat "$tmp/set")" = "$(printf 'A=1\nKEY="a\\\\b"\nB=2')" ] && echo 1 || echo 0)"
done

# the first install: no .env yet. The secret has every character that .env needs to escape.
odd='01234567890123456789$HOME"quoted"\back\\slash'
first() { installed; rm "$tmp/app/.env"; again --hub existing --hub-url https://hub.example.test --hub-secret "$odd" --port 18961 --data "$tmp/store" "$@"; }
first
check "first install: goes on to the end" "$([ "$rc" = 0 ] && is grep -q 'PayHop is installed in' "$tmp/log" || echo 0)"
check "first install: .env is there, private, with port, database, address and hub" "$([ "$(ls -l "$tmp/app/.env" | cut -c1-10)" = -rw------- ] && has PAYHOP_ADDR=127.0.0.1:18961 && has "PAYHOP_DB=$tmp/store/payhop.db" && has PAYHOP_BASE_URL=http://localhost:18961 && has PAYHOP_SSO_URL=https://hub.example.test && echo 1 || echo 0)"
check "first install: the server gets the secret as it was typed" "$([ "$(sourced PAYHOP_SSO_SECRET)" = "$odd" ] && echo 1 || echo 0)"
cp "$tmp/app/.env" "$tmp/before"; again
check "then again: the same .env, letter for letter" "$([ "$rc" = 0 ] && is cmp "$tmp/before" "$tmp/app/.env" || echo 0)"
stub docker :; first --run docker
check "first install with docker: settings and compose file" "$([ "$rc" = 0 ] && has PAYHOP_DB=/data/payhop.db && is grep -q '127.0.0.1:18961:8080' "$tmp/app/compose.local.yml" || echo 0)"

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

# PayHop still runs while install.sh is run again: the old program must not answer for the new one
installed; mkdir "$tmp/old"; echo ok >"$tmp/old/healthz"
python3 -m http.server 18931 --bind 127.0.0.1 --directory "$tmp/old" >/dev/null 2>&1 & old=$!
for i in 1 2 3 4 5 6 7 8 9 10; do if (exec 3<>/dev/tcp/127.0.0.1/18931) 2>/dev/null; then break; fi; sleep 0.3; done
again
check "PayHop runs: the new program is tried on another port, and it says that the old one still runs" "$([ "$rc" = 0 ] && grep -q '127.0.0.1:18932/healthz' "$tmp/asked" && ! grep -q ':18931/healthz' "$tmp/asked" && grep -q 'Port 18931 is taken.*old program' "$tmp/log" && is has PAYHOP_ADDR=0.0.0.0:18931 || echo 0)"
printf '#!/bin/sh\necho broken; exit 1\n' >"$tmp/app/bin/payhop"; again
check "PayHop runs, and the new program does not start: says so" "$([ "$rc" != 0 ] && is grep -q 'It did not answer' "$tmp/log" || echo 0)"
kill "$old"; wait "$old" 2>/dev/null || true

# lines to copy, in a folder with a space
for way in foreground systemd docker; do
  installed; stub docker :; mkdir -p "$tmp/my apps"; rm -rf "$tmp/my apps/pay hop"; mv "$tmp/app" "$tmp/my apps/pay hop"; ln -s "$tmp/my apps/pay hop" "$tmp/app"
  again --run "$way" --dir "$tmp/my apps/pay hop"
  line="$(sed -n -e 's/.*Start it:[^ ]* *cd /cd /p' -e 's/^ *sudo cp /cp /p' "$tmp/log")"; line="${line%% &&*}"
  check "$way, a folder with a space: the line to copy names it whole" "$(eval "set -- $line"; case "$way" in systemd) [ "$#" = 3 ] && [ "$2" = "$tmp/my apps/pay hop/deploy/generated/payhop.service" ];; *) [ "$#" = 2 ] && [ "$2" = "$tmp/my apps/pay hop" ];; esac && echo 1 || echo 0)"
  if [ "$way" = systemd ]; then check "systemd, a folder with a space: the unit starts the program in it" "$(is grep -qx "ExecStart=\"$tmp/my apps/pay hop/bin/payhop\"" "$tmp/app/deploy/generated/payhop.service")"; fi
  rm "$tmp/app"
done

# another way to run: the same database and port
installed; echo rows >"$tmp/store/payhop.db"; stub docker 'echo "$*" >>"'"$tmp"'/docker"'; again --run docker
check "from start.sh to docker: the same port and data folder" "$([ "$rc" = 0 ] && has PAYHOP_ADDR=:8080 && has PAYHOP_DB=/data/payhop.db && has PAYHOP_PROFILE_KEY=a2V5 && grep -q '127.0.0.1:18931:8080' "$tmp/app/compose.local.yml" && is grep -q "$tmp/store:/data" "$tmp/app/compose.local.yml" || echo 0)"
again --run foreground
check "and back: the container is stopped, the same port and database" "$([ "$rc" = 0 ] && has PAYHOP_ADDR=127.0.0.1:18931 && has "PAYHOP_DB=$tmp/store/payhop.db" && [ ! -e "$tmp/app/compose.local.yml" ] && is grep -q 'compose.local.yml down' "$tmp/docker" || echo 0)"
again --run systemd; again
check "systemd: stays systemd" "$([ "$rc" = 0 ] && has PAYHOP_ADDR=127.0.0.1:18931 && is grep -q 'Run  *systemd' "$tmp/log" || echo 0)"

# .env written anew on request ("Keep it?" no): still the same database, whatever its name
installed; mv "$tmp/store/payhop.db" "$tmp/store/shop.db" 2>/dev/null || echo rows >"$tmp/store/shop.db"; sed -i.bak "s#^PAYHOP_DB=.*#PAYHOP_DB=$tmp/store/shop.db#" "$tmp/app/.env"
sed 's/confirm ".env already exists. Keep it?" y/false/' "$tmp/app/install.sh" >"$tmp/new" && mv "$tmp/new" "$tmp/app/install.sh"; again
check "a new .env on request: the same database and key" "$([ "$rc" = 0 ] && ls "$tmp"/app/.env.backup-* >/dev/null && has "PAYHOP_DB=$tmp/store/shop.db" && is has PAYHOP_PROFILE_KEY=a2V5 || echo 0)"

# never an empty database next to the one that is there
for way in foreground docker; do
  installed; echo rows >"$tmp/store/payhop.db"; stub docker :; again --run "$way"; cp "$tmp/app/.env" "$tmp/before"; again --data "$tmp/empty"
  check "$way, --data names a folder without the database: stops, changes nothing" "$([ "$rc" != 0 ] && [ ! -e "$tmp/empty" ] && cmp -s "$tmp/before" "$tmp/app/.env" && is grep -q "$tmp/store/payhop.db" "$tmp/log" || echo 0)"
  mkdir "$tmp/empty"; cp "$tmp/store/payhop.db" "$tmp/empty/"; again --data "$tmp/empty"
  check "$way, --data names the folder the database was copied to: goes on with it" "$([ "$rc" = 0 ] && { has "PAYHOP_DB=$tmp/empty/payhop.db" || grep -q "$tmp/empty:/data" "$tmp/app/compose.local.yml"; } && echo 1 || echo 0)"
  rm -r "$tmp/empty"
done
installed; sed -i.bak -e 's#^PAYHOP_ADDR=.*#PAYHOP_ADDR=:8080#' -e 's#^PAYHOP_DB=.*#PAYHOP_DB=/data/payhop.db#' "$tmp/app/.env"; stub docker :
printf '    ports:\n      - "127.0.0.1:18951:8080"\n    volumes:\n      - payhop-data:/data\n' >"$tmp/app/compose.local.yml"; cp "$tmp/app/compose.local.yml" "$tmp/before"; again
check "docker with a volume of your own: stops instead of guessing a folder" "$([ "$rc" != 0 ] && cmp -s "$tmp/before" "$tmp/app/compose.local.yml" && is grep -q -- '--data DIR' "$tmp/log" || echo 0)"
again --data "$tmp/empty"
check "the same, --data names a folder without the database: stops, changes nothing" "$([ "$rc" != 0 ] && [ ! -e "$tmp/empty" ] && is cmp -s "$tmp/before" "$tmp/app/compose.local.yml" || echo 0)"
installed; sed -i.bak "s#^PAYHOP_DB=.*#PAYHOP_DB=$tmp/disk/payhop.db#" "$tmp/app/.env"; again
check "the disk with the database is not connected: stops, makes no folder" "$([ "$rc" != 0 ] && [ ! -e "$tmp/disk" ] && is grep -q "$tmp/disk/payhop.db" "$tmp/log" || echo 0)"

gone() { (cd "$tmp/app" && PATH="$tmp/bin:$PATH" PHP_BIN=php bash ./uninstall.sh --yes "$@" </dev/null) >"$tmp/log" 2>&1 || true; }
stub_docker() { stub docker :; cp "$root/uninstall.sh" "$tmp/app/"; echo rows >"$tmp/store/payhop.db"; }
first --run docker; stub_docker; gone
check "docker, uninstalled: the database stays" "$([ -f "$tmp/store/payhop.db" ] && [ ! -e "$tmp/app/compose.local.yml" ] && echo 1 || echo 0)"
again
check "docker, installed again after that: the same folder and port" "$([ "$rc" = 0 ] && grep -q '127.0.0.1:18961:8080' "$tmp/app/compose.local.yml" && is grep -q "$tmp/store:/data" "$tmp/app/compose.local.yml" || echo 0)"
mkdir -p "$tmp/other"; echo rows >"$tmp/other/payhop.db"; again --data "$tmp/other"; gone --purge
check "docker, another data folder after that: --purge takes that one and leaves the noted one" "$([ ! -e "$tmp/other" ] && [ -f "$tmp/store/payhop.db" ] && echo 1 || echo 0)"
first --run docker; stub_docker; gone; gone --purge
check "docker, --purge after a plain uninstall: finds and removes the database" "$([ ! -e "$tmp/store/payhop.db" ] && ! grep -q 'not found' "$tmp/log" && echo 1 || echo 0)"
mkdir -p "$tmp/store"

for o in --port --hub-url; do
  installed; again "$o"
  check "$o without a value: says so and stops" "$([ "$rc" = 2 ] && is grep -q -- "$o needs a value" "$tmp/log" || echo 0)"
done

# what the scripts make in the folder never shows up as something to commit
git init -q "$tmp/repo"; cp "$root/.gitignore" "$tmp/repo/"
check "git leaves settings, database and program alone" "$(cd "$tmp/repo" && for f in .env .env.backup-20260101000000 data/payhop.db data/payhop.db-wal backups/x.db bin/payhop start.sh compose.local.yml deploy/generated/payhop.service; do git check-ignore -q "$f" || { echo 0; exit; }; done; echo 1)"
exit "$bad"
