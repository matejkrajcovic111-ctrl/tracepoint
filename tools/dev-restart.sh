#!/usr/bin/env bash
# Development only: (re)start a tracepoint instance in the background.
#   TP_HOME=~/tp-data TP_PORT=3400 tools/dev-restart.sh
# Log: $TP_HOME/server.log. The production install uses a systemd service instead.
set -euo pipefail
cd "$(dirname "$0")/.."
: "${TP_HOME:?set TP_HOME to the data folder}"
export TP_HOME TP_PORT="${TP_PORT:-3400}"
node_bin=${TP_NODE:-/opt/node24/bin/node}
pidfile="$TP_HOME/server.pid"
if [ -f "$pidfile" ] && kill -0 "$(cat "$pidfile")" 2>/dev/null; then
  kill "$(cat "$pidfile")"
  for _ in $(seq 1 50); do kill -0 "$(cat "$pidfile")" 2>/dev/null || break; sleep 0.1; done
fi
mkdir -p "$TP_HOME"
setsid "$node_bin" server/index.js >"$TP_HOME/server.log" 2>&1 </dev/null &
echo $! >"$pidfile"
sleep 1.5
cat "$TP_HOME/server.log"
