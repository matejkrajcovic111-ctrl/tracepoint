#!/usr/bin/env bash
# tracepoint installer: installs or updates tracepoint as a service on a 64-bit Intel/AMD Linux server with systemd
# (Debian, Ubuntu, Fedora, RHEL / Rocky / Alma, openSUSE, Arch and their relatives; glibc 2.28 or newer).
# Run it from a copy of the repository:
#
#   git clone <repository> tracepoint && sudo bash tracepoint/install.sh
#
# On a new installation it asks a few questions (port, cadastre parcels, AI classification) when it runs in a
# terminal; Enter takes the answer in brackets. Without a terminal, or with TP_ASK=0, it takes those answers itself.
# At the end of a new installation it asks for the master account (without a terminal: a setup code instead).
# In a terminal it draws a logo, the steps with their times and a progress bar (tools/installer-ui.sh); the output
# of the commands goes to /var/log/tracepoint-install.log. TP_PLAIN=1 or NO_COLOR: plain text.
# To update: `git pull` in that copy and run the same command. Settings and data are kept; nothing is asked.
# Options (environment variables, e.g. `sudo TP_PORT=8080 bash install.sh`); a given option is not asked:
#   TP_PORT         port of the web app, used only when first installed (3400, or the next free one)
#   TP_PREFIX       folder for the app, Node.js, Python and the converter (/opt/tracepoint)
#   TP_DATA         data folder: database, scans, uploads, bin (/var/lib/tracepoint)
#   TP_IMPORT_FROM  an existing data folder to copy in while TP_DATA is still empty (stop that server first)
#   TP_PARCELS_WFS  the cadastre's WFS address for the C-KN parcels layer (Display → Parcels); empty switches it off;
#                   not given keeps what the settings file has (asked on a new installation, off without a terminal)
#   TP_CLASSIFY     1 = run the AI classification on this server (needs an NVIDIA graphics card, about 6 GB of
#                   downloads); 0 = not here (removes it if it was). Not given keeps what there is (asked on a new
#                   installation when the card is there, off without a terminal)
#   TP_HTTPS        1 (default) = HTTPS with this server's own certificate; 0 = plain http. Not given keeps what the
#                   settings file has (on for installations that have no such line yet)
#   TP_ASK          0 = ask nothing; 1 = ask again on an update (cadastre, AI)
#   TP_CONVERTER_URL  where to download the converter from (a copy of the release file; the checksum stays)
# More: docs/INSTALL.md.
set -euo pipefail

PORT_GIVEN=${TP_PORT:+yes}
TP_PORT=${TP_PORT:-3400}
TP_PREFIX=${TP_PREFIX:-/opt/tracepoint}
TP_DATA=${TP_DATA:-/var/lib/tracepoint}
TP_IMPORT_FROM=${TP_IMPORT_FROM:-}
# Optional features: set only when given (an update without them keeps the settings file's value).
PARCELS_GIVEN=${TP_PARCELS_WFS+yes}
HTTPS_GIVEN=${TP_HTTPS+yes}
CLASSIFY_GIVEN=${TP_CLASSIFY+yes}
TLS_DAYS=${TLS_DAYS:-825} # the server certificate; renewed by an install or update within 30 days of the end

# The Slovak cadastre's INSPIRE download service for cadastral parcels (ÚGKK SR; C-KN, EPSG:5514).
PARCELS_SK_WFS=https://inspirews.skgeodesy.sk/geoserver/cp/ows

# Pinned downloads, checked against these SHA-256 sums.
NODE_VERSION=v24.22.3
NODE_SHA256=4f2b175a6d53a5c617a80dba2676238a0688cef28c6da4eba35c7d844e66fcfb
# PotreeConverter 2.1.2 built for every x86_64 Linux with glibc 2.28 or newer (tools/potreeconverter/build.sh).
PC_BUILD=2.1.2-tp1
PC_URL=${TP_CONVERTER_URL:-https://github.com/matejkrajcovic111-ctrl/tracepoint/releases/download/potreeconverter-$PC_BUILD/potreeconverter-$PC_BUILD-linux-x64.tar.xz}
PC_SHA256=eb0315eed6b3622d99873492259ac68d04f010a7dbba47df27f17abf10c20283
# uv installs a Python of its own (the same on every system, whatever the system's Python is) and the packages.
UV_VERSION=0.13.8
UV_SHA256=61fb26dabc4f0cf1d050fc6c67d40e43e4fae2994af21ebc1e050b233bf2b5ed
PY_VERSION=3.12.16
LAZ_PY_VERSION=2.7.0+0.8.2 # laspy+lazrs, for the LAZ export
SCIPY_VERSION=1.18.1 # nearest neighbours for the point normals (shading)
# The AI classification (tools/classify/): the versions it was made with; spconv has builds for Python 3.11.
CLASSIFY_PY_VERSION=3.11.18
CLASSIFY_PACKAGES="torch==2.5.1+cu124 spconv-cu121==2.3.8 cumm-cu121==0.7.11 timm==1.0.31 addict==2.4.0 numpy==1.26.4 scipy==1.17.1"
CLASSIFY_TORCH_INDEX=https://download.pytorch.org/whl/cu124
CLASSIFY_WEIGHTS_URL=https://huggingface.co/jmgoo1118/mls-cross-sensor-segmentation/resolve/main/deploy_threesource_recipeB.pth
CLASSIFY_WEIGHTS_SHA256=44af2b36c05dcb4c797364840cc01fc8f3a36f955f0ecb82755ab1baf7569160
CLASSIFY_PORT=3500
CLASSIFY_MIN_DRIVER=525  # CUDA 12 builds
CLASSIFY_MIN_VRAM_MB=6000
CLASSIFY_MIN_DISK_GB=15

SVC_USER=tracepoint
APP=$TP_PREFIX/app
ENV_DIR=/etc/tracepoint
ENV_FILE=$ENV_DIR/tracepoint.env
TLS_DIR=$ENV_DIR/tls
UNIT=/etc/systemd/system/tracepoint.service
TLS_UNIT=/etc/systemd/system/tracepoint-tls.service
TLS_TIMER=/etc/systemd/system/tracepoint-tls.timer
CLASSIFY_UNIT=/etc/systemd/system/tracepoint-classify.service
SRC=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
# shellcheck source=tools/installer-ui.sh
. "$SRC/tools/installer-ui.sh"

say() { ui_step "$*"; }   # a step of the installation (tools/installer-ui.sh draws it)
warn() { ui_warn "$*"; }
die() { ui_fail "$*"; exit 1; }
# The code, Node.js and the converter belong to root (read-only for the service); the service user owns only
# its data. Root never writes into the data folder itself, so a link planted there can't make root overwrite
# a system file.
as_user() { runuser -u "$SVC_USER" -- env HOME="$TP_DATA" PATH="$TP_PREFIX/node/bin:/usr/bin:/bin" "$@"; }

# ---------------------------------------------------------------- questions
# Asked on the terminal (also under `curl … | sudo bash`, where the script itself comes on stdin). TP_TTY: tests
# answer from a file. Without a terminal every question takes its answer in brackets.
# The terminal is opened once, in the main shell (answers are read in subshells, which share it).
can_ask() {
  [ "${TP_ASK:-}" != 0 ] || return 1
  case "${ASK_STATE:-}" in open) return 0 ;; none) return 1 ;; esac
  if { exec 3<"${TP_TTY:-/dev/tty}"; } 2>/dev/null; then ASK_STATE=open; return 0; fi
  ASK_STATE=none
  return 1
}
ask() { # question default: prints the answer (the default on Enter or without a terminal)
  local a=""
  if can_ask; then
    printf '%s [%s]: ' "$1" "$2" > "${TP_TTY_OUT:-/dev/tty}"
    IFS= read -r a <&3 || a=""
    a=${a//$'\r'/}
  fi
  printf '%s\n' "${a:-$2}"
}
ask_yes() { # question default(y|n): yes or no; true for yes
  local a
  while :; do
    a=$(ask "$1 (y/n)" "$2")
    case "$a" in [yYaA]|[yY][eE][sS]|[aA][nN][oO]|áno|Áno) return 0 ;; [nN]|[nN][oO]|[nN][iI][eE]) return 1 ;; esac
    can_ask || return 1
    warn "answer y or n."
  done
}
ask_secret() { # question: a password, not shown while typed (empty without a terminal)
  can_ask || { printf '\n'; return 0; }
  ui_secret "$1"
}

