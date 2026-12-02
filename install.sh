#!/usr/bin/env bash
# tracepoint installer: installs or updates tracepoint as a service on Ubuntu 22.04 / 24.04 (x86_64).
# Run it from a copy of the repository:
#
#   git clone <repository> tracepoint && sudo bash tracepoint/install.sh
#
# To update: `git pull` in that copy and run the same command. Settings and data are kept.
# Options (environment variables, e.g. `sudo TP_PORT=8080 bash install.sh`):
#   TP_PORT         port of the web app (3400), used only when first installed
#   TP_PREFIX       folder for the app, Node.js and the converter (/opt/tracepoint)
#   TP_DATA         data folder: database, scans, uploads, bin (/var/lib/tracepoint)
#   TP_IMPORT_FROM  an existing data folder to copy in while TP_DATA is still empty (stop that server first)
#   TP_PARCELS_WFS  optional: the cadastre's WFS address for the C-KN parcels layer (Display → Parcels); empty
#                   switches it off; not given keeps what the settings file has (off on a new installation)
#   TP_HTTPS        1 (default) = HTTPS with this server's own certificate; 0 = plain http. Not given keeps what the
#                   settings file has (on for installations that have no such line yet)
# More: docs/INSTALL.md.
set -euo pipefail

TP_PORT=${TP_PORT:-3400}
TP_PREFIX=${TP_PREFIX:-/opt/tracepoint}
TP_DATA=${TP_DATA:-/var/lib/tracepoint}
TP_IMPORT_FROM=${TP_IMPORT_FROM:-}
# Optional features: set only when given (an update without them keeps the settings file's value).
PARCELS_GIVEN=${TP_PARCELS_WFS+yes}
HTTPS_GIVEN=${TP_HTTPS+yes}
TLS_DAYS=${TLS_DAYS:-825} # the server certificate; renewed by an install or update within 30 days of the end

# Pinned downloads, checked against these SHA-256 sums.
NODE_VERSION=v24.22.3
NODE_SHA256=4f2b175a6d53a5c617a80dba2676238a0688cef28c6da4eba35c7d844e66fcfb
PC_VERSION=2.1.2
LAZ_PY_VERSION=2.7.0+0.8.2 # laspy+lazrs, for the LAZ export
SCIPY_VERSION=1.18.1 # nearest neighbours for the point normals (shading)
PC_URL=https://github.com/potree/PotreeConverter/releases/download/${PC_VERSION}/PotreeConverter_${PC_VERSION}_x64_linux.zip
PC_SHA256=f4040fc9fb30a42a60a7c86b6ee86706e8ad05100e1ae117b8fa13c717855c97

SVC_USER=tracepoint
APP=$TP_PREFIX/app
ENV_DIR=/etc/tracepoint
ENV_FILE=$ENV_DIR/tracepoint.env
TLS_DIR=$ENV_DIR/tls
UNIT=/etc/systemd/system/tracepoint.service
TLS_UNIT=/etc/systemd/system/tracepoint-tls.service
TLS_TIMER=/etc/systemd/system/tracepoint-tls.timer
SRC=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)

say() { printf '\n\033[1m==> %s\033[0m\n' "$*"; }
warn() { printf '\033[33mNote: %s\033[0m\n' "$*"; }
die() { printf '\n\033[31mtracepoint install stopped: %s\033[0m\n' "$*" >&2; exit 1; }
# The code, Node.js and the converter belong to root (read-only for the service); the service user owns only
# its data. Root never writes into the data folder itself, so a link planted there can't make root overwrite
# a system file.
as_user() { runuser -u "$SVC_USER" -- env HOME="$TP_DATA" PATH="$TP_PREFIX/node/bin:/usr/bin:/bin" "$@"; }

port_listener() { # name of the program listening on TCP port $1, empty if none
  ss -Hltnp "sport = :$1" 2>/dev/null | grep -o 'users:(("[^"]*' | head -n1 | cut -d'"' -f2 || true
}
app_port() { # the app's port: from the settings file if it exists (an update), else TP_PORT
  local p=""
  [ -f "$1" ] && p=$(sed -n 's/^TP_PORT=\([0-9][0-9]*\)[[:space:]]*$/\1/p' "$1" | tail -n1)
  printf '%s\n' "${p:-$TP_PORT}"
}
data_is_empty() { [ ! -e "$TP_DATA/tracepoint.db" ]; }

