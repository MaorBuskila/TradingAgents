#!/bin/sh
# From repository root, with WORKER_REPO pointing to the b57f53d9 checkout.
set -eu
umask 077
: "${WORKER_REPO:?Worker checkout required}"
base=$PWD/stage5/build
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
unset SOFI_RAW_JSON UPSTREAM P027_RECORD
python3 "$base/prepare.py" "$WORKER_REPO" "$work" "${npm_config_cache:-$HOME/.npm}"
cd "$work"
export WORKER_REPO="$work"
node "$base/emit.mjs"
node --experimental-transform-types --test p0/calendar/*.test.mjs
node p0/weights/check.mjs
node integration/p027/direct.mjs > before.json
node integration/p026/replay.mjs "$work/worker/v2312/lib/v20" "$work/p0/memory/decisions.mjs"
(
  cd upstream
  for p in ../p0/*/*.patch ../integration/p026/returns.patch ../integration/p027/pr1810.patch; do
    git apply "$p"
  done
)
git apply integration/p026/worker-risk.patch
node integration/p026/replay.mjs "$work/worker/v2312/lib/v20" "$work/p0/memory/decisions.mjs" --fixed
node "$base/emit.mjs"
node integration/p027/direct.mjs > after.json
node integration/p027/compare.mjs before.json after.json > paired.log
grep '^PASS' paired.log
grep '^{"before"' paired.log > pair.json
node integration/p028/replay.mjs pair.json
node integration/p030/quant.mjs "$work/upstream"
node "$base/emit.mjs"
node integration/p027/direct.mjs > candidate.json
node --input-type=module <<'JS'
import {recorded,validateReplay} from './integration/p028/replay.mjs'
console.log('Candidate',validateReplay({before:recorded('before.json'),after:recorded('candidate.json')}))
JS
P027_RECORD=$work/pair.json node --experimental-transform-types --test \
  p0/1479/*.test.mjs p0/1635/*.test.mjs p0/1661/*.test.mjs p0/banks/*.test.mjs \
  p0/correlation/*.test.mjs p0/fcf/*.test.mjs p0/peers/*.test.mjs \
  integration/p028/replay.test.mjs integration/p030/*.test.mjs \
  integration/p029/bank.test.mjs integration/p029/prices.test.mjs \
  cloud2432/tests/*.test.mjs upstream/tests/risk.test.mjs
