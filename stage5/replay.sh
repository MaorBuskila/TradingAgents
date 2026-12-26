#!/bin/sh
# Isolated historical rebuild. Never overwrite the source ledger.
set -eu
umask 077
panel=${1:?price directory}
input=${2:?4B historical input directory}
dest=${3:?new private output directory}
shift 3
: "${LAB245_BASE:?private pinned worker required}"
test "$#" -ge 3
mkdir "$dest"
mkdir "$dest/run"
for date in "$@"; do
  case "$date" in [0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]) ;; *) exit 1 ;; esac
  node -e 'const s=process.argv[1]; if(new Date(s).toISOString().slice(0,10)!==s)process.exit(1)' "$date"
  cp "$input/$date.json" "$input/$date.choices.json" "$dest/run/"
  node stage4b/continuity/host.mjs "$panel" "$dest/run" "$date" > "$dest/$date.log"
done
node stage4b/continuity/audit.mjs "$panel" "$dest/run"
node stage5/index.mjs "$panel" "$dest/run" "$dest/out" "$@"
python3 stage5/browser.py "$dest/out" --static
if test -n "${SITE_ROOT:-}" || test -n "${WATCH_SETTINGS:-}"; then
  node stage4c/check.mjs "${SITE_ROOT:?v21 source required}" "${WATCH_SETTINGS:?private settings required}" "$panel" "$dest/run"
fi
