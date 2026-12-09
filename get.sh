#!/usr/bin/env bash
# Installs tracepoint with one line, and later updates it (the same script, installed as `tracepoint-update`).
#
#   curl -fsSL https://raw.githubusercontent.com/matejkrajcovic111-ctrl/tracepoint/main/get.sh | sudo bash
#   sudo tracepoint-update
#
# It keeps a copy of the repository in <prefix>/src, checks out the newest release (a vX.Y.Z tag) and runs
# install.sh from it. install.sh's options go in front of `bash`, e.g. `| sudo TP_PORT=8080 bash`. Also:
#   TP_VERSION    a release such as v1.0.0, or main for the newest code (default: the newest release)
#   TP_REPO       the repository to install from (default: the one the copy came from, else the address below)
#   TP_REINSTALL  1 = run the installer even when this version is already installed
# More: docs/INSTALL.md.
set -euo pipefail

DEFAULT_PREFIX=/opt/tracepoint
DEFAULT_REPO=https://github.com/matejkrajcovic111-ctrl/tracepoint.git
UPDATE_CMD=/usr/local/sbin/tracepoint-update

say() { printf '\n\033[1m==> %s\033[0m\n' "$*"; }
die() { fetching_stop; printf '\n\033[31mtracepoint: %s\033[0m\n' "$*" >&2; exit 1; }

# The look: until the source is here, one spinner line of its own; then the installer's (tools/installer-ui.sh,
# from the copy just fetched) draws the logo, and install.sh goes on in the same style.
FETCH_PID=""
fancy() { [ -t 1 ] && [ "${TERM:-dumb}" != dumb ] && [ -z "${NO_COLOR:-}" ] && [ "${TP_PLAIN:-}" != 1 ]; }
fetching_start() { # version: "Getting tracepoint <version>" with a spinner (plain: one line)
  if ! fancy; then printf '==> Getting tracepoint %s\n' "$1"; return 0; fi
  printf '\033[?25l'
  ( trap 'exit 0' TERM; f=(⠋ ⠙ ⠹ ⠸ ⠼ ⠴ ⠦ ⠧ ⠇ ⠏); k=0
    while :; do printf '\r\033[K  \033[36m%s\033[0m Getting tracepoint %s' "${f[k % 10]}" "$1"; k=$((k + 1)); sleep 0.1; done ) &
  FETCH_PID=$!
}
fetching_stop() {
  [ -n "$FETCH_PID" ] || return 0
  kill "$FETCH_PID" 2>/dev/null || true; wait "$FETCH_PID" 2>/dev/null || true; FETCH_PID=""
  printf '\r\033[K\033[?25h'
}
update_line() { # before after: the line under the logo
  if [ -z "$1" ]; then printf 'install %s\n' "$2"
  elif [ "$1" = "$2" ]; then printf 'version %s\n' "$2"
  else printf 'update %s → %s\n' "$1" "$2"; fi
}

pick_version() { # repo wanted: the version to check out; the newest vX.Y.Z tag when none is asked for
  local repo=$1 wanted=$2 newest
  if [ -n "$wanted" ]; then printf '%s\n' "$wanted"; return; fi
  newest=$(git ls-remote --tags --refs "$repo" 'v*' | sed -n 's#.*refs/tags/\(v[0-9][0-9]*\.[0-9][0-9]*\.[0-9][0-9]*\)$#\1#p' |
    sort -V | tail -n1) || die "cannot read the versions from $repo"
  printf '%s\n' "${newest:-main}"
}

fetch_source() { # repo dir version: the copy in dir at that version (changes made in it are thrown away); prints the commit
  local repo=$1 dir=$2 version=$3 ref
  if [ -d "$dir/.git" ]; then
    git -C "$dir" remote set-url origin "$repo"
  else
    rm -rf "$dir"
    git clone -q --no-checkout "$repo" "$dir" >&2 || die "cannot download $repo"
  fi
  git -C "$dir" fetch -q --force --tags --prune origin '+refs/heads/*:refs/remotes/origin/*' >&2 || die "cannot download $repo"
  if git -C "$dir" rev-parse -q --verify "refs/tags/$version^{commit}" >/dev/null; then ref="refs/tags/$version"
  elif git -C "$dir" rev-parse -q --verify "refs/remotes/origin/$version^{commit}" >/dev/null; then ref="origin/$version"
  else die "no version $version in $repo"; fi
  git -C "$dir" checkout -q --force --detach "$ref" >&2
  git -C "$dir" clean -q -fdx >&2
  git -C "$dir" rev-parse HEAD
}