# HTTPS without a domain: this server's own certificate authority (made once, kept) and a certificate for the
# server's addresses signed by it. Each computer trusts the authority once (the app's /trust/ page).
tls_names() { # what the server certificate covers, comma-separated: the server's addresses, its name, localhost
  local h a
  h=$(hostname -s 2>/dev/null || hostname)
  {
    for a in $(hostname -I 2>/dev/null); do printf 'IP:%s\n' "$a"; done
    printf 'DNS:%s\nDNS:%s.local\nDNS:localhost\nIP:127.0.0.1\nIP:::1\n' "$h" "$h"
  } | LC_ALL=C sort -u | paste -sd, -
}
make_tls() { # dir names owner(may be empty): prints "new" when the server certificate was (re)made, else "kept"
  local dir=$1 names=$2 owner=$3 ca_name
  install -d -m 755 "$dir"
  if [ ! -s "$dir/ca.key" ] || [ ! -s "$dir/ca.crt" ]; then
    ca_name="tracepoint CA $(hostname -s 2>/dev/null || hostname) $(date +%Y-%m-%d)"
    openssl req -x509 -newkey ec -pkeyopt ec_paramgen_curve:P-256 -nodes -days 3650 -subj "/CN=$ca_name" \
      -addext 'basicConstraints=critical,CA:TRUE' -addext 'keyUsage=critical,keyCertSign,cRLSign' \
      -keyout "$dir/ca.key" -out "$dir/ca.crt" 2>/dev/null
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
[ "$(uname -m)" = x86_64 ] || die "only x86_64 is supported (the converter is a 64-bit Intel/AMD build); this machine is $(uname -m)."
# shellcheck disable=SC1091
. /etc/os-release
case "${ID:-}:${VERSION_ID:-}" in
  ubuntu:22.04|ubuntu:24.04) ;;
  *) die "supported systems are Ubuntu 22.04 and 24.04; this is ${PRETTY_NAME:-unknown}." ;;
esac
[ -f "$SRC/package.json" ] && [ -f "$SRC/server/index.js" ] || die "run install.sh from inside a copy of the tracepoint repository."
case "$TP_PORT" in ''|*[!0-9]*) die "TP_PORT must be a number." ;; esac
case "$TP_PREFIX$TP_DATA" in *' '*) die "TP_PREFIX and TP_DATA must not contain spaces." ;; esac
[ "${TP_PREFIX#/}" != "$TP_PREFIX" ] && [ "${TP_DATA#/}" != "$TP_DATA" ] || die "TP_PREFIX and TP_DATA must be absolute paths."

port=$(app_port "$ENV_FILE")
who=$(port_listener "$port")
if [ -n "$who" ] && ! systemctl is-active -q tracepoint 2>/dev/null; then
  die "port $port is already used by $who. Set TP_PORT to a free port."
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

# ---------------------------------------------------------------- 2. packages, user, Node, converter
say "Installing system packages"
export DEBIAN_FRONTEND=noninteractive
export LC_ALL=C.UTF-8
apt-get update -qq
apt-get install -y -qq curl ca-certificates unzip xz-utils libtbb12 psmisc python3-venv >/dev/null

say "Creating the $SVC_USER user"
id "$SVC_USER" >/dev/null 2>&1 || useradd --system --home-dir "$TP_DATA" --no-create-home --shell /usr/sbin/nologin "$SVC_USER"
install -d -o root -g root -m 755 "$TP_PREFIX"
install -d -o "$SVC_USER" -g "$SVC_USER" -m 750 "$TP_DATA"

tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
fetch() { # url sha256 output
  curl -fsSL --retry 3 -o "$3" "$1" || die "download failed: $1"
  echo "$2  $3" | sha256sum -c --quiet - || die "checksum mismatch for $1"
}