# ---------------------------------------------------------------- the master account
# Made here, after asking, so the browser opens straight to the sign-in: no setup code, and nobody else on the
# network can make the first account before the person who installed it.
create_master() { # stdin: user name, name, password (one per line); exit 0 made, 2 refused, 3 an account exists
  as_user env TP_HOME="$TP_DATA" "$TP_PREFIX/node/bin/node" "$APP/tools/create-master.mjs"
}
ask_account() { # asks for the first master account and makes it: true (MASTER_USER set) when made
  can_ask || return 1
  local user name pw pw2 msg rc tries=0 out=${TP_TTY_OUT:-/dev/tty}
  UI_SKIP=0
  # Ctrl+C here skips the account (the setup code is shown instead) rather than stopping a finished installation.
  trap 'UI_SKIP=1; if [ -t 3 ]; then { stty echo <&3; } 2>/dev/null || true; fi' INT
  ui_pause
  printf '\n  %sYour master account%s %s(it manages projects and people; more accounts are made in the app)%s\n' \
    "$U_B" "$U_0" "$U_D" "$U_0" > "$out"
  while [ "$tries" -lt 5 ]; do
    user=$(ask "  User name" admin) && [ "$UI_SKIP" = 0 ] || break
    name=$(ask "  Name" "$user") && [ "$UI_SKIP" = 0 ] || break
    while :; do
      pw=$(ask_secret "  Password (at least 10 characters)") && [ "$UI_SKIP" = 0 ] || break 2
      pw2=$(ask_secret "  Again") && [ "$UI_SKIP" = 0 ] || break 2
      [ "$pw" != "$pw2" ] || break
      warn "the passwords differ."
    done
    tries=$((tries + 1))
    rc=0
    msg=$(printf '%s\n%s\n%s\n' "$user" "$name" "$pw" | create_master 2>&1) || rc=$?
    case $rc in
      0) MASTER_USER=$user; break ;;
      2) warn "${msg:-the account was refused.}" ;;
      3) break ;;
      *) warn "the account could not be made: $msg"; break ;;
    esac
  done
  pw="" pw2=""
  [ "$UI_SKIP" = 0 ] || printf '\n' > "$out"   # the line Ctrl+C cut short
  trap 'ui_cleanup; exit 130' INT TERM
  [ -n "${MASTER_USER:-}" ]
}

# ---------------------------------------------------------------- the system
port_used() { # is a program listening on TCP port $1 (any address)?
  local hex
  hex=$(printf '%04X' "$1")
  awk -v h="$hex" 'FNR > 1 { n = split($2, a, ":"); if (a[n] == h && $4 == "0A") f = 1 } END { exit !f }' /proc/net/tcp /proc/net/tcp6 2>/dev/null
}
port_listener() { # name of the program listening on TCP port $1, empty if none or unknown
  command -v ss >/dev/null || return 0
  ss -Hltnp "sport = :$1" 2>/dev/null | grep -o 'users:(("[^"]*' | head -n1 | cut -d'"' -f2 || true
}
port_user() { local who; who=$(port_listener "$1"); printf '%s\n' "${who:-another program}"; }
free_port() { # the first free port from $1 on
  local p=$1
  while port_used "$p"; do p=$((p + 1)); done
  printf '%s\n' "$p"
}
pick_port() { # wanted: the port for a new installation, asked with the first free one from wanted as the answer
  local want=$1 sug p
  sug=$(free_port "$want")
  [ "$sug" = "$want" ] || warn "port $want is used by $(port_user "$want"); $sug is free."
  while :; do
    p=$(ask "Port for tracepoint" "$sug")
    case "$p" in
      ''|*[!0-9]*) warn "the port is a number from 1024 to 65535." ;;
      *) if [ "$p" -lt 1024 ] || [ "$p" -gt 65535 ]; then warn "the port is a number from 1024 to 65535."
         elif port_used "$p"; then warn "port $p is used by $(port_user "$p"); $(free_port "$p") is free."
         else printf '%s\n' "$p"; return 0; fi ;;
    esac
    can_ask || die "no free port given."
  done
}
app_port() { # the app's port: from the settings file if it exists (an update), else TP_PORT
  local p=""
  [ -f "$1" ] && p=$(sed -n 's/^TP_PORT=\([0-9][0-9]*\)[[:space:]]*$/\1/p' "$1" | tail -n1)
  printf '%s\n' "${p:-$TP_PORT}"
}
data_is_empty() { [ ! -e "$TP_DATA/tracepoint.db" ]; }
env_value() { # file key: the setting's value (empty when not there)
  [ -f "$1" ] || return 0
  sed -n "s/^$2=//p" "$1" | tail -n1
}

