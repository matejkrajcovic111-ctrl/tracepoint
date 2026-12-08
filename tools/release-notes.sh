#!/usr/bin/env bash
# One version's section of CHANGELOG.md (without its heading), the notes of its GitHub release
# (.github/workflows/release.yml):
#   tools/release-notes.sh 1.2.0 [CHANGELOG.md]     (v1.2.0 works too)
set -euo pipefail
version=${1:?usage: release-notes.sh <version> [CHANGELOG.md]}
version=${version#v}
file=${2:-CHANGELOG.md}
notes=$(awk -v v="$version" '
  /^## / { if (on) exit; on = ($2 == v); next }
  on { lines[++n] = $0 }
  END {
    first = 1; while (first <= n && lines[first] ~ /^[[:space:]]*$/) first++
    last = n; while (last >= first && lines[last] ~ /^[[:space:]]*$/) last--
    for (i = first; i <= last; i++) print lines[i]
  }' "$file")
if [ -z "$notes" ]; then
  echo "release-notes.sh: $file has no section for $version" >&2
  exit 1
fi
printf '%s\n' "$notes"
