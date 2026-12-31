#!/bin/bash
set -eu
esbuild cloud244/worker.mjs --platform=node --target=es2022 --format=esm --bundle --outfile="$1" --minify --external:node:*
