#!/usr/bin/env bash
# uninstall.sh removes what PayHop made, by name, and never a folder with something of yours in it.
set -eu
root="$(cd "$(dirname "$0")/.." && pwd)"
tmp="$(mktemp -d)"; trap 'rm -rf "$tmp"' EXIT
bad=0
check() { if [ "$2" = 1 ]; then echo "ok   $1"; else echo "FAIL $1"; sed 's/^/     /' "$tmp/log" 2>/dev/null; bad=1; fi; }
yes_if() { if "$@"; then echo 1; else echo 0; fi; }
app="$tmp/my apps/pay hop"   # a folder with a space, so every path is tried with one
made() {   # made PAYHOP_DB-value DATA-folder: an install that has run and was updated once
  rm -rf "$tmp/my apps" "$tmp/bin" "$tmp/home"; mkdir -p "$app/bin" "$app/backups" "$app/deploy/generated" "$tmp/bin" "$tmp/home" "$2"
  cp "$root/uninstall.sh" "$app/"; echo 'module x' >"$app/go.mod"; echo source >"$app/README.md"
  touch "$app/bin/payhop" "$app/start.sh" "$app/deploy/generated/payhop.service" "$app/.env.backup-20260101000000" "$app/backups/payhop-20260101-000000.db" "$app/backups/payhop-before-hub-20260101-000000.db-wal"
  printf 'PAYHOP_ADDR=127.0.0.1:18931\n%s\n' "$1" >"$app/.env"
  touch "$2/payhop.db" "$2/payhop.db-wal" "$2/payhop.db-shm"
  printf '#!/bin/sh\nexit 1\n' >"$tmp/bin/systemctl"; printf '#!/bin/sh\n:\n' >"$tmp/bin/docker"; chmod +x "$tmp/bin/"*
}
run() { rc=0; (cd "$app" && HOME="$tmp/home" PATH="$tmp/bin:$PATH" bash ./uninstall.sh "$@" </dev/null) >"$tmp/log" 2>&1 || rc=$?; }
gone() { local p; for p in "$@"; do if [ -e "$p" ]; then echo "still there: $p" >>"$tmp/log"; return 1; fi; done; }
there() { local p; for p in "$@"; do if [ ! -e "$p" ]; then echo "gone: $p" >>"$tmp/log"; return 1; fi; done; }
own() { gone "$1/payhop.db" "$1/payhop.db-wal" "$1/payhop.db-shm" "$app/.env" "$app/.env.backup-20260101000000" "$app/backups" "$app/bin" "$app/start.sh" "$app/deploy/generated"; }

d="$tmp/my disk"
made "PAYHOP_DB=\"$d/payhop.db\"" "$d"; touch "$d/photo.jpg" "$d/.hidden"; mkdir "$d/letters"; echo mine >"$d/letters/a b.txt"; touch "$app/backups/mine.zip" "$app/bin/mine"
run --purge --yes --dry-run
check "--dry-run: nothing goes" "$([ "$rc" = 0 ] && there "$d/payhop.db" "$app/.env" "$app/backups/payhop-20260101-000000.db" "$app/bin/payhop" && echo 1 || echo 0)"
run --purge --yes
check "--purge with your files next to the database: only what PayHop made goes" "$([ "$rc" = 0 ] && gone "$d/payhop.db" "$d/payhop.db-wal" "$d/payhop.db-shm" "$app/.env" "$app/backups/payhop-20260101-000000.db" && there "$d/photo.jpg" "$d/.hidden" "$d/letters/a b.txt" "$app/backups/mine.zip" "$app/bin/mine" "$app/README.md" && echo 1 || echo 0)"
check "it names the files that go before it starts" "$([ "$(sed '/Continue/q;/^ .✓/q' "$tmp/log" | grep -cxF -e "     $d/payhop.db" -e "     $d/payhop.db-wal" -e '     .env' -e '     backups/payhop-20260101-000000.db')" = 4 ] && echo 1 || echo 0)"
check "and what stays" "$(yes_if grep -qx '     photo.jpg' "$tmp/log")"
made "PAYHOP_DB=\"$d/payhop.db\"" "$d"; rm -r "$d"; mkdir "$d"; touch "$d/payhop.db"; run --purge --yes
check "--purge, nothing else in the folders: they go too, the program's folder stays" "$(own "$d" && gone "$d" && there "$app/README.md" && echo 1 || echo 0)"
made PAYHOP_DB=data/payhop.db "$app/data"; run --purge --yes
check "--purge, a folder written relative to the program" "$(own "$app/data" && gone "$app/data" && there "$app/README.md" && echo 1 || echo 0)"
for v in PAYHOP_DB=payhop.db ''; do
  made "$v" "$app"; run --purge --yes
  check "--purge, ${v:-no PAYHOP_DB}: the database next to the program goes, the program's folder stays" "$(own "$app" && there "$app/README.md" "$app/go.mod" && echo 1 || echo 0)"
done
made "PAYHOP_DB=$tmp/home/payhop.db" "$tmp/home"; run --purge --yes
check "--purge, the database in the home folder: the home folder stays, also when it is empty" "$(own "$tmp/home" && there "$tmp/home" && echo 1 || echo 0)"
made PAYHOP_DB=/data/payhop.db "$d"; printf '    volumes:\n      - "%s:/data"\n' "$d" >"$app/compose.local.yml"; touch "$d/photo.jpg"; run --purge --yes
check "--purge with docker: the same, in the mounted folder" "$(own "$d" && there "$d/photo.jpg" && echo 1 || echo 0)"
made PAYHOP_DB=/data/payhop.db "$d"; printf '    volumes:\n      - payhop-data:/data\n' >"$app/compose.local.yml"; run --purge --yes
check "--purge with a docker volume of your own: says that the database stays" "$([ "$rc" = 0 ] && gone "$app/.env" && there "$d/payhop.db" && grep -q 'delete the volume yourself' "$tmp/log" && echo 1 || echo 0)"
made PAYHOP_DB=data/payhop.db "$app/data"; run --yes
check "without --purge: database, settings and copies stay, and it says that they are in the folder" "$([ "$rc" = 0 ] && there "$app/data/payhop.db" "$app/.env" "$app/backups/payhop-20260101-000000.db" && gone "$app/bin" "$app/start.sh" && grep -q 'Your database is in it' "$tmp/log" && echo 1 || echo 0)"
line="$(sed -n 's/.*when you are sure:  //p' "$tmp/log")"
check "the line for removing the folder names that folder, with its space" "$([ "$(eval "set -- ${line#rm -rf }"; echo "$#:$1")" = "1:$app" ] && echo 1 || echo 0)"
exit "$bad"
