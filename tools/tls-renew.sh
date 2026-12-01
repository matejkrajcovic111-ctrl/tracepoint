#!/usr/bin/env bash
# Keeps tracepoint's HTTPS certificate right for this server (docs/INSTALL.md, HTTPS). Run as root by systemd: before
# each start of tracepoint and every 15 minutes (tracepoint-tls.timer). When the server's addresses changed (another
# network, a new IP) or the certificate ends within 30 days, it makes a new one from the same certificate authority,
# so computers that trust it need nothing; the running app takes the new file by itself. Does nothing with HTTPS off.
set -euo pipefail
# shellcheck source=../install.sh
TP_SOURCE_ONLY=1 . "$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)/install.sh"
renew_tls
