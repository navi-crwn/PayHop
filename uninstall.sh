#!/usr/bin/env bash
# PayHop: uninstall. Run it in the folder where it is installed. --help lists the options.
APP='PayHop'; SLUG='payhop'; HOP_SLUG='payhop'; HUB_KEY='PAYHOP_SSO_URL'; REPO='PayHop'; PORT_DEFAULT=8105
# ---------------------------------------------------------------------------
# Shared helpers (the same in every HOP installer). Plain bash 3.2+, no extras.
# ---------------------------------------------------------------------------
set -eu
set -o pipefail

if [ -t 1 ]; then
  B=$'\033[1m'; D=$'\033[2m'; R=$'\033[31m'; G=$'\033[32m'; Y=$'\033[33m'; C=$'\033[36m'; Z=$'\033[0m'
else
  B=''; D=''; R=''; G=''; Y=''; C=''; Z=''
fi
say()  { printf '%s\n' "$*"; }
hdr()  { printf '\n%s== %s ==%s\n' "$B" "$*" "$Z"; }
ok()   { printf ' %s✓%s %s\n' "$G" "$Z" "$*"; }
warn() { printf ' %s!%s %s\n' "$Y" "$Z" "$*" >&2; }
bad()  { printf ' %s✗%s %s\n' "$R" "$Z" "$*" >&2; }
die()  { bad "$*"; exit 1; }
have() { command -v "$1" >/dev/null 2>&1; }

YES=0; DRY=0; STAR=ask; INTERACTIVE=0
[ -t 0 ] && INTERACTIVE=1
# Run through "curl ... | bash": stdin is the script, so ask on the terminal instead.
claim_tty() {
  [ "$INTERACTIVE" = 1 ] && return 0
  case " $* " in *" --yes "*|*" -y "*) return 0 ;; esac
  if (: </dev/tty) 2>/dev/null; then exec </dev/tty; INTERACTIVE=1; fi
}

# ask VAR "Question" "default": skips the question when VAR is already set
# (by a flag or the environment), and takes the default with --yes.
ask() {
  local var="$1" q="$2" def="${3-}" cur reply
  eval "cur=\${$var-}"
  [ -n "$cur" ] && return 0
  if [ "$YES" = 1 ] || [ "$INTERACTIVE" = 0 ]; then eval "$var=\$def"; return 0; fi
  if [ -n "$def" ]; then printf ' %s?%s %s %s[%s]%s ' "$C" "$Z" "$q" "$D" "$def" "$Z"; else printf ' %s?%s %s ' "$C" "$Z" "$q"; fi
  IFS= read -r reply || reply=''
  eval "$var=\${reply:-\$def}"
}
# ask_secret VAR "Question": no echo; empty means "generate" or "skip" for the caller.
ask_secret() {
  local var="$1" q="$2" cur reply
  eval "cur=\${$var-}"
  [ -n "$cur" ] && return 0
  if [ "$YES" = 1 ] || [ "$INTERACTIVE" = 0 ]; then eval "$var=''"; return 0; fi
  printf ' %s?%s %s ' "$C" "$Z" "$q"
  IFS= read -rs reply || reply=''; printf '\n'
  eval "$var=\$reply"
}
# choose VAR "Question" default opt...: the answer is one of the options.
choose() {
  local var="$1" q="$2" def="$3" cur a ok_=0; shift 3
  eval "cur=\${$var-}"
  if [ -n "$cur" ]; then for a in "$@"; do [ "$a" = "$cur" ] && ok_=1; done; [ $ok_ = 1 ] && return 0; die "--$var: '$cur' is not one of: $*"; fi
  if [ "$YES" = 1 ] || [ "$INTERACTIVE" = 0 ]; then eval "$var=\$def"; return 0; fi
  while :; do
    ask _pick "$q ($*)" "$def"; a="$_pick"; _pick=''
    for ok_ in "$@"; do [ "$ok_" = "$a" ] && { eval "$var=\$a"; return 0; }; done
    warn "Please type one of: $*"
  done
}
# confirm "Question" y|n: true when the answer is yes.
confirm() {
  local q="$1" def="${2:-y}" reply hint='[Y/n]'
  [ "$def" = n ] && hint='[y/N]'
  if [ "$YES" = 1 ] || [ "$INTERACTIVE" = 0 ]; then [ "$def" = y ]; return; fi
  printf ' %s?%s %s %s%s%s ' "$C" "$Z" "$q" "$D" "$hint" "$Z"
  IFS= read -r reply || reply=''
  case "${reply:-$def}" in y|Y|yes|YES|Yes) return 0 ;; *) return 1 ;; esac
}
# proceed "Question": like confirm (default no), but --yes means yes. For steps the person asked for by name.
proceed() { [ "$YES" = 1 ] && return 0; confirm "$1" n; }
rand_hex() { if have openssl; then openssl rand -hex "$1"; else head -c "$1" /dev/urandom | od -An -v -tx1 | tr -d ' \n'; fi; }

