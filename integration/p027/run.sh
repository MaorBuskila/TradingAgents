#!/bin/sh
# Node 24, Git, npm ci --ignore-scripts in upstream. No provider credentials.
set -eu
root=$PWD
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
for side in original integrated; do
  (
  mkdir -p "$tmp/$side/upstream"
  cp -R cloud243 cloud2432 integration p0 "$tmp/$side/"
  cp -R upstream/src upstream/package.json upstream/tsconfig*.json "$tmp/$side/upstream/"
  ln -s "$root/upstream/node_modules" "$tmp/$side/upstream/node_modules"
  cd "$tmp/$side"
  if [ "$side" = integrated ]; then
    (cd upstream
     for p in "$root"/p0/*/*.patch "$root"/integration/p026/returns.patch "$root"/integration/p027/pr1810.patch; do
       git apply "$p"
     done)
  fi
  (cd upstream && npm run build)
  node --test cloud243/test.mjs cloud2432/tests/tauric32.test.mjs p0/1*/*.test.mjs
  node integration/p027/cases.mjs > "$tmp/$side.json"
  if [ "$side" = original ]; then
    sh integration/p026/verify.sh
  else
    node integration/p026/engine.check.mjs
    node --test upstream/tests/risk.test.mjs
  fi
  )
done
node integration/p027/compare.mjs "$tmp/original.json" "$tmp/integrated.json"