glibc_version() { # e.g. 2.31; empty on a system without glibc (musl: Alpine)
  getconf GNU_LIBC_VERSION 2>/dev/null | awk '{ print $2 }'
}
version_at_least() { # have need: is have >= need (dotted numbers)?
  [ "$(printf '%s\n%s\n' "$2" "$1" | sort -V | head -n1)" = "$2" ]
}
pkg_manager() { # the system's package manager
  local m
  for m in apt-get dnf yum zypper pacman; do command -v "$m" >/dev/null && { printf '%s\n' "$m"; return 0; }; done
}
pkg_for() { # manager what: the package that brings it
  case "$1:$2" in
    *:curl) echo curl ;;
    apt-get:xz) echo xz-utils ;;
    *:xz) echo xz ;;
    *:gzip) echo gzip ;;
    *:tar) echo tar ;;
    *:openssl) echo openssl ;;
    *:sha256sum) echo coreutils ;;
    *:runuser) echo util-linux ;;
    apt-get:useradd) echo passwd ;;
    dnf:useradd|yum:useradd) echo shadow-utils ;;
    *:useradd) echo shadow ;;
    dnf:ip|yum:ip) echo iproute ;;
    *:ip) echo iproute2 ;;
    *:awk) echo gawk ;;
    *:certs) echo ca-certificates ;;
    apt-get:libstdc++|zypper:libstdc++) echo libstdc++6 ;;
    pacman:libstdc++) echo gcc-libs ;;
    *:libstdc++) echo libstdc++ ;;
  esac
}
has_libstdcxx() {
  ldconfig -p 2>/dev/null | grep -q 'libstdc++\.so\.6' && return 0
  ls /usr/lib/x86_64-linux-gnu/libstdc++.so.6 /usr/lib64/libstdc++.so.6 /usr/lib/libstdc++.so.6 >/dev/null 2>&1
}
has_certs() { ls /etc/ssl/certs/ca-certificates.crt /etc/pki/tls/certs/ca-bundle.crt /etc/ssl/ca-bundle.pem /etc/ssl/cert.pem >/dev/null 2>&1; }
missing_packages() { # manager: the packages to install for what this system lacks (nothing when it has all)
  local m=$1 c out=""
  for c in curl xz gzip tar openssl sha256sum runuser useradd ip awk; do
    command -v "$c" >/dev/null || out="$out $(pkg_for "$m" "$c")"
  done
  has_libstdcxx || out="$out $(pkg_for "$m" libstdc++)" # Node.js
  has_certs || out="$out $(pkg_for "$m" certs)"
  printf '%s\n' "$out" | tr ' ' '\n' | sed '/^$/d' | sort -u | paste -sd' ' -
}
install_packages() { # manager packages…
  local m=$1; shift
  case "$m" in
    apt-get) DEBIAN_FRONTEND=noninteractive apt-get update -qq && DEBIAN_FRONTEND=noninteractive apt-get install -y -qq --no-install-recommends "$@" >/dev/null ;;
    dnf|yum) "$m" install -y -q "$@" >/dev/null ;;
    zypper) zypper --non-interactive --quiet install --no-recommends "$@" >/dev/null ;;
    pacman) pacman -S --needed --noconfirm "$@" >/dev/null 2>&1 || pacman -Sy --needed --noconfirm "$@" >/dev/null ;;
    *) return 1 ;;
  esac
}
nologin_shell() {
  local s
  for s in /usr/sbin/nologin /sbin/nologin /usr/bin/nologin; do [ -x "$s" ] && { printf '%s\n' "$s"; return 0; }; done
  printf '/bin/false\n'
}
app_version() { # dir: the version in its package.json
  sed -n 's/^[[:space:]]*"version":[[:space:]]*"\([^"]*\)".*/\1/p' "$1/package.json" 2>/dev/null | head -n1
}
host_name() { local h; h=$(hostname -s 2>/dev/null || uname -n); printf '%s\n' "${h%%.*}"; }
host_addrs() { # the server's own addresses (IPv4 and IPv6, no loopback), space-separated
  local a
  a=$(hostname -I 2>/dev/null || true)
  if [ -z "${a// /}" ] && command -v ip >/dev/null; then
    a=$(ip -o addr show scope global 2>/dev/null | awk '{ split($4, p, "/"); printf "%s ", p[1] }')
  fi
  printf '%s\n' "$a"
}

# ---------------------------------------------------------------- AI classification
classify_check() { # prints why this server cannot run the AI classification; nothing (and true) when it can
  local line drv mem free_kb dir
  if ! command -v nvidia-smi >/dev/null; then echo "no NVIDIA graphics card driver (nvidia-smi) on this server"; return 1; fi
  line=$(nvidia-smi --query-gpu=driver_version,memory.total --format=csv,noheader,nounits 2>/dev/null | head -n1 || true)
  if [ -z "$line" ]; then echo "nvidia-smi finds no graphics card"; return 1; fi
  drv=$(printf '%s' "${line%%,*}" | tr -d ' '); mem=$(printf '%s' "${line##*,}" | tr -d ' ')
  if [ "${drv%%.*}" -lt "$CLASSIFY_MIN_DRIVER" ] 2>/dev/null; then echo "the graphics driver $drv is older than $CLASSIFY_MIN_DRIVER"; return 1; fi
  if [ "${mem%%.*}" -lt "$CLASSIFY_MIN_VRAM_MB" ] 2>/dev/null; then echo "the graphics card has $mem MB of memory; it needs 6 GB"; return 1; fi
  dir=$TP_PREFIX; while [ ! -d "$dir" ]; do dir=$(dirname "$dir"); done
  free_kb=$(df -Pk "$dir" | awk 'NR == 2 { print $4 }')
  if [ "${free_kb:-0}" -lt $((CLASSIFY_MIN_DISK_GB * 1024 * 1024)) ]; then echo "less than $CLASSIFY_MIN_DISK_GB GB free in $dir"; return 1; fi
}

