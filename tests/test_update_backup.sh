#!/usr/bin/env bash
# update.sh, and install.sh when it joins a hub, must not change anything when they cannot copy the database first. Runs them in a scratch clone with stand-ins
# for go, npm and (where a case needs it) sqlite3 and cp. Nothing is downloaded and no hub is asked.
set -eu
root=$(cd "$(dirname "$0")/.." && pwd)
tmp=$(mktemp -d); trap 'rm -rf "$tmp"' EXIT
export GIT_CONFIG_GLOBAL=/dev/null GIT_AUTHOR_NAME=t GIT_AUTHOR_EMAIL=t@example.test GIT_COMMITTER_NAME=t GIT_COMMITTER_EMAIL=t@example.test
bad=0
check() { if [ "$2" = 1 ]; then echo "ok   $1"; else echo "FAIL $1"; sed 's/^/     /' "$tmp/log"; bad=1; fi; }
is() { if "$@" >/dev/null 2>&1; then echo 1; else echo 0; fi; }

# a fresh install one version behind its origin, with only the tools a case allows on its PATH
fresh() {
  rm -rf "$tmp/w"; mkdir -p "$tmp/w/bin" "$tmp/w/data"
  git init -q -b main "$tmp/w/origin"
  (cd "$tmp/w/origin" && cp "$root/update.sh" . && echo 'module x' >go.mod && printf '.env\nbackups/\nbin/\nran\n' >.gitignore && git add -A && git commit -qm one)
  git clone -q "$tmp/w/origin" "$tmp/w/app"
  (cd "$tmp/w/origin" && echo two >new && git add new && git commit -qm two)
  printf 'PAYHOP_DB="%s/w/data/payhop.db"\nPAYHOP_SSO_URL=https://hub.example.test\n' "$tmp" >"$tmp/w/app/.env"
  echo main-file >"$tmp/w/data/payhop.db"; echo newest-rows >"$tmp/w/data/payhop.db-wal"
  local t; for t in bash sh env; do ln -s "$(command -v $t)" "$tmp/w/bin/$t"; done
  # the other tools run with the PATH this test was started with, so a wrapper of somebody's own around one still works
  for t in git sed head date mkdir chmod cat rm cp mv ls grep dirname basename tr cut uname id sleep tail sort; do
    printf '#!/bin/sh\nPATH="%s" exec %s "$@"\n' "$PATH" "$t" >"$tmp/w/bin/$t"; chmod +x "$tmp/w/bin/$t"
  done
  for t in go npm; do printf '#!/bin/sh\necho %s >>"%s/w/app/ran"\n' "$t" "$tmp" >"$tmp/w/bin/$t"; chmod +x "$tmp/w/bin/$t"; done
}
stub() { rm -f "$tmp/w/bin/$1"; printf '#!/bin/sh\n%s\n' "$2" >"$tmp/w/bin/$1"; chmod +x "$tmp/w/bin/$1"; }
run() { rc=0; (cd "$tmp/w/app" && PATH="$tmp/w/bin" bash ./update.sh "$@" </dev/null) >"$tmp/log" 2>&1 || rc=$?; }
untouched() { [ "$rc" != 0 ] && [ ! -e "$tmp/w/app/new" ] && [ ! -e "$tmp/w/app/ran" ] && [ -z "$(ls "$tmp/w/app/backups" 2>/dev/null)" ]; }
updated() { [ "$rc" = 0 ] && [ -e "$tmp/w/app/new" ] && [ -e "$tmp/w/app/ran" ]; }

fresh; stub sqlite3 'echo "Error: database or disk is full" >&2; exit 1'; run --yes
check "sqlite3 fails: stops, nothing fetched or built, no half copy" "$(is untouched)"
check "sqlite3 fails: says why" "$(is grep -q 'disk is full' "$tmp/log")"
run --yes --no-backup
check "--no-backup goes on" "$(is updated)"

fresh; stub sqlite3 'case "$2" in .backup*) echo half >"$(echo "$2" | cut -d"'"'"'" -f2)";; *) echo "row 3 missing from index";; esac'; run --yes
check "a damaged copy: stops and removes it" "$(is untouched)"

