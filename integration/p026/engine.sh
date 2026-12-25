#!/bin/sh
# Run at repo root after npm ci --ignore-scripts in upstream. No live provider.
set -eu
root=$PWD
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
mkdir -p "$tmp/upstream" "$tmp/integration/p026"
cp -R cloud243 "$tmp/"
cp integration/p026/engine.check.mjs "$tmp/integration/p026/"
cp -R upstream/src upstream/package.json upstream/tsconfig*.json "$tmp/upstream/"
ln -s "$root/upstream/node_modules" "$tmp/upstream/node_modules"
cd "$tmp/upstream"
git apply "$root/p0/calendar/calendar.patch" "$root/p0/weights/weights.patch" "$root/integration/p026/returns.patch"
npm run build
cd "$tmp"
node --test cloud243/test.mjs
node integration/p026/engine.check.mjs
