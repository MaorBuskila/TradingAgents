"""Offline audit of one isolated NVDA run. Does not attest worker identity or claim accuracy."""
import json
from datetime import datetime
from pathlib import Path
import re
import runpy
import sys

BASE = Path(__file__).resolve().parents[1] / "tradingagents"
reconcile = runpy.run_path(str(BASE / "dataflows/price_quality.py"))["reconcile"]
parse_rating = runpy.run_path(str(BASE / "agents/utils/rating.py"))["parse_rating"]
ROLES = set("market news social fundamentals bull bear research_manager trader "
            "aggressive conservative neutral portfolio_manager".split())


def require(ok, message):
    if not ok:
        raise ValueError(message)


def read(path):
    return json.loads(path.read_text(encoding="utf-8"))


def refs(data):
    return set(re.findall(r"\[(E[0-9]+)\]", str(data)))


def audit(root):
    v, src, live = [read(root / name) for name in ("verified.json", "sources.json", "live.json")]
    log, = root.glob("NVDA/*/run_*.json")
    state, = root.glob("NVDA/*/full_states_log_*.json")
    a, s, packet = read(log), read(state), live["packet"]
    day, rid, decision = a["cutoff"], a["id"], a["decision"]
    require(rid == v["run"] and v["logs_match"] is True and a["state"] == s and
            a["input_summary"] == src == v["sources"] and a["price_check"] == src["priceCheck"]
            and a["role_audit"] == v["audit"] and a["optimizer"] == v["optimizer"]
            and a["wait_reasons"] == v["reasons"] and a["started_at"] == v["started"]
            and a["completed_at"] == v["completed"], "logs disagree")
    require(packet["symbol"] == s["company_of_interest"] == a["ticker"] == "NVDA"
            and day == packet["expected"] == s["trade_date"] == live["sessions"][-1]
            and packet["asOf"] == src["asOf"] and not a["replay"], "wrong session or replay")
    require(s["final_trade_decision"] == s["risk_debate_state"]["judge_decision"]
            and parse_rating(s["final_trade_decision"]) == decision == v["decision"], "decision mismatch")
    sessions = live["sessions"]
    checks = {d: reconcile("NVDA", d, live["pages"]) for d in sessions}
    require(sessions == sorted(set(sessions)) and src["sessions"] == checks, "price records disagree")
    missing = [d for d, c in checks.items() if c["verified"] is not True]
    target = checks[day]
    if missing:
        flag = False if any(checks[d]["verified"] is False for d in missing) else None
        target = dict(target, verified=flag, unresolved=missing)
    require(target == a["price_check"], "inconsistent price gate")
    evidence = a["evidence"]
    require({i: [e["tool"], e["status"]] for i, e in evidence.items()} == v["evidence"]
            and all(e["cutoff"] == day for e in evidence.values()), "evidence mismatch")
    ok = {i for i, e in evidence.items() if e["status"] == "ok" and e.get("result")}

    requests = list(root.glob("queue/*/*/*.request.json"))
    replies = {p.with_name(p.name.replace(".request.", ".reply.")) for p in requests}
    require(replies == set(root.glob("queue/*/*/*.reply.json"))
            and len(requests) == v["exchanges"], "unmatched queue")
    answers, ids = {}, set()
    for path in requests:
        q, r = read(path), read(path.with_name(path.name.replace(".request.", ".reply.")))
        role = path.parent.name
        require(path.parent.parent.name == q["run"] == r["run"] == rid and q["symbol"] == "NVDA"
                and role == q["role"] == r["role"] and q["day"] == day
                and q["id"] == r["id"] == path.name.split(".")[0] and q["id"] not in ids,
                "queue identity mismatch")
        ids.add(q["id"])
        out = r["response"]
        if not isinstance(out, list):
            require(role not in answers, "duplicate answer")
            answers[role] = (out, refs(q["messages"]))
    require(set(answers) == ROLES and v["roles"] == sorted(ROLES)
            and sorted(e["role"].lower().replace(" ", "_") for e in a["role_audit"]) == sorted(ROLES),
            "role coverage mismatch")
    problems = list(a["wait_reasons"])
    bad, citations = {}, 0
    for row in a["role_audit"]:
        role = row["role"].lower().replace(" ", "_")
        answer, seen = answers[role]
        cited = refs(answer)
        citations += len(cited)
        require(cited == set(row["cited"]) and set(row["usable"]) == (set(row["visible"]) & ok),
                "citation records disagree for " + role)
        invalid = cited - (seen & set(row["usable"]))
        if invalid or not cited or row["unsupported"] or row["reasons"]:
            bad[role] = sorted(invalid)
            problems.append(role + ":citation")
    pm = answers["portfolio_manager"][0]
    rating = pm["rating"] if isinstance(pm, dict) else parse_rating(pm)
    if decision != "Wait":
        require(decision == rating, "portfolio rating mismatch")
    else:
        problems.append("Wait")
    if missing:
        problems.append("unverified_sessions")
    start, end = (datetime.fromisoformat(v[k]) for k in ("started", "completed"))
    require(end >= start, "negative runtime")
    return dict(status="WITHHELD" if problems else "PASS", passed=not problems, run=rid, session=day,
                as_of=src["asOf"], decision=decision, preliminary_pm=rating, reasons=sorted(set(problems)),
                roles=len(answers), exchanges=len(requests), logs_match=True, citations=citations,
                invalid_citations=bad, evidence_ok=len(ok), evidence_total=len(evidence),
                gaps=sorted(set(evidence) - ok), sessions=len(sessions), unresolved=missing,
                graph_seconds=round((end-start).total_seconds(), 3), cost=None,
                scope="Graph records only. Verify agent identities, scheduling and factual support separately.")


def main():
    try:
        report = audit(Path.cwd())
    except (OSError, ValueError, KeyError, TypeError, IndexError, AttributeError) as exc:
        report = dict(status="INVALID", passed=False, error=str(exc))
    output = json.dumps(report, indent=2)
    Path("audit.json").write_text(output + "\n", encoding="utf-8")
    print(output)
    return {"PASS": 0, "WITHHELD": 2, "INVALID": 1}[report["status"]]


if __name__ == "__main__":
    sys.exit(main())