# ---------------------------------------------------------------- HTTPS
# HTTPS without a domain: this server's own certificate authority (made once, kept) and a certificate for the
# server's addresses signed by it. Each computer trusts the authority once (the app's /trust/ page).
tls_names() { # what the server certificate covers, comma-separated: the server's addresses, its name, localhost
  local h a
  h=$(host_name)
  {
    for a in $(host_addrs); do printf 'IP:%s\n' "$a"; done
    printf 'DNS:%s\nDNS:%s.local\nDNS:localhost\nIP:127.0.0.1\nIP:::1\n' "$h" "$h"
  } | LC_ALL=C sort -u | paste -sd, -
}
make_tls() { # dir names owner(may be empty): prints "new" when the server certificate was (re)made, else "kept"
  local dir=$1 names=$2 owner=$3 ca_name
  install -d -m 755 "$dir"
  # An authority that does not verify itself is made again: v1.1.0 used -addext, which OpenSSL 1.1.1 adds next to
  # its default CA extensions, so Basic Constraints came twice and OpenSSL (and browsers) rejected the authority.
  if [ ! -s "$dir/ca.key" ] || [ ! -s "$dir/ca.crt" ] ||
    ! openssl verify -CAfile "$dir/ca.crt" "$dir/ca.crt" >/dev/null 2>&1; then
    ca_name="tracepoint CA $(host_name) $(date +%Y-%m-%d)"
    # Its own config, so no OpenSSL version adds default extensions.
    printf '[req]\nprompt=no\ndistinguished_name=dn\nx509_extensions=ext\n[dn]\nCN=%s\n[ext]\n%s\n%s\n%s\n' "$ca_name" \
      'basicConstraints=critical,CA:TRUE' 'keyUsage=critical,keyCertSign,cRLSign' 'subjectKeyIdentifier=hash' \
      > "$dir/ca.cnf"
    openssl req -x509 -config "$dir/ca.cnf" -newkey ec -pkeyopt ec_paramgen_curve:P-256 -nodes -days 3650 \
      -keyout "$dir/ca.key" -out "$dir/ca.crt" 2>/dev/null
    rm -f "$dir/ca.cnf"
    chmod 600 "$dir/ca.key"; chmod 644 "$dir/ca.crt"
    rm -f "$dir/server.crt"
  fi
  if [ -s "$dir/server.crt" ] && [ -s "$dir/server.key" ] && [ "$(cat "$dir/names" 2>/dev/null)" = "$names" ] &&
    openssl x509 -checkend 2592000 -noout -in "$dir/server.crt" >/dev/null 2>&1; then
    echo kept; return 0
  fi
  openssl req -new -newkey ec -pkeyopt ec_paramgen_curve:P-256 -nodes -subj '/CN=tracepoint' \
    -keyout "$dir/server.key.new" -out "$dir/server.csr" 2>/dev/null
  printf 'subjectAltName=%s\nextendedKeyUsage=serverAuth\nbasicConstraints=CA:FALSE\n' "$names" > "$dir/server.ext"
  openssl x509 -req -in "$dir/server.csr" -CA "$dir/ca.crt" -CAkey "$dir/ca.key" -CAcreateserial \
    -days "$TLS_DAYS" -sha256 -extfile "$dir/server.ext" -out "$dir/server.crt.new" 2>/dev/null
  rm -f "$dir/server.csr" "$dir/server.ext"
  if [ -n "$owner" ]; then chown "root:$owner" "$dir/server.key.new"; chmod 640 "$dir/server.key.new"; else chmod 600 "$dir/server.key.new"; fi
  chmod 644 "$dir/server.crt.new"
  mv -f "$dir/server.key.new" "$dir/server.key"; mv -f "$dir/server.crt.new" "$dir/server.crt"
  printf '%s' "$names" > "$dir/names"
  echo new
}
renew_tls() { # root (tools/tls-renew.sh): a new server certificate when the addresses changed or it nears its end
  local names
  [ -s "$TLS_DIR/ca.key" ] || return 0
  grep -q '^TP_HTTPS=1' "$ENV_FILE" 2>/dev/null || return 0
  names=$(tls_names)
  if [ "$(make_tls "$TLS_DIR" "$names" "$SVC_USER")" = new ]; then echo "tracepoint: new HTTPS certificate for $names"; fi
}
set_env() { # file key value: set key=value, replacing the line or adding it
  local tmp
  tmp=$(mktemp)
  awk -v k="$2" -v v="$3" 'BEGIN { done = 0 } index($0, k "=") == 1 { if (!done) print k "=" v; done = 1; next } { print } END { if (!done) print k "=" v }' "$1" > "$tmp"
  cat "$tmp" > "$1" && rm -f "$tmp"
}
unset_env() { # file key: remove the key's line
  local tmp
  tmp=$(mktemp)
  awk -v k="$2" 'index($0, k "=") != 1' "$1" > "$tmp"
  cat "$tmp" > "$1" && rm -f "$tmp"
}

# Everything below runs only when the script is executed, not when it is sourced for tests (TP_SOURCE_ONLY=1).
# Being one function also means a script cut short while downloading runs nothing.
main() {
# ---------------------------------------------------------------- 1. preflight
[ "$(id -u)" -eq 0 ] || die "run it as root (sudo bash install.sh)."
[ "$(uname -m)" = x86_64 ] || die "only 64-bit Intel/AMD (x86_64) is supported; this machine is $(uname -m)."
[ -d /run/systemd/system ] || die "tracepoint runs as a systemd service; this system does not run systemd."
glibc=$(glibc_version)
[ -n "$glibc" ] || die "this system has no GNU C library (glibc); Alpine and other musl systems are not supported."
version_at_least "$glibc" 2.28 || die "this system's C library is glibc $glibc; tracepoint needs 2.28 or newer (2018 or later: Debian 10, Ubuntu 20.04, RHEL 8)."
os_name=unknown
# shellcheck disable=SC1091
[ -r /etc/os-release ] && os_name=$(. /etc/os-release && printf '%s' "${PRETTY_NAME:-${NAME:-unknown}}")
[ -f "$SRC/package.json" ] && [ -f "$SRC/server/index.js" ] || die "run install.sh from inside a copy of the tracepoint repository."
case "$TP_PORT" in ''|*[!0-9]*) die "TP_PORT must be a number." ;; esac
case "$TP_PREFIX$TP_DATA" in *' '*) die "TP_PREFIX and TP_DATA must not contain spaces." ;; esac
[ "${TP_PREFIX#/}" != "$TP_PREFIX" ] && [ "${TP_DATA#/}" != "$TP_DATA" ] || die "TP_PREFIX and TP_DATA must be absolute paths."
case "${TP_CLASSIFY:-}" in ''|0|1) ;; *) die "TP_CLASSIFY must be 1 or 0." ;; esac
ui_init
mem_gb=$(awk '/^MemTotal:/ { printf "%d", $2 / 1048576 + 0.5 }' /proc/meminfo)
ui_logo "installer · $os_name · $(nproc) cores · ${mem_gb} GB"
MASTER_USER=""

