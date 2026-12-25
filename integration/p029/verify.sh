#!/bin/sh
# Node 24. Only the listed upstream / Worker inputs enter the clean build.
set -eu
: "${WORKER_REPO:?Pass the absolute Worker checkout root}"
case "$WORKER_REPO" in /*) ;; *) exit 2 ;; esac
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
python3 - "$WORKER_REPO" "$tmp" <<'PY'
import hashlib,json,sys
from pathlib import Path
worker,target=map(Path,sys.argv[1:])
manifest=json.loads(Path('integration/p029/sources.json').read_text())
for name,digest in manifest.items():
    path=Path(name)
    if path.is_absolute() or '..' in path.parts:
        raise SystemExit('invalid path')
    data=((worker if name.startswith('worker/') else Path.cwd())/path).read_bytes()
    if hashlib.sha1(b'blob %d\0'%len(data)+data).hexdigest()!=digest:
        raise SystemExit('unexpected source '+name)
    (target/path).parent.mkdir(parents=True,exist_ok=True)
    (target/path).write_bytes(data)
print('Verified Git blobs:',len(manifest))
PY
cp -R integration/p029 "$tmp/integration/"
cd "$tmp"
export WORKER_REPO="$tmp"
(cd upstream && npm ci --offline --ignore-scripts --no-audit --no-fund)
sh integration/p027/run.sh > original.log || { cat original.log; exit 1; }
cat original.log
test "$(grep -c '^{ technical:' original.log)" -eq 2
grep '^{"before"' original.log > pair.json
node integration/p028/replay.mjs pair.json
git apply integration/p029/engine.patch
(cd upstream
 for patch in ../p0/*/*.patch ../integration/p026/returns.patch ../integration/p027/pr1810.patch; do
   git apply "$patch"
 done
 npm run build)
node integration/p027/cases.mjs > candidate.json
node --input-type=module <<'JS'
import {recorded,validateReplay} from './integration/p028/replay.mjs'
console.log(validateReplay({before:recorded('pair.json').before,after:recorded('candidate.json')}))
JS
node --test cloud243/test.mjs cloud2432/tests/tauric32.test.mjs p0/1*/*.test.mjs
node --test integration/p028/audit.test.mjs integration/p028/replay.test.mjs
INT029_PATCHED=1 node --test integration/p029/*.test.mjs
