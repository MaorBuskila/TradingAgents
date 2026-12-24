"""Validate v23 research replay receipts without exporting private model prompts."""
import argparse
from collections import Counter, defaultdict
from hashlib import sha256
import json
from pathlib import Path
import re

from scripts.audit_v228 import ROLES, read, require


def audit(log, queue, workers, snapshot_id):
    """Check the attested bridge route against the pinned snapshot and actual exchanges."""
    require(re.fullmatch("[a-f0-9]{64}", snapshot_id), "Invalid snapshot ID")
    summary = log["input_summary"]
    card = summary["quality"]
    require(summary["snapshot_id"] == card["snapshot_id"] == snapshot_id
            and summary["role_snapshots"] == dict.fromkeys(ROLES, snapshot_id)
            and summary["trade_authorized"] is False and summary["backtest_eligible"] is False
            and summary["retrospective_only"] is True and card["gate"] == "wait",
            "Missing snapshot guards")
    marker = f"v23 snapshot {snapshot_id} | retrospective only | Wait"
    refs = re.compile(r"\[(E[0-9]+)\]")
    visible, replies = defaultdict(set), defaultdict(set)
    rid = log["id"]
    require(re.fullmatch("[a-f0-9]{32}", rid), "Invalid run ID")
    require(set(workers) == set(ROLES) and len(set(workers.values())) == len(ROLES)
            and all(isinstance(v, str) and v.strip() for v in workers.values()), "Distinct workers required")
    request = log["requested"]
    require(request["llm_provider"] == "chatgpt-workspace" and
            request["quick_think_llm"] == request["deep_think_llm"] == "delegated", "Wrong transport")
    require(card["schema"] == "tradingagents.dq.v23"
            and card["day"] == log["cutoff"] and card["symbol"] == log["ticker"], "Wrong review")
    require(log["decision"] == "Wait" and "v23_retrospective_only" in log["wait_reasons"]
            and "quality_review_only" in log["wait_reasons"]
            and log["state"]["final_trade_decision"].startswith("Rating: Wait\n"), "Missing research guard")
    require((card["gate"] == "wait") == ("quality_checks_unresolved" in log["wait_reasons"]),
            "Quality decision mismatch")
    entries = log["evidence"]
    require(all(x["vendor"] == "dq_v23" and x["cutoff"] == card["day"] for x in entries.values()),
            "Mixed vendors or session")
    usable = {k for k, v in entries.items() if v["status"] == "ok" and v.get("result")}
    receipts, seen, count = [], set(), Counter()
    root = queue / rid
    for path in sorted(root.glob("*/*.request.json")):
        packet = read(path)
        role, key = packet["role"], packet["id"]
        require(re.fullmatch("[a-f0-9]{32}", key) and role in workers and role == path.parent.name and key not in seen
                and path.name == key + ".request.json" and packet["run"] == rid, "Bad request binding")
        require(packet["day"] == card["day"] and packet["symbol"] == card["symbol"]
                and marker in json.dumps(packet["messages"]), "Wrong prompt context")
        seen.add(key)
        reply = path.with_name(key + ".reply.json")
        response = read(reply)
        require(all(response[k] == packet[k] for k in ("id", "role", "run"))
                and response["response"], "Bad reply binding")
        visible[role].update(refs.findall(json.dumps(packet["messages"])))
        replies[role].update(refs.findall(json.dumps(response["response"])))
        count[role] += 1
        receipts.append(dict(role=role, id=key, request_sha256=sha256(path.read_bytes()).hexdigest(),
                             reply_sha256=sha256(reply.read_bytes()).hexdigest()))
    require(len(receipts) == len(list(root.glob("*/*.reply.json"))) and set(count) == set(ROLES),
            "Orphan reply or missing worker")
    roles = []
    for entry in log["role_audit"]:
        role = entry["role"].lower().replace(" ", "_")
        cited = set(entry["cited"])
        require(not entry["reasons"] and not entry["unsupported"] and cited
                and role in workers and cited <= visible[role] & replies[role]
                and cited <= set(entry["visible"]) & set(entry["usable"]) & usable, "Invalid evidence scope")
        if role == "market":
            require(any(entries[k]["tool"] == "get_stock_data" and len(entries[k]["args"]) >= 3
                        and entries[k]["args"][0] == card["symbol"] and entries[k]["args"][2] == card["day"]
                        and marker in entries[k]["result"] for k in cited), "Missing snapshot price")
        roles.append(dict(role=role, snapshot_id=snapshot_id, worker=workers[role], cited=sorted(cited), exchanges=count[role], issues=[]))
    require(Counter(r["role"] for r in roles) == Counter(ROLES), "Incomplete twelve-role audit")
    tools = {ref: {k: item[k] for k in ("tool", "args", "status", "requested_at")}
             for ref, item in entries.items()}
    return dict(id=rid, snapshot_id=snapshot_id, ticker=log["ticker"], day=log["cutoff"], started_at=log["started_at"],
                completed_at=log["completed_at"], decision=log["decision"], reasons=log["wait_reasons"],
                role_count=len(roles), exchanges=len(receipts), calls=len(entries), usable=len(usable),
                tools=tools, roles=roles, receipts=receipts,
                scope="Host-attested workers. Checked request bindings and citation scope. No trade.")


def main():
    p = argparse.ArgumentParser(description=__doc__)
    for name in ("log", "queue", "workers"):
        p.add_argument(name, type=Path)
    p.add_argument("snapshot_id")
    args = p.parse_args()
    print(json.dumps(audit(read(args.log), args.queue, read(args.workers), args.snapshot_id), indent=2))


if __name__ == "__main__":
    main()