# set_env FILE KEY VALUE: replace "KEY=" or "#KEY=" in place, or append.
set_env() {
  local f="$1" k="$2" v="$3" tmp pat
  case "$v" in *[[:space:]\#\"\$\\]*|'') v="\"$(printf '%s' "$v" | sed 's/[\\"$]/\\&/g')\"" ;; esac
  tmp="$(mktemp)"
  # a line in use comes before one behind a "#": that one can be a sentence about the setting
  pat="^#?[ $(printf '\t')]*${k}="; if grep -q "^${k}=" "$f" 2>/dev/null; then pat="^${k}="; fi
  if grep -qE "$pat" "$f" 2>/dev/null; then
    # the value goes in through the environment: "awk -v" would take its backslashes away
    V="$v" P="$pat" awk -v k="$k" 'BEGIN{d=0} { if (!d && $0 ~ ENVIRON["P"]) { print k "=" ENVIRON["V"]; d=1 } else print }' "$f" >"$tmp"
  else
    cat "$f" >"$tmp" 2>/dev/null || true; printf '%s=%s\n' "$k" "$v" >>"$tmp"
  fi
  cat "$tmp" >"$f"; rm -f "$tmp"
}
# get_env FILE KEY: the value as it was given to set_env; nothing, and no error, when there is no such file or key.
get_env() { [ -f "$1" ] || return 0; sed -n "/^$2=/{s/^$2=//p;q;}" "$1" | sed -e '/^"/!b' -e 's/^"//; s/"$//; s/\\\(["$\\]\)/\1/g'; }

port_free() {
  if have lsof; then ! lsof -nP -iTCP:"$1" -sTCP:LISTEN >/dev/null 2>&1
  elif have ss; then ! ss -ltn "sport = :$1" 2>/dev/null | grep LISTEN >/dev/null
  else ! (exec 3<>"/dev/tcp/127.0.0.1/$1") 2>/dev/null; fi
}
free_port() { local p="$1"; while ! port_free "$p"; do p=$((p + 1)); done; echo "$p"; }
disk_free_mb() { df -Pm "${1:-.}" 2>/dev/null | awk 'NR==2{print $4}'; }
version_ge() { [ "$(printf '%s\n%s\n' "$2" "$1" | sort -V | sed -n 1p)" = "$2" ]; }  # version_ge HAVE NEED
open_url() { if have open; then open "$1" >/dev/null 2>&1 || true; elif have xdg-open; then xdg-open "$1" >/dev/null 2>&1 || true; else say "   $1"; fi; }

# After a good install: one question, never silent, never repeated, nothing sent anywhere.
star_prompt() {
  local url="https://github.com/navi-crwn/$REPO"
  [ "$STAR" = no ] && { say "   ${D}If you like $APP: $url${Z}"; return 0; }
  if [ "$STAR" = yes ] || confirm "Open the GitHub page of $APP so you can star it?" y; then
    if have gh && gh auth status >/dev/null 2>&1 && confirm "Star it right now with your GitHub login (gh)?" n; then
      gh api -X PUT "user/starred/navi-crwn/$REPO" >/dev/null 2>&1 && ok "Starred. Thank you!" || { warn "Could not star it; opening the page instead."; open_url "$url"; }
    else
      open_url "$url"
    fi
  fi
  say "   ${D}GitHub: $url${Z}"
}

# q PATH: as it must stand in a command that somebody copies (a folder with a space, a $ ...)
q() { printf '%q' "$1"; }
NL=$'\n'
# Run a step, show it, stop with a clear message when it fails.
step() { local msg="$1"; shift; printf ' %s…%s %s\n' "$D" "$Z" "$msg"; if [ "$DRY" = 1 ]; then say "   (dry run)$(printf ' %q' "$@")"; return 0; fi; "$@" || die "Step failed: $msg"; }

common_usage() {
cat <<USAGE
Options:
  -y, --yes             No questions: use the defaults and any flags below
      --dir DIR         Install into DIR (default: this folder, or ~/$SLUG when run from a download)
      --name NAME       Name of your site, shown in the pages
      --url URL         Public address (default http://localhost:PORT)
      --port N          Port for the built-in server (default $PORT_DEFAULT)
      --run MODE        $RUN_MODES
      --hub MODE        existing | new$HUB_NOTE
      --hub-url URL     Address of the HOP ID hub (with --hub existing)
      --hub-secret S    Shared app secret (or set HOP_SSO_SECRET in the environment)
      --star / --no-star
      --dry-run         Show the steps without running them
  -h, --help
USAGE
}
# HOP family: take this app off the hub it was added to (php artisan hop:app-remove there: the registry row is
# switched off, the hub's .env says disabled, family.list and so start-all.sh drop it). Without the hub on this
# computer, say what to do there.
hop_leave_hub() {
  local hd c php="${PHP_BIN:-php}"
  hd="$(get_env .env HOP_HUB_DIR 2>/dev/null || true)"
  if [ -z "$hd" ]; then
    for c in "$(dirname "$SELF_DIR")/hel-hub" "$(dirname "$SELF_DIR")/hub"; do
      if [ -f "$c/family.list" ] && grep -qE "^$HOP_SLUG [0-9]+ $SELF_DIR\$" "$c/family.list"; then hd="$c"; break; fi
    done
  fi
  if [ -n "$hd" ] && [ -f "$hd/artisan" ]; then
    if [ "$DRY" = 1 ]; then say "   (dry run) cd $(q "$hd") && $(q "$php") artisan hop:app-remove $HOP_SLUG"
    elif (cd "$hd" && "$php" artisan hop:app-remove "$HOP_SLUG" >/dev/null 2>&1); then ok "Taken off the hub in $hd: its launcher and start-all.sh no longer list $APP"
    else warn "Could not take $APP off the hub in $hd. Do it yourself:  cd $(q "$hd") && $(q "$php") artisan hop:app-remove $HOP_SLUG"; fi
  elif grep -qE "^$HUB_KEY=.+" .env 2>/dev/null; then
    say "  At the hub ($(get_env .env "$HUB_KEY")), take $APP off the list: Admin → Apps → Turn off, or there:  php artisan hop:app-remove $HOP_SLUG"
  fi
}
main() {
# ---------------------------------------------------------------------------
# Uninstall PayHop (Go). By default only the built program and scripts go.
# Your data goes only if you say so.
# ---------------------------------------------------------------------------
PURGE=0
while [ $# -gt 0 ]; do
  case "$1" in
    -y|--yes) YES=1 ;; --dry-run) DRY=1 ;; --purge) PURGE=1 ;;
    -h|--help) say "Usage: ./uninstall.sh [--purge] [--yes] [--dry-run]"; say "  --purge  also delete .env, the database and its backups, by name (asks you to type the site name)"; exit 0 ;;
    *) bad "Unknown option: $1"; exit 2 ;;
  esac; shift
