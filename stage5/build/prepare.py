"""Verify the same 167 source blobs as INT-030, then stage a private test tree."""
import base64
import hashlib
import json
import pathlib
import shutil
import sys
import tarfile

Path = pathlib.Path
worker, out, cache = map(Path, sys.argv[1:])
manifest = json.loads(Path('integration/p029/sources.json').read_text())
manifest.update({
    'cloud2432/lib/tauric32/audit.mjs': 'facf55327bf05fcae284116a019c82534e07ec22',
    'cloud2432/tests/tauric32.test.mjs': 'd771ff6c87ad2fe96f9502cce618e051ec92ef11'
})
if len(manifest) != 167:
    raise ValueError("Review source manifest before updating")
for name, expected in manifest.items():
    path = Path(name)
    if path.is_absolute() or '..' in path.parts:
        raise ValueError(name)
    data = ((worker if name.startswith('worker/') else Path.cwd()) / path).read_bytes()
    if hashlib.sha1(b'blob %d\0' % len(data) + data).hexdigest() != expected:
        raise ValueError(name)
    (out/path).parent.mkdir(parents=True, exist_ok=True)
    (out/path).write_bytes(data)
for name in ['integration/p029', 'integration/p030']:
    for src in Path(name).glob('*.*'):
        (out/name).mkdir(exist_ok=True)
        shutil.copyfile(src, out/src)
print('Verified 167 inputs. Running a compatibility check only.')

# Local deterministic fixture dependency. Do not install it in the real checkout.
digest = base64.b64decode('gzUt/qt81nXsFGKIFcC3YnfEAx5NkunCfnDlvuBSSFS02bcXu4Lmea0AFIUwbLWxWPx3d9p8S5QoaujKcNQxcQ==')
h = digest.hex()
archive = cache/'_cacache/content-v2/sha512'/h[:2]/h[2:4]/h[4:]
if hashlib.sha512(archive.read_bytes()).digest() != digest:
    raise ValueError("Expected locally cached zod 3.25.76 with v4 entry point")
with tarfile.open(archive, 'r:gz') as package:
    for entry in package:
        if not entry.isfile() or not entry.name.startswith('package/'):
            continue
        path = Path(entry.name[8:])
        if path.is_absolute() or '..' in path.parts:
            raise ValueError(entry.name)
        target = out/'upstream/node_modules/zod'/path
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_bytes(package.extractfile(entry).read())

# Keep the original choices, settlement, analyst and optimizer fixtures.
# Substitute the network-independent direct registry for the engine host.
src = (out/'integration/p027/cases.mjs').read_text()
prefix = src[src.index("import {settle}"):src.index("for(const [id,choice]")]
tail = src[src.index("const bars=dates"):]
registry = Path('stage5/build/registry.inc').read_text()
(out/'integration/p027/direct.mjs').write_text(prefix + registry + tail)
