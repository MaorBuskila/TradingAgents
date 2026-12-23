"""Verify a private bridge run and export receipts without prompts or draft proposals."""
import argparse
from collections import Counter
from hashlib import sha256
import json
from pathlib import Path
import re

ROLES = ("market", "news", "social", "fundamentals", "bull", "bear", "research_manager",
         "trader", "aggressive", "conservative", "neutral", "portfolio_manager")


def require(value, reason):
    if not value:
        raise ValueError(reason)


def read(path):
    return json.loads(path.read_text(encoding="utf-8"))


def audit(log, queue, workers, card):
    """Worker identity is attested by the host. Files bind responses to the run and role."""
    rid = log["id"]
    require(re.fullmatch("[a-f0-9]{32}", rid), "Invalid run ID")
    require(set(workers) == set(ROLES) and len(set(workers.values())) == len(ROLES)
            and all(isinstance(v, str) and v.strip() for v in workers.values()), "Distinct workers required")
    request = log["requested"]
    require(request["llm_provider"] == "chatgpt-workspace" and
            request["quick_think_llm"] == request["deep_think_llm"] == "delegated", "Wrong transport")
    require(log["input_summary"]["quality"] == card and card["schema"] == "tradingagents.dq.v22.8"
            and card["day"] == log["cutoff"] and card["symbol"] == log["ticker"], "Wrong review")
    require(log["decision"] == "Wait" and "quality_review_only" in log["wait_reasons"]
            and log["state"]["final_trade_decision"].startswith("Rating: Wait\n"), "Missing research guard")
    require((card["gate"] == "wait") == ("quality_checks_unresolved" in log["wait_reasons"]),
            "Quality decision mismatch")
    entries = log["evidence"]
    require(all(x["vendor"] == "dq_v228" and x["cutoff"] == card["day"] for x in entries.values()),
            "Mixed vendors or session")
    usable = {k for k, v in entries.items() if v["status"] == "ok" and v.get("result")}
    receipts, seen, count = [], set(), Counter()
    root = queue / rid
    for path in sorted(root.glob("*/*.request.json")):
        packet = read(path)
        role, key = packet["role"], packet["id"]
        require(role in workers and role == path.parent.name and key not in seen
                and path.name == key + ".request.json" and packet["run"] == rid, "Bad request binding")
        require(packet["day"] == card["day"] and packet["symbol"] == card["symbol"]
                and "Data quality v22.8" in json.dumps(packet["messages"]), "Wrong prompt context")
        seen.add(key)
        reply = path.with_name(key + ".reply.json")
        response = read(reply)
        require(all(response[k] == packet[k] for k in ("id", "role", "run"))
                and response["response"], "Bad reply binding")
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
                and cited <= set(entry["visible"]) & set(entry["usable"]) & usable, "Invalid evidence scope")
        roles.append(dict(role=role, worker=workers[role], cited=sorted(cited), exchanges=count[role], issues=[]))
    require(Counter(r["role"] for r in roles) == Counter(ROLES), "Incomplete twelve-role audit")
    tools = {ref: {k: item[k] for k in ("tool", "args", "status", "requested_at")}
             for ref, item in entries.items()}
    return dict(id=rid, ticker=log["ticker"], day=log["cutoff"], started_at=log["started_at"],
                completed_at=log["completed_at"], decision=log["decision"], reasons=log["wait_reasons"],
                role_count=len(roles), exchanges=len(receipts), calls=len(entries), usable=len(usable),
                tools=tools, roles=roles, receipts=receipts,
                scope="Host-attested workers. Checked request bindings and citation scope. No trade.")


def main():
    p = argparse.ArgumentParser(description=__doc__)
    for name in ("log", "queue", "workers", "card"):
        p.add_argument(name, type=Path)
    args = p.parse_args()
    print(json.dumps(audit(read(args.log), args.queue, read(args.workers), read(args.card)), indent=2))


if __name__ == "__main__":
    main()