install_update_command() { # path prefix [script]: the script (this one by default) as the update command, with the
  local path=$1 prefix=$2 from=${3:-$SELF}   # installation's folder built in
  [ -f "$from" ] || return 0 # a version from before this script: keep the command there is
  # Written next to it and renamed: a running update keeps reading its own (old) copy undisturbed.
  sed "s#^DEFAULT_PREFIX=.*#DEFAULT_PREFIX=$prefix#" "$from" > "$path.new"
  chmod 755 "$path.new"
  mv -f "$path.new" "$path"
}

version_of() { # dir: the version in its package.json (nothing when there is no copy yet)
  [ -f "$1/package.json" ] || return 0
  sed -n 's/^[[:space:]]*"version":[[:space:]]*"\([^"]*\)".*/\1/p' "$1/package.json" 2>/dev/null | head -n1
}

main() {
  [ "$(id -u)" -eq 0 ] || die "run it as root (… | sudo bash, or sudo tracepoint-update)."
  local prefix=${TP_PREFIX:-$DEFAULT_PREFIX} src repo version commit installed before
  src=$prefix/src
  case "$prefix" in /*) ;; *) die "TP_PREFIX must be an absolute path." ;; esac

  if ! command -v git >/dev/null; then
    say "Installing git"
    if command -v apt-get >/dev/null; then
      DEBIAN_FRONTEND=noninteractive apt-get update -qq
      DEBIAN_FRONTEND=noninteractive apt-get install -y -qq --no-install-recommends git ca-certificates >/dev/null
    elif command -v dnf >/dev/null; then dnf install -y -q git-core ca-certificates >/dev/null
    elif command -v yum >/dev/null; then yum install -y -q git ca-certificates >/dev/null
    elif command -v zypper >/dev/null; then zypper --non-interactive --quiet install --no-recommends git-core ca-certificates >/dev/null
    elif command -v pacman >/dev/null; then pacman -S --needed --noconfirm git ca-certificates >/dev/null 2>&1 || pacman -Sy --needed --noconfirm git ca-certificates >/dev/null
    else die "git is missing and there is no known package manager (apt, dnf, yum, zypper, pacman): install git."; fi
    command -v git >/dev/null || die "installing git failed."
  fi
  repo=${TP_REPO:-}
  [ -n "$repo" ] || repo=$(git -C "$src" remote get-url origin 2>/dev/null || true)
  repo=${repo:-$DEFAULT_REPO}

  before=$(version_of "$src")
  installed=$(cat "$prefix/installed-commit" 2>/dev/null || true)
  version=$(pick_version "$repo" "${TP_VERSION:-}")
  trap fetching_stop EXIT
  fetching_start "$version"
  install -d -m 755 "$prefix"
  commit=$(fetch_source "$repo" "$src" "$version")
  fetching_stop
  local ui=no
  if [ -f "$src/tools/installer-ui.sh" ]; then
    # shellcheck source=tools/installer-ui.sh
    . "$src/tools/installer-ui.sh"
    ui=yes
    ui_init
    if [ -n "$installed" ]; then ui_logo "$(update_line "${before:-?}" "$(version_of "$src")")"
    else ui_logo "$(update_line "" "$(version_of "$src")")"; fi
  fi

  if [ "$commit" = "$installed" ] && [ "${TP_REINSTALL:-}" != 1 ]; then
    if [ "$ui" = yes ]; then
      ui_card "tracepoint $(version_of "$src") is installed already" "Nothing to do (${commit:0:7})." \
        "To run the installer again anyway (e.g. with new options): TP_REINSTALL=1"
    else
      printf '\ntracepoint %s (%s) is installed already; nothing to do.\n' "$(version_of "$src")" "${commit:0:7}"
      printf 'To run the installer again anyway (e.g. with new options): TP_REINSTALL=1\n'
    fi
    install_update_command "$UPDATE_CMD" "$prefix" "$src/get.sh"
    return
  fi
  if [ -n "$installed" ] && [ "$ui" != yes ]; then
    say "Updating tracepoint ${before:-?} (${installed:0:7}) -> $(version_of "$src") (${commit:0:7})"
  fi

  # Ctrl+C while install.sh runs is install.sh's to handle (it skips the account question with it); this script
  # then goes on and records the installation. Not ignored ('' would be inherited and install.sh could not react).
  trap ':' INT
  TP_PREFIX=$prefix bash "$src/install.sh"
  trap - INT
  printf '%s\n' "$commit" > "$prefix/installed-commit"
  install_update_command "$UPDATE_CMD" "$prefix" "$src/get.sh"
  printf '  Update later with: sudo tracepoint-update\n\n'
}

SELF=${BASH_SOURCE[0]:-} # this file (none when piped from curl)

# Everything above only defines; this last line runs it, so a download cut short does nothing.
[ -n "${TP_SOURCE_ONLY:-}" ] || main "$@"