first=no; [ -f "$ENV_FILE" ] || first=yes
can_ask || true
asking=no
if [ "$first" = yes ] || [ "${TP_ASK:-}" = 1 ]; then asking=yes; fi

# The port: asked on a new installation (3400, or the next free port); an update keeps its own.
if [ "$first" = yes ]; then
  if [ "$PORT_GIVEN" = yes ]; then
    ! port_used "$TP_PORT" || die "port $TP_PORT is already used by $(port_user "$TP_PORT"). Choose another TP_PORT ($(free_port "$TP_PORT") is free)."
    port=$TP_PORT
  else
    port=$(pick_port "$TP_PORT")
  fi
  TP_PORT=$port
else
  port=$(app_port "$ENV_FILE")
  if port_used "$port" && ! systemctl is-active -q tracepoint 2>/dev/null; then
    die "port $port is already used by $(port_user "$port"). Stop that program or change TP_PORT in $ENV_FILE."
  fi
fi

# The Slovak cadastre's parcels (C-KN) around the clouds: asked on a new installation.
if [ "$PARCELS_GIVEN" != yes ] && [ "$asking" = yes ]; then
  current=$(env_value "$ENV_FILE" TP_PARCELS_WFS)
  def=n; [ -n "$current" ] && def=y
  if ask_yes "Show the Slovak cadastre's parcels (C-KN) around the clouds? It needs internet access from this server" "$def"; then
    TP_PARCELS_WFS=${current:-$PARCELS_SK_WFS}
  else
    TP_PARCELS_WFS=
  fi
  PARCELS_GIVEN=yes
fi

# The AI classification on this server: offered when an NVIDIA card is there (default no).
classify_was=$(env_value "$ENV_FILE" TP_CLASSIFY_LOCAL)
classify_on=${classify_was:-0}
if [ "$CLASSIFY_GIVEN" = yes ]; then
  classify_on=$TP_CLASSIFY
  if [ "$classify_on" = 1 ]; then why=$(classify_check) || die "the AI classification cannot run here: $why."; fi
elif [ "$asking" = yes ]; then
  if why=$(classify_check); then
    def=n; [ "$classify_was" = 1 ] && def=y
    if ask_yes "Install the AI classification on this server (NVIDIA card found; about 6 GB to download)?" "$def"; then classify_on=1; else classify_on=0; fi
  else
    [ "$classify_was" = 1 ] || ui_note "AI classification: not offered ($why). It can run on another computer instead: docs/INSTALL.md."
  fi
fi
if [ "$classify_on" = 1 ] && [ "$classify_was" != 1 ] && port_used "$CLASSIFY_PORT"; then
  die "port $CLASSIFY_PORT (the AI classification) is already used by $(port_user "$CLASSIFY_PORT")."
fi

if [ -n "$TP_IMPORT_FROM" ]; then
  [ -f "$TP_IMPORT_FROM/tracepoint.db" ] || die "TP_IMPORT_FROM has no tracepoint.db: $TP_IMPORT_FROM"
  data_is_empty || die "TP_DATA ($TP_DATA) already has a database; import only into an empty data folder."
  if command -v fuser >/dev/null && fuser -s "$TP_IMPORT_FROM/tracepoint.db" 2>/dev/null; then
    die "a program still has $TP_IMPORT_FROM/tracepoint.db open. Stop the old tracepoint server first."
  fi
fi

mem_kb=$(awk '/^(MemTotal|SwapTotal):/ { s += $2 } END { print s }' /proc/meminfo)
if [ "${mem_kb:-0}" -lt 7500000 ]; then
  warn "this machine has less than 8 GB of memory and swap together; converting large scans can fail. See docs/INSTALL.md (Requirements)."
fi

# ---------------------------------------------------------------- 2. packages, user, Node, converter, Python
export LC_ALL=C.UTF-8
pm=$(pkg_manager)
need=$(missing_packages "${pm:-none}")
# The steps this run does, for the progress bar: user, Node.js, converter, uv, Python, build, settings, stop,
# start, and those only some runs have.
steps=9
[ -z "$need" ] || steps=$((steps + 1))
[ "$classify_on" != 1 ] || steps=$((steps + 1))
{ [ -n "$TP_IMPORT_FROM" ] && data_is_empty; } && steps=$((steps + 1))
{ [ "$first" = yes ] && can_ask; } && steps=$((steps + 1))
ui_total "$steps"
if [ -n "$need" ]; then
  [ -n "$pm" ] || die "missing programs and no known package manager (apt, dnf, yum, zypper, pacman): install $need."
  say "System packages: $need"
  # shellcheck disable=SC2086
  ui_run install_packages "$pm" $need || die "installing $need with $pm failed."
fi

say "The $SVC_USER service user"
id "$SVC_USER" >/dev/null 2>&1 || useradd --system --user-group --home-dir "$TP_DATA" --no-create-home --shell "$(nologin_shell)" "$SVC_USER"
install -d -o root -g root -m 755 "$TP_PREFIX"
install -d -o "$SVC_USER" -g "$SVC_USER" -m 750 "$TP_DATA"

tmp=$(mktemp -d)
trap 'ui_exit "$?"; rm -rf "$tmp"' EXIT
fetch() { # url sha256 output
  ui_run curl -fsSL --retry 3 -o "$3" "$1" || die "download failed: $1"
  ui_run sh -c 'echo "$1  $2" | sha256sum -c --quiet -' sh "$2" "$3" || die "checksum mismatch for $1"
}

