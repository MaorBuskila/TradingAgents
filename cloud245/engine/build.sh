#!/usr/bin/env bash
# Pass the parent directory of a verified pinned upstream/ snapshot for a scratch build.
set -eu
here=$(cd "$(dirname "$0")" && pwd)
root=$(cd "$here/../.." && pwd)
up="$root/upstream"
pin=d25ed9596a620534371509bad36966af32d732e0
if [[ $# == 0 ]]; then
  test "$(git -C "$up" rev-parse HEAD)" = "$pin"
  tmp=$(mktemp -d)
  trap 'rm -rf "$tmp"' EXIT
  mkdir "$tmp/upstream"
  git -C "$up" archive "$pin" src package.json package-lock.json | tar -x -C "$tmp/upstream"
  (cd "$tmp/upstream" && npm ci --offline --ignore-scripts --omit=dev)
  (cd "$tmp" && npm install --offline --ignore-scripts esbuild@0.28.2)
  esbuild="$tmp/node_modules/.bin/esbuild"
else
  tmp=$(cd "$1" && pwd)
  esbuild="$root/.builder/node_modules/.bin/esbuild"
fi
(cd "$tmp" && "$esbuild" --bundle --minify --platform=node --format=esm \
  --banner:js='import {createRequire as loadCjs} from "node:module";const require=id=>id==="process"?process:loadCjs("file:///probe.js")(id);' \
  --outfile="$here/advance.mjs" < "$here/transport.mjs")
