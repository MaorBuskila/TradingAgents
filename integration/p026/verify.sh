#!/bin/sh
# Run from the repository root on Node 24 with the pinned upstream submodule.
set -eu
root="$PWD"
here="$root/integration/p026"
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
node --experimental-transform-types --test cloud2432/tests/tauric32.test.mjs p0/*/*.test.mjs
node p0/weights/check.mjs
mkdir "$tmp/upstream"
cp -R upstream/src "$tmp/upstream/"
(
 cd "$tmp/upstream"
 git apply "$root/p0/calendar/calendar.patch" "$root/p0/weights/weights.patch" "$here/returns.patch"
)
(cd "$tmp" && node --test "$root/p0/correlation/correlation.test.mjs" "$here/returns.check.mjs")
if [ -n "${WORKER_REPO:-}" ]; then
  worker=worker/v2312/lib/v20
  mkdir -p "$tmp/$worker"
  cp "$WORKER_REPO/$worker/"*.mjs "$tmp/$worker/"
  node "$here/replay.mjs" "$tmp/$worker" "$root/p0/memory/decisions.mjs"
  (cd "$tmp" && git apply "$here/worker-risk.patch")
  node "$here/replay.mjs" "$tmp/$worker" "$root/p0/memory/decisions.mjs" --fixed
else
  echo "SKIP Worker replay: set WORKER_REPO to b57f53d9 checkout"
fi