node_dir=$TP_PREFIX/node-$NODE_VERSION-linux-x64
say "Node.js $NODE_VERSION"
if [ -x "$node_dir/bin/node" ]; then ui_done "already there"; else
  fetch "https://nodejs.org/dist/$NODE_VERSION/node-$NODE_VERSION-linux-x64.tar.xz" "$NODE_SHA256" "$tmp/node.tar.xz"
  tar -xJf "$tmp/node.tar.xz" -C "$TP_PREFIX"
  chown -R root:root "$node_dir"
fi
ln -sfn "$node_dir" "$TP_PREFIX/node"

pc_dir=$TP_PREFIX/potreeconverter
say "PotreeConverter $PC_BUILD"
if [ "$(cat "$pc_dir/.version" 2>/dev/null)" = "$PC_BUILD" ]; then ui_done "already there"; else
  fetch "$PC_URL" "$PC_SHA256" "$tmp/pc.tar.xz"
  mkdir -p "$tmp/pc"
  tar -xJf "$tmp/pc.tar.xz" -C "$tmp/pc"
  rm -rf "$pc_dir"
  mv "$tmp/pc/PotreeConverter" "$pc_dir"
  echo "$PC_BUILD" > "$pc_dir/.version"
  chown -R root:root "$pc_dir"
  chmod -R go-w "$pc_dir"
fi

# uv: a Python of its own and pinned packages, the same on every system.
uv=$TP_PREFIX/uv/uv
say "uv $UV_VERSION (Python packages)"
if [ "$("$uv" --version 2>/dev/null | awk '{ print $2 }')" = "$UV_VERSION" ]; then ui_done "already there"; else
  fetch "https://github.com/astral-sh/uv/releases/download/$UV_VERSION/uv-x86_64-unknown-linux-musl.tar.gz" "$UV_SHA256" "$tmp/uv.tgz"
  mkdir -p "$tmp/uv"
  tar -xzf "$tmp/uv.tgz" -C "$tmp/uv"
  install -d -m 755 "$TP_PREFIX/uv"
  install -m 755 "$tmp/uv/uv-x86_64-unknown-linux-musl/uv" "$uv"
fi
# The download cache on the disk beside it (PyTorch is several GB; /tmp is often small, in memory), removed after.
export UV_PYTHON_INSTALL_DIR=$TP_PREFIX/python-dist UV_CACHE_DIR=$TP_PREFIX/uv/cache UV_NO_CONFIG=1 \
  UV_PYTHON_PREFERENCE=only-managed UV_PYTHON_DOWNLOADS=automatic UV_NO_PROGRESS=1

# Python for the LAZ point cloud export (laspy with lazrs) and the point normals (scipy), pinned.
py_dir=$TP_PREFIX/python
py_want="python $PY_VERSION laspy+lazrs $LAZ_PY_VERSION scipy $SCIPY_VERSION"
say "Python $PY_VERSION with laspy, lazrs and scipy"
if [ "$(cat "$py_dir/.version" 2>/dev/null)" = "$py_want" ]; then ui_done "already there"; else
  rm -rf "$py_dir"
  ui_run "$uv" venv -q --python "$PY_VERSION" "$py_dir" || die "installing Python $PY_VERSION failed"
  ui_run "$uv" pip install -q --python "$py_dir/bin/python" "laspy==${LAZ_PY_VERSION%%+*}" "lazrs==${LAZ_PY_VERSION##*+}" "scipy==$SCIPY_VERSION" ||
    die "installing laspy, lazrs and scipy failed"
  echo "$py_want" > "$py_dir/.version"
fi

# The AI classification (tools/classify/service.py) as a service of its own, when chosen.
ai_dir=$TP_PREFIX/classify
if [ "$classify_on" = 1 ]; then
  ai_want="python $CLASSIFY_PY_VERSION $CLASSIFY_PACKAGES"
  say "AI classification (PyTorch with CUDA, about 6 GB; this takes a while)"
  if [ "$(cat "$ai_dir/.version" 2>/dev/null)" = "$ai_want" ]; then ui_done "already there"; else
    rm -rf "$ai_dir"
    install -d -m 755 "$ai_dir" "$ai_dir/models"
    ui_run "$uv" venv -q --python "$CLASSIFY_PY_VERSION" "$ai_dir/venv" || die "installing Python $CLASSIFY_PY_VERSION failed"
    # shellcheck disable=SC2086
    ui_run "$uv" pip install -q --python "$ai_dir/venv/bin/python" --index-url "$CLASSIFY_TORCH_INDEX" \
      --extra-index-url https://pypi.org/simple --index-strategy unsafe-best-match $CLASSIFY_PACKAGES ||
      die "installing PyTorch and the classification packages failed"
    fetch "$CLASSIFY_WEIGHTS_URL" "$CLASSIFY_WEIGHTS_SHA256" "$ai_dir/models/ptv3_mls_threesource.pth"
    chmod 644 "$ai_dir/models/ptv3_mls_threesource.pth"
    echo "$ai_want" > "$ai_dir/.version"
  fi
fi
rm -rf "$UV_CACHE_DIR"
chown -R root:root "$TP_PREFIX/uv" "$TP_PREFIX/python-dist" "$py_dir"
chmod -R go-w "$TP_PREFIX/python-dist" "$py_dir"
[ ! -d "$ai_dir" ] || { chown -R root:root "$ai_dir"; chmod -R go-w "$ai_dir"; }

# ---------------------------------------------------------------- 3. the app, built beside the running one
say "Building tracepoint"
new=$TP_PREFIX/app.new
rm -rf "$new"
mkdir -p "$new"
tar -C "$SRC" --exclude=./node_modules --exclude=./dist --exclude=./data --exclude=./.git --exclude=./.superpowers -cf - . | tar -C "$new" -xf -
(
  set -e
  cd "$new"
  export PATH="$TP_PREFIX/node/bin:$PATH" npm_config_update_notifier=false
  npm ci --no-audit --no-fund --loglevel=error
  npm run -s build
  npm prune --omit=dev --no-audit --no-fund --loglevel=error
) >> "$UI_LOG" 2>&1 </dev/null || die "the build failed; the installed version (if any) is unchanged."
[ -f "$new/dist/index.html" ] || die "the build made no dist/index.html; the installed version (if any) is unchanged."
chown -R root:root "$new"
chmod -R go-w "$new"

