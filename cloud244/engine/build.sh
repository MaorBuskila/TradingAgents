#!/usr/bin/env bash
# Generate a local artifact. Run in the checkout with a populated offline npm cache.
set -eu
here=$(cd "$(dirname "$0")" && pwd)
root=$(cd "$here/../.." && pwd)
up="$root/upstream"
pin=d25ed9596a620534371509bad36966af32d732e0
test "$(git -C "$up" rev-parse HEAD)" = "$pin"
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
cd "$tmp"
mkdir upstream
git -C "$up" archive "$pin" src package.json package-lock.json | tar -x -C upstream
(cd upstream && npm ci --offline --ignore-scripts --omit=dev)
npm install --offline --ignore-scripts esbuild@0.28.2
sed 's|\.\./upstream/dist/|./upstream/src/|g' "$root/cloud243/engine243.mjs" >engine243.mjs
./node_modules/.bin/esbuild engine243.mjs --bundle --minify --platform=node --format=esm \
  --banner:js='import {createRequire as loadCjs} from "node:module";const require=id=>id==="process"?process:loadCjs("file:///probe.js")(id);' \
  --outfile="$here/advance.mjs"
node --test "$here/smoke.test.mjs"
