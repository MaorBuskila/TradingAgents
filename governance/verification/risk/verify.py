"""Run with python3 verify.py /path/to/INT-029. No provider, install or build."""
import hashlib
import os
from pathlib import Path
import subprocess
import sys
import tempfile

FILES = {
    "upstream/src/compute/risk.ts": "0dbe532bd8c6d39fcace87ea16abebcfa72b92a9",
    "upstream/src/compute/correlation.ts": "02fa755ce5d648547880e967338963bdce5aea3b",
    "upstream/src/compute/series.ts": "e3ac48b2d3d9b64cb752e4c8323fb9d8806d4037",
    "integration/p026/returns.patch": "c6398e70692f39704acd7d6ddcf0297aef9d2d1f",
    "integration/p027/pr1810.patch": "89c0394bb99555c7729dc0107aade46f7c327d2e",
}


def verify(root):
    with tempfile.TemporaryDirectory(dir=Path(__file__).resolve().parent) as folder:
        work = Path(folder)
        for name, digest in FILES.items():
            content = (root / name).read_bytes()
            if hashlib.sha1(b"blob %d\0" % len(content) + content).hexdigest() != digest:
                raise ValueError("input mismatch " + name)
            if name.endswith(".patch"):
                subprocess.run(["git", "apply", "--no-index", "--include=src/compute/*"],
                               input=content, cwd=work, check=True,
                               env={**os.environ, "GIT_CEILING_DIRECTORIES": str(work.parent)})
            else:
                destination = work / name.removeprefix("upstream/")
                destination.parent.mkdir(parents=True, exist_ok=True)
                destination.write_bytes(content)
        for source in (work / "src/compute").glob("*.ts"):
            # Resolve the TS source import directly using Node 24 type stripping.
            source.write_text(source.read_text().replace('"./series.js"', '"./series.ts"'))
        (work / "package.json").write_text('{"type":"module"}')
        subprocess.run(["node", "--input-type=module"], cwd=work, check=True,
                       input=Path(__file__).with_name("probe.mjs").read_bytes())


if __name__ == "__main__":
    verify(Path(sys.argv[1]))