# ---------------------------------------------------------------- 4. settings, data, service
say "Settings and HTTPS"
mkdir -p "$ENV_DIR"
if [ ! -f "$ENV_FILE" ]; then
  cat > "$ENV_FILE" <<EOF
# tracepoint settings. Edit, then: sudo systemctl restart tracepoint
# All options: docs/INSTALL.md (Settings).
TP_PORT=$TP_PORT
# 0.0.0.0 = reachable from your network; 127.0.0.1 = this machine only.
TP_HOST=0.0.0.0
TP_HOME=$TP_DATA
TP_WEB_DIR=$APP/dist
TP_POTREE_CONVERTER=$pc_dir/PotreeConverter
TP_PYTHON=$py_dir/bin/python
# The AI classification service (tools/classify/): on this server (TP_CLASSIFY_LOCAL=1, installed by the installer)
# or an SSH tunnel from the computer with the graphics card.
TP_CLASSIFY_URL=http://127.0.0.1:$CLASSIFY_PORT
# How long a sign-in lasts (days) and the largest upload file (GB).
TP_SESSION_DAYS=30
TP_MAX_UPLOAD_GB=100
# Set to 1 only when the app is served over HTTPS (a reverse proxy).
TP_SECURE_COOKIES=
EOF
fi
# Settings added by later versions, for installations made before them.
grep -q '^TP_PYTHON=' "$ENV_FILE" || echo "TP_PYTHON=$py_dir/bin/python" >> "$ENV_FILE"
# Optional: the cadastre parcels (C-KN) around the clouds, from the cadastre's WFS (needs internet). Off when empty.
if ! grep -q '^TP_PARCELS_WFS=' "$ENV_FILE"; then
  printf '%s\n' '# Optional: cadastre parcels (C-KN) layer, the WFS address (docs/INSTALL.md); empty = off.' 'TP_PARCELS_WFS=' >> "$ENV_FILE"
fi
if [ "$PARCELS_GIVEN" = yes ]; then
  case "$TP_PARCELS_WFS" in ''|http://*|https://*) ;; *) die "TP_PARCELS_WFS must be an http(s) address or empty." ;; esac
  set_env "$ENV_FILE" TP_PARCELS_WFS "$TP_PARCELS_WFS"
fi
settings_note="cadastre off"
[ -z "$(env_value "$ENV_FILE" TP_PARCELS_WFS)" ] || settings_note="cadastre on"
set_env "$ENV_FILE" TP_CLASSIFY_LOCAL "$classify_on"
# HTTPS with this server's own certificate (TP_HTTPS; on unless the settings file or the option says 0).
https_on=${TP_HTTPS:-}
[ "$HTTPS_GIVEN" = yes ] || https_on=$(sed -n 's/^TP_HTTPS=\([01]\)[[:space:]]*$/\1/p' "$ENV_FILE" | tail -n1)
https_on=${https_on:-1}
case "$https_on" in 0|1) ;; *) die "TP_HTTPS must be 1 or 0." ;; esac
set_env "$ENV_FILE" TP_HTTPS "$https_on"
if [ "$https_on" = 1 ]; then
  command -v openssl >/dev/null || die "openssl is missing (install it), or install with TP_HTTPS=0."
  case "$(make_tls "$TLS_DIR" "$(tls_names)" "$SVC_USER")" in
    new) settings_note="$settings_note · HTTPS, new certificate" ;;
    *) settings_note="$settings_note · HTTPS" ;;
  esac
  set_env "$ENV_FILE" TP_TLS_CERT "$TLS_DIR/server.crt"
  set_env "$ENV_FILE" TP_TLS_KEY "$TLS_DIR/server.key"
  set_env "$ENV_FILE" TP_TLS_CA "$TLS_DIR/ca.crt"
else
  for k in TP_TLS_CERT TP_TLS_KEY TP_TLS_CA; do unset_env "$ENV_FILE" "$k"; done
  settings_note="$settings_note · plain http"
fi
chmod 644 "$ENV_FILE"
ui_done "$settings_note"

say "Stopping tracepoint for the switch"
systemctl stop tracepoint 2>/dev/null || true

if [ -n "$TP_IMPORT_FROM" ] && data_is_empty; then
  say "Copying the data from $TP_IMPORT_FROM (this can take a while for large scans)"
  # Read as root, written as the service user: tar keeps the folder structure, the new owner is the service user.
  tar -C "$TP_IMPORT_FROM" --exclude=./server.pid --exclude=./server.log -cf - . 2>> "$UI_LOG" | as_user tar -C "$TP_DATA" -xf - 2>> "$UI_LOG" ||
    die "copying the data from $TP_IMPORT_FROM failed (free disk space?)."
  ui_run as_user node "$new/tools/relocate-data.mjs" "$(cd "$TP_IMPORT_FROM" && pwd -P)" "$TP_DATA" ||
    die "pointing the copied scans at $TP_DATA failed."
fi

say "Starting tracepoint"
rm -rf "$APP.old"
[ ! -e "$APP" ] || mv "$APP" "$APP.old"
mv "$new" "$APP"

cat > "$UNIT" <<EOF
[Unit]
Description=tracepoint (team point-cloud vectorization)
After=network-online.target
Wants=network-online.target

[Service]
Type=simple
User=$SVC_USER
Group=$SVC_USER
WorkingDirectory=$APP
EnvironmentFile=$ENV_FILE
Environment=HOME=$TP_DATA
# HTTPS: renew the certificate first when the server's address changed (as root; a failure does not stop the start).
ExecStartPre=-+$APP/tools/tls-renew.sh
ExecStart=$TP_PREFIX/node/bin/node $APP/server/index.js
Restart=on-failure
RestartSec=3
# Sandbox: the service (and the converter, Python, the workers it starts) may write only to the data folder, sees
# no home folders or devices, cannot gain privileges, and uses only IP and local sockets. Not MemoryDenyWriteExecute:
# Node's JavaScript compiler needs it. /proc stays (the processor count is read there).
NoNewPrivileges=true
ProtectSystem=strict
ReadWritePaths=$TP_DATA
ProtectHome=true
PrivateTmp=true
PrivateDevices=true
ProtectKernelTunables=true
ProtectKernelModules=true
ProtectKernelLogs=true
ProtectControlGroups=true
ProtectClock=true
ProtectHostname=true
RestrictAddressFamilies=AF_UNIX AF_INET AF_INET6
RestrictNamespaces=true
RestrictRealtime=true
RestrictSUIDSGID=true
LockPersonality=true
CapabilityBoundingSet=
SystemCallArchitectures=native
SystemCallFilter=@system-service
SystemCallErrorNumber=EPERM
UMask=0027

