#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")"
scratch=$(mktemp -d)
trap 'rm -rf "$scratch"' EXIT
node --input-type=module -e 'import p from "./host/replay.mjs";await p.test()'
cp test.capnp "$scratch/"
esbuild host/replay.mjs --bundle --banner:js='import {createRequire as loadCjs} from "node:module";const require=id=>id==="process"?process:loadCjs("file:///probe.js")(id);' --platform=node --format=esm --outfile="$scratch/probe.js"
(cd "$scratch" && workerd test test.capnp)
