#!/bin/sh
# Recheck PRs 2-4 against a temporary compatibility build, never a deployed Worker.
set -eu
umask 077
proj=$PWD/stage5
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
python3 "$proj/build/prepare.py" "${WORKER_REPO:?Worker sources required}" "$work" "${npm_config_cache:-$HOME/.npm}"
cd "$work"
(cd upstream && git apply ../integration/p027/pr1810.patch)
node "$proj/build/emit.mjs"
cp "$proj/prs/risk.inc" risk.test.mjs
cp "$proj/prs/window.inc" window.test.mjs
RISK_BUILD="$work/upstream" node --test risk.test.mjs window.test.mjs "$proj/prs/coverage.test.mjs"
# Adapt Bun source imports and the process path to Node 24 in the disposable tree.
sed -e 's@upstream/src/@upstream/dist/@g' -e 's@\.ts"@.js"@g' -e 's/import.meta.path/import.meta.filename/g' "$proj/prs/memory.inc" >p0/memory/check.mjs
node p0/memory/check.mjs