node_dir=$TP_PREFIX/node-$NODE_VERSION-linux-x64
if [ ! -x "$node_dir/bin/node" ]; then
  say "Installing Node.js $NODE_VERSION"
  fetch "https://nodejs.org/dist/$NODE_VERSION/node-$NODE_VERSION-linux-x64.tar.xz" "$NODE_SHA256" "$tmp/node.tar.xz"
  tar -xJf "$tmp/node.tar.xz" -C "$TP_PREFIX"
  chown -R root:root "$node_dir"
fi
ln -sfn "$node_dir" "$TP_PREFIX/node"

pc_dir=$TP_PREFIX/potreeconverter
if [ "$(cat "$pc_dir/.version" 2>/dev/null)" != "$PC_VERSION" ]; then
  say "Installing PotreeConverter $PC_VERSION"
  fetch "$PC_URL" "$PC_SHA256" "$tmp/pc.zip"
  unzip -q "$tmp/pc.zip" -d "$tmp/pc"
  rm -rf "$pc_dir"
  mv "$tmp/pc/PotreeConverter_${PC_VERSION}_x64_linux" "$pc_dir"
  chmod 755 "$pc_dir/PotreeConverter"
  echo "$PC_VERSION" > "$pc_dir/.version"
  chown -R root:root "$pc_dir"
fi

# Python for the LAZ point cloud export (laspy with lazrs, pinned).
py_dir=$TP_PREFIX/python
if [ "$(cat "$py_dir/.version" 2>/dev/null)" != "$LAZ_PY_VERSION" ]; then
  say "Installing the LAZ writer (laspy $LAZ_PY_VERSION)"
  rm -rf "$py_dir"
  python3 -m venv "$py_dir"
  "$py_dir/bin/pip" install -q --disable-pip-version-check "laspy==${LAZ_PY_VERSION%%+*}" "lazrs==${LAZ_PY_VERSION##*+}" || die "installing laspy and lazrs failed"
  echo "$LAZ_PY_VERSION" > "$py_dir/.version"
  chown -R root:root "$py_dir"
fi
# scipy for the point normals (tools/normals.py), added to the same Python.
if [ "$(cat "$py_dir/.scipy-version" 2>/dev/null)" != "$SCIPY_VERSION" ]; then
  say "Installing scipy $SCIPY_VERSION (point normals)"
  "$py_dir/bin/pip" install -q --disable-pip-version-check "scipy==$SCIPY_VERSION" || die "installing scipy failed"
  echo "$SCIPY_VERSION" > "$py_dir/.scipy-version"
  chown -R root:root "$py_dir"
fi

# ---------------------------------------------------------------- 3. the app, built beside the running one
say "Building tracepoint"
new=$TP_PREFIX/app.new
rm -rf "$new"
mkdir -p "$new"
tar -C "$SRC" --exclude=./node_modules --exclude=./dist --exclude=./data --exclude=./.git -cf - . | tar -C "$new" -xf -
(
  cd "$new"
  export PATH="$TP_PREFIX/node/bin:$PATH" npm_config_update_notifier=false
  npm ci --no-audit --no-fund --loglevel=error >/dev/null
  npm run -s build >/dev/null 2>&1 || npm run -s build
  npm prune --omit=dev --no-audit --no-fund --loglevel=error >/dev/null
) || die "the build failed; the installed version (if any) is unchanged."
[ -f "$new/dist/index.html" ] || die "the build made no dist/index.html; the installed version (if any) is unchanged."
chown -R root:root "$new"
chmod -R go-w "$new"

# ---------------------------------------------------------------- 4. settings, data, service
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
# The AI classification service (tools/classify/), usually an SSH tunnel from the computer with the graphics card.
TP_CLASSIFY_URL=http://127.0.0.1:3500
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
  printf '%s
