#!/bin/sh
# From repository root. Destination must not exist.
set -eu
: "${WORKER_REPO:?Worker checkout at b57f53d9 required}"
out=${1:?new absolute output directory}
case "$out" in /*) ;; *) exit 2 ;; esac
mkdir -m 700 "$out"
python3 - "$WORKER_REPO" "$out" <<'PY'
from pathlib import Path
import sys,json,hashlib
worker,target=map(Path,sys.argv[1:])
m=json.loads(Path('integration/p029/sources.json').read_text())
m.update({'cloud2432/lib/tauric32/audit.mjs':'facf55327bf05fcae284116a019c82534e07ec22',
          'cloud2432/tests/tauric32.test.mjs':'d771ff6c87ad2fe96f9502cce618e051ec92ef11'})
for name,digest in m.items():
    p=Path(name)
    if p.is_absolute() or '..' in p.parts: raise ValueError(name)
    data=((worker if name.startswith('worker/') else Path.cwd())/p).read_bytes()
    if hashlib.sha1(b'blob %d\0'%len(data)+data).hexdigest()!=digest: raise ValueError(name)
    (target/p).parent.mkdir(parents=True,exist_ok=True)
    (target/p).write_bytes(data)
print('Verified inputs',len(m))
PY
cp -R integration/p029 integration/p030 "$out/integration/"
cd "$out"
export WORKER_REPO="$out"
(cd upstream && npm ci --offline --ignore-scripts --no-audit --no-fund)
sh integration/p027/run.sh > paired.log || { cat paired.log; exit 1; }
test "$(grep -c '^{ technical:' paired.log)" -eq 2
grep '^{"before"' paired.log > pair.json
node integration/p028/replay.mjs pair.json
(cd upstream
 for patch in ../p0/*/*.patch ../integration/p026/returns.patch ../integration/p027/pr1810.patch; do git apply "$patch"; done)
node integration/p030/quant.mjs "$out/upstream"
git apply integration/p026/worker-risk.patch
(cd upstream && npm run build)
node integration/p027/cases.mjs > candidate.json
node --input-type=module <<'JS'
import {recorded,validateReplay} from './integration/p028/replay.mjs'
console.log(validateReplay({before:recorded('pair.json').before,after:recorded('candidate.json')}))
JS
node integration/p026/replay.mjs "$out/worker/v2312/lib/v20" "$out/p0/memory/decisions.mjs" --fixed
node --test cloud243/test.mjs cloud2432/tests/tauric32.test.mjs p0/1*/*.test.mjs
node --test upstream/tests/risk.test.mjs integration/p030/*.test.mjs integration/p028/replay.test.mjs integration/p029/bank.test.mjs integration/p029/prices.test.mjs integration/p029/recovery.test.mjs