[Install]
WantedBy=multi-user.target
EOF
# HTTPS: every 15 minutes, a new certificate when the server's address changed or the old one nears its end.
cat > "$TLS_UNIT" <<EOF
[Unit]
Description=tracepoint HTTPS certificate check (new address, renewal)

[Service]
Type=oneshot
ExecStart=$APP/tools/tls-renew.sh
EOF
cat > "$TLS_TIMER" <<EOF
[Unit]
Description=tracepoint HTTPS certificate check every 15 minutes

[Timer]
OnBootSec=2min
OnUnitActiveSec=15min

[Install]
WantedBy=timers.target
EOF
# The AI classification: its own service on this machine only (127.0.0.1). It needs the graphics card's devices, so
# it has a lighter sandbox; it holds no graphics memory while idle (service.py unloads the model).
if [ "$classify_on" = 1 ]; then
  cat > "$CLASSIFY_UNIT" <<EOF
[Unit]
Description=tracepoint AI classification (Point Transformer V3 on the graphics card)
After=network.target

[Service]
Type=simple
User=$SVC_USER
Group=$SVC_USER
WorkingDirectory=$APP/tools/classify
Environment=HOME=$TP_DATA
ExecStart=$ai_dir/venv/bin/python -u $APP/tools/classify/service.py --port $CLASSIFY_PORT --weights $ai_dir/models/ptv3_mls_threesource.pth
Restart=on-failure
RestartSec=5
NoNewPrivileges=true
ProtectSystem=strict
ReadWritePaths=$TP_DATA
ProtectHome=true
PrivateTmp=true
ProtectKernelModules=true
ProtectControlGroups=true
RestrictAddressFamilies=AF_UNIX AF_INET AF_INET6
UMask=0027

[Install]
WantedBy=multi-user.target
EOF
elif [ -f "$CLASSIFY_UNIT" ]; then
  ui_note "Removing the AI classification from this server"
  systemctl disable -q --now tracepoint-classify 2>/dev/null || true
  rm -f "$CLASSIFY_UNIT"
  rm -rf "$ai_dir"
fi
chmod 755 "$APP/tools/tls-renew.sh"
systemctl daemon-reload
systemctl enable -q tracepoint
systemctl enable -q --now tracepoint-tls.timer
if [ "$classify_on" = 1 ]; then systemctl enable -q tracepoint-classify; systemctl restart tracepoint-classify; fi
systemctl restart tracepoint

answers() { # over https (checked against this server's own authority) when on, else http
  if [ "$https_on" = 1 ]; then curl -fs -o /dev/null --cacert "$TLS_DIR/ca.crt" "https://127.0.0.1:$port/login"
  else curl -fs -o /dev/null "http://127.0.0.1:$port/login"; fi
}
for _ in $(seq 1 30); do
  answers && break
  sleep 1
done
if ! answers; then
  if [ -d "$APP.old" ]; then
    warn "the new version did not start; going back to the previous one."
    rm -rf "$APP.failed"; mv "$APP" "$APP.failed"; mv "$APP.old" "$APP"
    systemctl restart tracepoint
    die "the update did not start (journalctl -u tracepoint -n 50). The previous version runs again; the failed one is in $APP.failed."
  fi
  die "the service did not start (journalctl -u tracepoint -n 50)."
fi
rm -rf "$APP.old" "$APP.failed"
if [ "$classify_on" = 1 ]; then
  for _ in $(seq 1 20); do curl -fs -o /dev/null "http://127.0.0.1:$CLASSIFY_PORT/health" && break; sleep 1; done
  curl -fs -o /dev/null "http://127.0.0.1:$CLASSIFY_PORT/health" || warn "the AI classification did not answer yet (journalctl -u tracepoint-classify -n 50)."
fi

# The master account: asked here on a new installation (the server has no account yet), so no setup code is needed.
if [ "$first" = yes ] && can_ask && as_user test -e "$TP_DATA/setup-code.txt"; then
  say "Master account"
  if ask_account; then ui_done "$MASTER_USER"; else ui_done "not made: the setup code below instead"; fi
fi
ui_done

ip=$(host_addrs | awk '{ print $1 }')
ip=${ip:-this-server}
card=("Open        http://$ip:$port/")
if [ "$https_on" = 1 ]; then
  card+=("            HTTPS with this server's own certificate: it goes on to https://$ip:$port/."
    "            Each computer trusts the certificate once: open the address and follow the steps.")
fi
if [ -n "$MASTER_USER" ]; then
  card+=("Sign in as  $MASTER_USER")
elif as_user test -e "$TP_DATA/setup-code.txt"; then
  card+=("Setup code  $(as_user cat "$TP_DATA/setup-code.txt")"
    "            No account yet: open the address and create the master account with this code.")
fi
parcels_state=off; [ -n "$(env_value "$ENV_FILE" TP_PARCELS_WFS)" ] && parcels_state=on
ai_state="not on this server (it can run on a computer with a graphics card: docs/INSTALL.md)"
[ "$classify_on" = 1 ] && ai_state="on this server (tracepoint-classify)"
card+=("Cadastre    $parcels_state" "AI          $ai_state" "Settings    $ENV_FILE" "Data        $TP_DATA"
  "Logs        journalctl -u tracepoint" "Install log $UI_LOG")
ui_card "tracepoint $(app_version "$APP") is running" "${card[@]}"
printf '\n  Keep it on your own network or VPN; it is not made for the open internet.\n  Updating, backups: docs/INSTALL.md.\n'
if command -v firewall-cmd >/dev/null && firewall-cmd --state >/dev/null 2>&1 && ! firewall-cmd -q --query-port="$port/tcp" 2>/dev/null; then
  warn "the firewall (firewalld) is on: let your network in with  sudo firewall-cmd --permanent --add-port=$port/tcp && sudo firewall-cmd --reload"
elif command -v ufw >/dev/null && ufw status 2>/dev/null | grep -q 'Status: active'; then
  warn "the firewall (ufw) is on: let your network in with  sudo ufw allow $port/tcp"
fi
}

[ -n "${TP_SOURCE_ONLY:-}" ] || main "$@"