' '# Optional: cadastre parcels (C-KN) layer, the WFS address (docs/INSTALL.md); empty = off.' 'TP_PARCELS_WFS=' >> "$ENV_FILE"
fi
if [ "$PARCELS_GIVEN" = yes ]; then
  case "$TP_PARCELS_WFS" in ''|http://*|https://*) ;; *) die "TP_PARCELS_WFS must be an http(s) address or empty." ;; esac
  tmp_env=$(mktemp)
  awk -v v="$TP_PARCELS_WFS" '/^TP_PARCELS_WFS=/ { print "TP_PARCELS_WFS=" v; next } { print }' "$ENV_FILE" > "$tmp_env"
  cat "$tmp_env" > "$ENV_FILE" && rm -f "$tmp_env"
  if [ -n "$TP_PARCELS_WFS" ]; then say "Cadastre parcels: on"; else say "Cadastre parcels: off"; fi
fi
# HTTPS with this server's own certificate (TP_HTTPS; on unless the settings file or the option says 0).
https_on=${TP_HTTPS:-}
[ "$HTTPS_GIVEN" = yes ] || https_on=$(sed -n 's/^TP_HTTPS=\([01]\)[[:space:]]*$/\1/p' "$ENV_FILE" | tail -n1)
https_on=${https_on:-1}
case "$https_on" in 0|1) ;; *) die "TP_HTTPS must be 1 or 0." ;; esac
set_env "$ENV_FILE" TP_HTTPS "$https_on"
if [ "$https_on" = 1 ]; then
  command -v openssl >/dev/null || die "openssl is missing (sudo apt install openssl), or install with TP_HTTPS=0."
  case "$(make_tls "$TLS_DIR" "$(tls_names)" "$SVC_USER")" in
    new) say "HTTPS: new server certificate for $(tls_names)" ;;
    *) say "HTTPS: on" ;;
  esac
  set_env "$ENV_FILE" TP_TLS_CERT "$TLS_DIR/server.crt"
  set_env "$ENV_FILE" TP_TLS_KEY "$TLS_DIR/server.key"
  set_env "$ENV_FILE" TP_TLS_CA "$TLS_DIR/ca.crt"
else
  for k in TP_TLS_CERT TP_TLS_KEY TP_TLS_CA; do unset_env "$ENV_FILE" "$k"; done
  say "HTTPS: off (plain http)"
fi
chmod 644 "$ENV_FILE"

say "Stopping tracepoint for the switch"
systemctl stop tracepoint 2>/dev/null || true

if [ -n "$TP_IMPORT_FROM" ] && data_is_empty; then
  say "Copying the data from $TP_IMPORT_FROM (this can take a while for large scans)"
  # Read as root, written as the service user: tar keeps the folder structure, the new owner is the service user.
  tar -C "$TP_IMPORT_FROM" --exclude=./server.pid --exclude=./server.log -cf - . | as_user tar -C "$TP_DATA" -xf -
  as_user node "$new/tools/relocate-data.mjs" "$(cd "$TP_IMPORT_FROM" && pwd -P)" "$TP_DATA"
fi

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
chmod 755 "$APP/tools/tls-renew.sh"
systemctl daemon-reload
systemctl enable -q tracepoint
systemctl enable -q --now tracepoint-tls.timer
systemctl restart tracepoint

say "Waiting for tracepoint to answer"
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

ip=$(hostname -I 2>/dev/null | awk '{print $1}')
ip=${ip:-this-server}
cat <<EOF

tracepoint is installed and running.

  Open:      http://$ip:$port/
EOF
if [ "$https_on" = 1 ]; then
  cat <<EOF
             HTTPS with this server's own certificate: the address above goes on to https://$ip:$port/.
             Each computer trusts the certificate once: open the address and follow the steps shown there.
EOF
fi
if as_user test -e "$TP_DATA/setup-code.txt"; then
  cat <<EOF
             No account yet: open it and create the master account with this setup code:
             $(as_user cat "$TP_DATA/setup-code.txt")
EOF
fi
cat <<EOF
  Settings:  $ENV_FILE
  Data:      $TP_DATA
  Logs:      journalctl -u tracepoint

Keep it on your own network or VPN (it is not made for the open internet). Updating, backups: docs/INSTALL.md.
EOF
}

[ -n "${TP_SOURCE_ONLY:-}" ] || main "$@"
