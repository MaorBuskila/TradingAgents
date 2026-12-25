#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")"
test "$(git -C upstream rev-parse HEAD)" = d25ed9596a620534371509bad36966af32d732e0
git -C upstream diff --exit-code HEAD --
scratch=$(mktemp -d)
trap 'rm -rf "$scratch"' EXIT
node --input-type=module -e 'import p from "./probe.mjs";await p.test()'
cp test.capnp "$scratch/"
esbuild probe.mjs --bundle --banner:js='import {createRequire as loadCjs} from "node:module";const require=id=>id==="process"?process:loadCjs("file:///probe.js")(id);' --platform=node --format=esm --outfile="$scratch/probe.js"
(cd "$scratch" && workerd test test.capnp)
