"""Validate the registry and optionally compare with gh pr list --state open --limit 1000 --repo TauricResearch/TradingAgents --json number,headRefOid,updatedAt."""
import json, sys, re
from pathlib import Path
from collections import Counter

def check(ok, msg):
    if not ok:
        raise ValueError(msg)

data = json.loads(Path(__file__).with_name("pr-registry.json").read_text(encoding="utf-8"))
rows = data["rows"]
idx = {r["number"]: r for r in rows}
check(len(idx) == len(rows), "duplicate PR")
active = {n:r for n,r in idx.items() if r["state"] == "open"}
check(len(active) == data["open_count"], "open count")
for n,r in idx.items():
    check(r["url"] == f'https://github.com/{data["upstream"]}/pull/{n}', n)
    check(re.fullmatch("[a-f0-9]{40}", r["head_sha"]), n)
    check(r["priority"] in ("P0","P1","P2","P3","P4","Ignore") and r["reason"].strip(), n)
    check(r["reviewed_sha"] in (None,r["head_sha"]), f"stale review {n}")
    for k in r["related"]:
        check(n != k and n in idx[k]["related"], f"asymmetric {n}/{k}")
if len(sys.argv)>1:
    remote = json.loads(Path(sys.argv[1]).read_text(encoding="utf-8"))
    live = {r["number"]:r for r in remote}
    check(len(live)==len(remote),"duplicate remote PR")
    changed = [n for n in active.keys() & live.keys() if active[n]["head_sha"] != live[n]["headRefOid"] or active[n]["updated_at"] != live[n]["updatedAt"]]
    check(active.keys()==live.keys() and not changed, f"new {live.keys()-active.keys()}, missing {active.keys()-live.keys()}, changed {changed}")
print(len(active), Counter(r["priority"] for r in active.values()))
