#!/bin/sh
# Arguments are read-only snapshots of the respective trees.
set -eu
root=$(CDPATH='' cd -- "$(dirname "$0")/../.." && pwd)
engine=$(cd "$1" && pwd)
integration=$(cd "$2" && pwd)
audit=cloud2432/lib/tauric32/audit.mjs
patch=integration/p029/engine.patch
node --input-type=module - "$engine/$audit" "$integration/$patch" <<'JS'
import {createHash} from 'node:crypto'
import {readFileSync} from 'node:fs'
import {strict as assert} from 'node:assert'
const pins=['0ee40f07a90dbc915993840c6df15b1ba31e18911e2475c4b9eb71f6ce66c10e',
  'f208274e2350808a1c9892808fab0feb653c80aa7af4aa63b9d159fcd07f582e']
for(const [n,path] of process.argv.slice(2).entries()){
  assert.equal(createHash('sha256').update(readFileSync(path)).digest('hex'),pins[n],'unreviewed input')
}
JS
dir=$(mktemp -d)
trap 'rm -rf "$dir"' EXIT
mkdir -p "$dir/$(dirname "$audit")"
cp "$engine/$audit" "$dir/$audit"
cd "$dir"
echo "Original ENGINE"
node "$root/stage1/verification/accept.mjs" "$audit" || test "$?" = 2
git apply --no-index "$integration/$patch"
echo "INT-029"
node "$root/stage1/verification/accept.mjs" "$audit" || test "$?" = 2
git apply --no-index "$root/governance/verification/engine/candidate.patch"
echo "GOV-003-R1 overlay"
node "$root/stage1/verification/accept.mjs" "$audit"