done
SELF_DIR="$(cd "$(dirname "${BASH_SOURCE[0]:-$0}")" && pwd)"
cd "$SELF_DIR"
[ -f go.mod ] || die "Run this from the PayHop folder (go.mod not found here)."
hdr "Uninstalling PayHop from $SELF_DIR"
# Where the database is on this computer. In docker the .env has the path inside the container: the compose file says
# which folder that is, and after an uninstall the note in .env. Otherwise /data/... is kept as it stands.
find_db() {
  local mnt; DB_UNSURE=0
  FOUND_DB="$(get_env "$1/.env" PAYHOP_DB)"
  if [ -z "$FOUND_DB" ]; then if [ -f "$1/compose.local.yml" ]; then FOUND_DB=/data/payhop.db; else FOUND_DB=payhop.db; fi; fi   # the server's own defaults
  case "$FOUND_DB" in /data/*)
    mnt="$(sed -n '/".*:\/data"/{s#.*"\(.*\):/data".*#\1#p;q;}' "$1/compose.local.yml" 2>/dev/null)" || mnt=""
    [ -n "$mnt" ] || mnt="$(get_env "$1/.env" PAYHOP_DATA)"   # uninstall.sh leaves it here
    if [ -n "$mnt" ]; then FOUND_DB="$mnt/${FOUND_DB#/data/}"; else DB_UNSURE=1; fi ;;
  esac
  case "$FOUND_DB" in /*) ;; *) FOUND_DB="$1/${FOUND_DB#./}" ;; esac
}
find_db "$SELF_DIR"; DBF="$FOUND_DB"; DATADIR="$(dirname "$DBF")"
[ "$DB_UNSURE" = 0 ] || [ -f "$DBF" ] || DBF=''   # a volume of your own: its files are not in a folder here
here() { local p; for p in "$@"; do if [ -e "$p" ] || [ -L "$p" ]; then printf '%s\n' "$p"; fi; done; }
# What PayHop makes itself, by name. Everything else in these folders is yours and stays.
DATA_FILES="$(here .env .env.backup-*; here backups/payhop-*.db backups/payhop-*.db-wal; [ -z "$DBF" ] || here "$DBF" "$DBF-wal" "$DBF-shm" "$DBF-journal")"
# others FOLDER: what is in it that is not on the list above
others() { local p; for p in "$1"/* "$1"/.[!.]* "$1"/..?*; do if [ -e "$p" ] || [ -L "$p" ]; then case "$NL$DATA_FILES$NL" in *"$NL$p$NL"*) ;; *) printf '%s\n' "${p##*/}" ;; esac; fi; done; }
stays() {   # stays FOLDER: say which files in it are not PayHop's
  local list n; [ -d "$1" ] && [ "$(cd "$1" && pwd -P)" != "$(pwd -P)" ] || return 0
  list="$(others "$1")"; [ -n "$list" ] || return 0
  n="$(printf '%s\n' "$list" | wc -l | tr -d ' ')"
  say "  Stays in $1, not made by PayHop:"; printf '%s\n' "$list" | sed -n '1,5s/^/     /p'
  [ "$n" -le 5 ] || say "     and $((n - 5)) more"
}
say "  Will remove:     bin/  start.sh  compose.local.yml  deploy/generated/  (and stop the docker container, if there is one)"
if [ "$PURGE" = 1 ]; then
  say "  ${R}Will also delete your data, these files:${Z}"
  if [ -n "$DATA_FILES" ]; then printf '%s\n' "$DATA_FILES" | sed 's/^/     /'; else say "     (none found)"; fi
  [ -n "$DBF" ] || warn "The database is in $DATADIR inside the container, and which volume that is cannot be seen from here. It stays; delete the volume yourself."
  say "  Their folders go only when nothing else is in them."
  stays backups; [ -z "$DBF" ] || stays "$DATADIR"
