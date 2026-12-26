#!/bin/sh
# Historical acceptance only. Do not use production credentials or a shared ledger.
set -eu
umask 077
prices=${1:?private input prices}
input=${2:?private continuity archive}
out=${3:?new private directory}
shift 3
: "${SITE_ROOT:?read-only v21 checkout}" "${WATCH_SETTINGS:?owner fixture}" "${DEV:?Dev checkout}" "${WORKER_REPO:?b57f53d9 sources}" "${LAB245_BASE:?private lab worker}"
export NODE_PATH="$DEV/node_modules"
node --test stage3/*.test.mjs stage4b/continuity/*.test.mjs stage5/*.test.mjs stage5/private/*.test.mjs
sh stage5/build/check.sh
sh stage5/prs/check.sh
sh stage5/replay.sh "$prices" "$input" "$out" "$@"
node stage5/index.mjs "$prices" "$input" "$out/reference" "$@"
diff -qr "$out/out" "$out/reference"
node stage5/private/accept.mjs "$prices" "$out/run" "$out/storage" "$@"
node stage5/private/d1-accept.mjs "$prices" "$out/run" "$@"
node stage5/worker/check.mjs "$DEV" "$prices" "$out/run"
node stage5/qa/preview.mjs "$out/out" "$out/preview"
node stage5/qa/worker.mjs "$DEV" "$prices" "$out/run" "$out/preview/public"
echo 'Offline acceptance passed. Browser checks and the clean locked build are separate.'
