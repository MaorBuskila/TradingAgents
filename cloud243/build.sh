#!/bin/bash
set -eu
esbuild index.mjs --bundle --minify --platform=node --format=esm --banner:js='import {createRequire as loadCjs} from "node:module";const require=id=>id==="process"?process:loadCjs("file:///probe.js")(id);' --outfile="$1"
