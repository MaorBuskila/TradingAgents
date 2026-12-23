"""Create a private audit trail with graph prompts and responses. Exclude credentials and caches."""
from datetime import datetime
import base64
import hashlib
import json
from pathlib import Path
import zlib
from audit_nvda import audit, ROLES
from check_nvda_session import check


def read(path):
    return json.loads(Path(path).read_text(encoding="utf-8"))


def pack():
    root = Path.cwd()
    summary = audit(root)
    pre = read("preflight.json")
    before = datetime.fromisoformat(pre["checked_at"])
    if check(read("live.json"), read("snapshot.json"), summary["session"], before) != pre:
        raise ValueError("Preflight changed")
    v = read("verified.json")
    if before > datetime.fromisoformat(v["started"]) or v["sources"]["rows"] != pre["total_rows"]:
        raise ValueError("Preflight time or row count mismatch")
    if summary != read("audit.json"):
        raise ValueError("Audit changed")
    roster = read("workers.json")
    if (set(roster) != ROLES or any(not isinstance(v, str) or not v.strip() for v in roster.values())
            or len(set(roster.values())) != len(ROLES)):
        raise ValueError("Expected 12 distinct host-reported worker IDs")
    files = [Path(name + ".json") for name in
             ("workers", "live", "preflight", "verified", "audit", "sources")]
    files.extend(Path("NVDA").glob("*/*.json"))
    files.extend(Path("queue").glob("*/*/*.json"))
    body = json.dumps({str(p): read(p) for p in sorted(files)}, ensure_ascii=False,
                      separators=(",", ":")).encode()
    data = dict(version="22.3.15", summary=summary, preflight=pre, workers=roster,
                runtime_sha256=hashlib.sha256(Path("kit.json").read_bytes()).hexdigest(),
                payload_sha256=hashlib.sha256(body).hexdigest(), format="base64+zlib+utf8-json",
                payload=base64.b64encode(zlib.compress(body, 9)).decode())
    name = f"NVDA-v22.3.15-{summary['session']}-{summary['run'][:8]}.json"
    with Path(name).open("x", encoding="utf-8") as handle:
        json.dump(data, handle, indent=1)
        handle.write("\n")
    if zlib.decompress(base64.b64decode(read(name)["payload"])) != body:
        raise ValueError("Archive readback failed")
    print(name)


if __name__ == "__main__":
    pack()
