#!/usr/bin/env bash
# The scripts run with "set -o pipefail". A reader that stops early (grep -q, head) cuts off the program that still writes,
# and then a line that was found counts as an error: a good hub is "too old", a service is "not there", or the script ends
# without a word. So no pipe in them may end in a reader that stops early.
set -eu
cd "$(dirname "$0")/.."
root="$PWD"
tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT
fail=0
check() { if [ "$2" = 1 ]; then echo "ok   $1"; else echo "FAIL $1"; fail=1; fi; }

for f in install.sh update.sh uninstall.sh deploy/install.sh; do
  bad="$(grep -nE '[^|]\|([^|]*[^|a-z])?(head|grep -[a-zA-Z]*[qm]|sed [^|]*[;0-9]q)' "$f" | grep -vE '^[0-9]+: *#' || true)"
  check "$f: no pipe into a reader that stops early" "$([ -z "$bad" ] && echo 1 || { printf '%s\n' "$bad" | cut -c1-160 >&2; echo 0; })"
done

# the same with programs that write a lot, the wanted line first
mkdir "$tmp/bin" "$tmp/hub"
long() { printf '#!/bin/sh\necho "%s"\ni=0; while [ $i -lt 20000 ]; do echo "line $i of a long list"; i=$((i+1)); done\n' "$2" > "$tmp/bin/$1"; chmod +x "$tmp/bin/$1"; }
fn() { sed -n "/^$2() {.*}\$/p; /^$2() {[^}]*\$/,/^}/p" "$1"; } # one function of a script
run() { bash -c "set -eu -o pipefail; PATH='$tmp/bin':\$PATH; NL=\$'\\n'; have() { command -v \"\$1\" >/dev/null 2>&1; }; ok() { echo \"\$*\"; }; say() { echo \"\$*\"; }; die() { echo \"\$*\"; exit 1; }; q() { printf '%q' \"\$1\"; }; $1"; }

cat > "$tmp/bin/php" <<'P'
#!/bin/sh
if [ "$2" = list ]; then echo "hop:app-add   Add an app"; i=0; while [ $i -lt 20000 ]; do echo "hop:other$i  another command"; i=$((i+1)); done
else echo 0123456789abcdef0123456789abcdef; fi
P
chmod +x "$tmp/bin/php"
out="$(run "$(fn install.sh hub_register); HUB_DIR='$tmp/hub' DRY=0 PHP_BIN=php HOP_SLUG=payhop URL=http://localhost PORT=8090 APP=PayHop HUB_URL=http://hub; hub_register; echo secret \$HUB_SECRET" 2>&1 || true)"
check "a hub with a long list of commands is not called too old" "$(case "$out" in *"secret 0123456789abcdef"*) echo 1 ;; *) echo 0 ;; esac)"
rm "$tmp/bin/php"
printf '#!/bin/sh\necho "nothing here"\n' > "$tmp/bin/php"; chmod +x "$tmp/bin/php"
out="$(run "$(fn install.sh hub_register); HUB_DIR='$tmp/hub' DRY=0 PHP_BIN=php HOP_SLUG=payhop URL=http://localhost PORT=8090 APP=PayHop HUB_URL=http://hub; hub_register" 2>&1 || true)"
check "a hub without the command is called too old" "$(case "$out" in *"too old"*) echo 1 ;; *) echo 0 ;; esac)"

long ss "LISTEN 0 128 127.0.0.1:8090"
for f in install.sh update.sh uninstall.sh; do
  out="$(run "have() { [ \"\$1\" = ss ]; }; $(fn "$root/$f" port_free); if port_free 8090; then echo free; else echo taken; fi" 2>&1 || true)"
  check "$f: a port in use is seen, however much ss writes" "$([ "$out" = taken ] && echo 1 || echo 0)"
  out="$(run "have() { false; }; $(fn "$root/$f" rand_hex); X=\"\$(rand_hex 32)\"; echo \"\$X\"" 2>&1 || true)"
  check "$f: a random key without openssl" "$(printf '%s\n' "$out" | grep -cxE '[a-f0-9]{64}')"
  printf 'KEY="a b"\nKEY=second\n' > "$tmp/env"
  out="$(run "$(fn "$root/$f" get_env); X=\"\$(get_env '$tmp/env' KEY)\"; Y=\"\$(get_env '$tmp/env' NONE)\"; echo \"[\$X][\$Y]\"" 2>&1 || true)"
  check "$f: a setting is read, the first one counts" "$([ "$out" = "[a b][]" ] && echo 1 || echo 0)"
done

# a folder with thousands of other files next to the database, and a long list of backups
mkdir "$tmp/data"; (cd "$tmp/data" && i=0 && while [ $i -lt 3000 ]; do : > "holiday-photo-number-$i.jpg"; i=$((i+1)); done; : > payhop.db)
out="$(run "$(fn uninstall.sh others); $(fn uninstall.sh stays); DATA_FILES=\"$tmp/data/payhop.db
\$(i=0; while [ \$i -lt 5000 ]; do echo /somewhere/backups/payhop-\$i.db; i=\$((i+1)); done)\"; stays '$tmp/data'; echo done" 2>&1 || true)"
check "thousands of other files: the list is short, names no file of PayHop, and the script goes on" "$(case "$out" in *payhop.db*) echo 0 ;; *"and 2995 more"*done) echo 1 ;; *) echo 0 ;; esac)"

long systemctl "payhop.service enabled"
mkdir "$tmp/app"; cp uninstall.sh go.mod "$tmp/app/"; : > "$tmp/app/.env"
out="$(cd "$tmp/app" && PATH="$tmp/bin:$PATH" bash ./uninstall.sh --yes --dry-run 2>&1 || true)"
check "uninstall.sh sees the systemd service in a long list" "$(case "$out" in *"systemd service named payhop is installed"*) echo 1 ;; *) echo 0 ;; esac)"

# more changed files than update.sh lists
mkdir "$tmp/repo"; cp update.sh go.mod "$tmp/repo/"; : > "$tmp/repo/.env"
(cd "$tmp/repo" && git init -q . && i=0 && while [ $i -lt 3000 ]; do echo a > "a-file-with-a-long-name-$i"; i=$((i+1)); done && git add . && git -c user.name=t -c user.email=t@example.test commit -qm first && for f in a-file*; do echo b > "$f"; done)
printf '#!/bin/sh\nexit 0\n' > "$tmp/bin/go"; chmod +x "$tmp/bin/go"
out="$(cd "$tmp/repo" && PATH="$tmp/bin:$PATH" bash ./update.sh --yes 2>&1 || true)"
check "update.sh says that you changed files, also when there are thousands" "$(case "$out" in *"You changed files here"*) echo 1 ;; *) echo 0 ;; esac)"
exit $fail