else
  say "  Will keep:       .env  backups/  the database in $DATADIR$([ -n "$DBF" ] || echo " inside the container")   (run with --purge to remove your data too)"
fi
proceed "Continue?" || { say "Nothing was changed."; exit 0; }
if [ "$PURGE" = 1 ] && [ "$YES" = 0 ]; then
  NAME='PayHop'
  ask CONFIRM_NAME "Type the site name ($NAME) to confirm deleting your data" ""
  [ "$CONFIRM_NAME" = "$NAME" ] || die "Not confirmed: nothing was changed."
fi
hop_leave_hub
# Files are removed by name and folders only when they are empty: rm -r never runs here.
rm_() { local p; for p in "$@"; do if [ -f "$p" ] || [ -L "$p" ]; then if [ "$DRY" = 1 ]; then say "   (dry run) rm $(q "$p")"; elif rm -f "$p"; then ok "Removed $p"; else warn "Could not remove $p"; fi; fi; done; }
rmdir_() {
  local p; for p in "$@"; do
    [ -d "$p" ] && [ ! -L "$p" ] || continue
    case "$(cd "$p" 2>/dev/null && pwd -P)" in ''|/|"$(cd "${HOME:-/}" && pwd -P)"|"$(pwd -P)") continue ;; esac
    if [ "$DRY" = 1 ]; then say "   (dry run) rmdir $(q "$p"), if it is empty"
    elif rmdir "$p" 2>/dev/null; then ok "Removed the empty folder $p"; fi
  done
}
if [ -f compose.local.yml ] && have docker; then
  if [ "$DRY" = 1 ]; then say "   (dry run) docker compose down"; else docker compose -f compose.local.yml down >/dev/null 2>&1 && ok "Stopped the docker container"; fi
fi
if have systemctl && systemctl list-unit-files 2>/dev/null | grep '^payhop.service' >/dev/null; then
  warn "A systemd service named payhop is installed. Remove it yourself:  sudo systemctl disable --now payhop && sudo rm /etc/systemd/system/payhop.service && sudo systemctl daemon-reload"
fi
# only the compose file names the folder of a docker install: note it, for a later --purge or a new install
if [ "$PURGE" = 0 ] && [ "$DRY" = 0 ] && [ -f compose.local.yml ] && [ -f .env ] && [ -n "$DBF" ]; then set_env .env PAYHOP_DATA "$DATADIR"; fi
rm_ bin/payhop start.sh compose.local.yml deploy/generated/payhop.service
rmdir_ bin deploy/generated
if [ "$PURGE" = 1 ]; then
  while IFS= read -r p; do [ -z "$p" ] || rm_ "$p"; done <<FILES
$DATA_FILES
FILES
  rmdir_ backups; [ -z "$DBF" ] || rmdir_ "$DATADIR"
fi
hdr "Done"
LEFT=''; case "$DBF" in "$SELF_DIR"/*) [ ! -f "$DBF" ] || LEFT=" Your database is in it ($DBF): copy that first if you want to keep it." ;; esac
if [ "$DRY" = 1 ]; then ok "Dry run finished: nothing was removed"; else ok "PayHop was removed from this folder."; fi
say "  The folder itself ($SELF_DIR) is still here.$LEFT Delete it yourself when you are sure:  rm -rf $(q "$SELF_DIR")"

}
main "$@"; exit $?
