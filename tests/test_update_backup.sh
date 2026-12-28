#!/usr/bin/env bash
# update.sh must not change anything when it cannot copy the database first. Runs it in a scratch clone with stand-ins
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
exit "$bad"
