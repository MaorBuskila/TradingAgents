#!/bin/sh
# Run from repo root. All generated state stays inside the private build.
set -eu
out=${1:?INT-030 output directory}
: "${LAB_ROOT:?verified 245 checkout containing 244 and governance/contract required}"
: "${CAPTURES:?private directory with 244.json and 245.json read snapshots}"
test -f "$out/upstream/dist/engine/factory.js"
cp -R integration/p031 "$out/integration/"
python3 - "$LAB_ROOT" "$CAPTURES" "$out" <<'PY'
import hashlib,json,sys
from pathlib import Path
root,private,out=map(Path,sys.argv[1:])
for name,digest in json.loads(Path('integration/p031/labs.json').read_text()).items():
    path=Path(name)
    if path.is_absolute() or '..' in path.parts: raise ValueError(name)
    body=(root/path).read_bytes()
    if hashlib.sha1(b'blob %d\0'%len(body)+body).hexdigest()!=digest: raise ValueError(name)
    (out/path).parent.mkdir(parents=True,exist_ok=True)
    (out/path).write_bytes(body)
for n in ['244','245']:
    snapshot=json.loads((private/(n+'.json')).read_text())
    if snapshot['run']!='nvda'+n+'-dec24' or snapshot['status']!='completed':raise ValueError(n)
    data=snapshot['input']
    if data['symbol']!='NVDA':raise ValueError('symbol')
    if n=='245':
        data['history50']=[dict(day=d,close=c) for d,c in data['history50']]
        if len(data['history50'])!=50:raise ValueError('window')
    path=out/('cloud'+n)/('input.json' if n=='244' else 'private/input.json')
    path.parent.mkdir(parents=True,exist_ok=True)
    path.write_text(json.dumps(data))
PY
cd "$out"
# Resolve lab transports against the same compiled candidate.
echo 'export * from "../../cloud243/engine243.mjs"' > cloud244/engine/advance.mjs
sed 's|\./upstream/src/|../../upstream/dist/|g' cloud245/engine/transport.mjs > cloud245/engine/advance.mjs
node --test cloud24?/engine/smoke.test.mjs cloud24?/test-worker.mjs cloud24?/test-contract.mjs
node integration/p031/system.mjs
python3 -B governance/contract/test_contract.py
for f in replay244.json replay245.json; do
  python3 -B governance/contract/validate.py "$f"
  python3 -B governance/contract/validate.py "$f" "$f"
done