fresh; stub sqlite3 'case "$2" in .backup*) echo copy >"$(echo "$2" | cut -d"'"'"'" -f2)";; *) echo ok;; esac'; run --yes
check "a good copy: updates" "$(is updated)"
check "a good copy: it is there and private" "$(is test "$(cat "$tmp"/w/app/backups/*.db) $(ls -l "$tmp"/w/app/backups/*.db | cut -c1-10)" = "copy -rw-------")"

fresh; run --yes
check "no sqlite3: the plain copy has the -wal file too" "$([ "$(cat "$tmp"/w/app/backups/*.db "$tmp"/w/app/backups/*.db-wal 2>/dev/null)" = "$(printf 'main-file\nnewest-rows')" ] && is updated || echo 0)"

fresh; stub cp 'case "$1" in *-wal) echo "cp: No space left on device" >&2; exit 1;; esac; PATH="'"$PATH"'" exec cp "$@"'; run --yes
check "no sqlite3 and the disk fills up on the -wal file: stops, no half copy" "$(is untouched)"

fresh; rm "$tmp"/w/data/*; run --yes
check "no database yet (never started): updates" "$(is updated)"

fresh; sed -i.bak 's#/data/payhop.db#/nowhere/payhop.db#' "$tmp/w/app/.env"; run --yes
check "the database's folder cannot be reached: stops" "$(is untouched)"

# the path in .env is one inside a container
fresh; sed -i.bak 's#^PAYHOP_DB=.*#PAYHOP_DB=/data/payhop.db#' "$tmp/w/app/.env"; run --yes
check "docker path and no compose.local.yml: stops, and never says there is nothing to copy" "$(! grep -q 'nothing to copy' "$tmp/log" && is untouched || echo 0)"
check "docker path and no compose.local.yml: names the path in .env" "$(is grep -q ' /data/payhop.db' "$tmp/log")"
printf '    volumes:\n      - payhop-data:/data\n' >"$tmp/w/app/compose.local.yml"; stub docker "echo docker >>'$tmp/w/app/ran'"; run --yes
check "docker with a volume that is no folder here: stops, and never says there is nothing to copy" "$(! grep -q 'nothing to copy' "$tmp/log" && is untouched || echo 0)"
cp "$root/uninstall.sh" "$tmp/w/app/"; rm "$tmp/w/app/compose.local.yml"; (cd "$tmp/w/app" && PATH="$tmp/w/bin" bash ./uninstall.sh --yes --dry-run </dev/null) >"$tmp/log" 2>&1 || true
check "uninstall.sh, docker path and no compose.local.yml: does not end without a word" "$(is grep -q 'the database in /data inside the container' "$tmp/log")"
compose() { printf '    volumes:\n      - "%s:/data"\n' "$1" >"$tmp/w/app/compose.local.yml"; stub docker "echo docker >>'$tmp/w/app/ran'"; }
compose "$tmp/w/data"; run --yes
check "docker: copies the file in the mounted folder" "$([ "$(cat "$tmp"/w/app/backups/*.db 2>/dev/null)" = main-file ] && is updated || echo 0)"

fresh; sed -i.bak '/^PAYHOP_DB=/d' "$tmp/w/app/.env"; echo in-the-folder >"$tmp/w/app/payhop.db"; run --yes
check "no PAYHOP_DB: copies the file the server uses then" "$([ "$(cat "$tmp"/w/app/backups/*.db 2>/dev/null)" = in-the-folder ] && is updated || echo 0)"
fresh; sed -i.bak '/^PAYHOP_DB=/d' "$tmp/w/app/.env"; mkdir "$tmp/w/app/d"; echo mounted >"$tmp/w/app/d/payhop.db"; compose ./d; run --yes
check "docker, no PAYHOP_DB and a relative folder: copies that file" "$([ "$(cat "$tmp"/w/app/backups/*.db 2>/dev/null)" = mounted ] && is updated || echo 0)"

# joining a hub with install.sh: the copy comes first, and the hub is written to .env only after it
join() {
  fresh; cp "$root/install.sh" "$tmp/w/app/"; stub sqlite3 'case "$2" in .backup*) echo copy >"$(echo "$2" | cut -d"'"'"'" -f2)";; *) echo ok;; esac'; printf '%s\n' "$1" >"$tmp/w/app/.env"
  printf '#!/bin/sh\necho go version go1.99.0 linux/amd64\n' >"$tmp/w/bin/go"; printf '#!/bin/sh\necho v24.0.0\n' >"$tmp/w/bin/node"; chmod +x "$tmp/w/bin/go" "$tmp/w/bin/node"
  rc=0; (cd "$tmp/w/app" && PATH="$tmp/w/bin:$PATH" bash ./install.sh -y --dir "$tmp/w/app" --port 18874 --run none --hub existing --hub-url https://hub.example.test --hub-secret 0123456789012345678901234567890123456789 --no-star "${@:2}" </dev/null) >"$tmp/log" 2>&1 || rc=$?
}
joined() { grep -q '^PAYHOP_SSO_URL=' "$tmp/w/app/.env"; }
join PAYHOP_DB=/data/payhop.db
check "joining, docker path and no compose.local.yml: stops before anything" "$([ "$rc" != 0 ] && ! joined && is grep -q '(/data/payhop.db.*--data DIR' "$tmp/log" || echo 0)"
join PAYHOP_DB=/data/payhop.db --data "$tmp/w/data"
check "joining, the same with --data: copies the database in that folder and goes on" "$(joined && is ls "$tmp"/w/app/backups/payhop-before-hub-*.db || echo 0)"
join "PAYHOP_DB=$tmp/w/nowhere/payhop.db"
check "joining, the folder cannot be reached: stops before anything" "$([ "$rc" != 0 ] && ! joined && [ ! -e "$tmp/w/nowhere" ] && is grep -q 'Nothing was changed' "$tmp/log" || echo 0)"
join "PAYHOP_DB=$tmp/w/data/payhop.db"
check "joining: the database is copied first" "$(joined && is ls "$tmp"/w/app/backups/payhop-before-hub-*.db || echo 0)"
join "PAYHOP_DB=$tmp/w/app/payhop.db"
check "joining, never started: says there is nothing to copy and goes on" "$(joined && is grep -q 'nothing to copy' "$tmp/log" || echo 0)"
exit "$bad"
