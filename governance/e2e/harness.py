"""Synthetic adapters only. No model, browser, live account or network."""
import json
import sqlite3
from contextlib import closing
from copy import deepcopy
from pathlib import Path

from governance.contract.validate import validate, utc
from governance.cost.ledger import Ledger

FIXTURE = Path(__file__).parents[1] / "contract" / "example.json"
SCENARIOS = {"simple", "complex", "missing", "stale", "nonfinal", "quiet", "revised"}


def _journal(root):
    db = sqlite3.connect(Path(root) / "journal.sqlite")
    db.execute("""CREATE TABLE IF NOT EXISTS snapshots (
        decision_id TEXT, revision INTEGER, body TEXT NOT NULL,
        PRIMARY KEY(decision_id, revision))""")
    return db


def _latest(db, decision_id):
    row = db.execute("SELECT body FROM snapshots WHERE decision_id=? "
                     "ORDER BY revision DESC LIMIT 1", (decision_id,)).fetchone()
    return json.loads(row[0]) if row else None


def deliver(root, snapshot):
    """Serialize append and compare against the last committed revision."""
    with closing(_journal(root)) as db, db:
        db.execute("BEGIN IMMEDIATE")
        old = _latest(db, snapshot["decision_id"])
        if validate(snapshot, old) == "duplicate":
            return False
        rev = snapshot["resume"]["revision"]
        if old is None and rev != 1:
            raise ValueError("first revision must be 1")
        db.execute("INSERT INTO snapshots VALUES (?,?,?)",
                   (snapshot["decision_id"], rev, json.dumps(snapshot, allow_nan=False)))
        return True


def read_ui(root, decision_id):
    with closing(_journal(root)) as db:
        item = _latest(db, decision_id)
    if item is None:
        return None
    validate(item)
    if item["decision_id"] != decision_id:
        raise ValueError("wrong decision")
    return {k: item[k] for k in ("decision_id", "symbol", "as_of", "price", "status",
                                 "routing", "decision", "evidence", "usage", "trading_approved")}


def _mock(scenario, tool, calls):
    calls.append(tool)
    sample = json.loads(FIXTURE.read_text())
    if tool == "daily_close":
        if scenario == "missing":
            return {"price": None}, 1, 0
        price = sample["evidence"][0]
        if scenario != "stale":
            price.update(freshness="fresh", period_end="2026-12-24",
                         uri="https://example.invalid/DEMO/2026-12-24",
                         published_at="2026-12-24T21:01:00Z", retrieved_at="2026-12-24T21:02:00Z")
        return {"price": price, "final": scenario != "nonfinal"}, 1, 0
    filing = sample["evidence"][1]
    versions = [filing]
    if scenario == "revised":
        amendment = dict(filing, id="e3", published_at="2026-12-25T15:00:00Z",
                         retrieved_at="2026-12-25T16:00:00Z", summary="Later correction.",
                         uri=filing["uri"] + "-amended")
        versions.append(amendment)
    return {"versions": versions}, 1, 0


def run(root, scenario, calls, interrupt=False):
    """Replay one immutable scenario. Counters are simulated units."""
    if scenario not in SCENARIOS:
        raise ValueError("unknown scenario")
    if scenario == "quiet":
        return None
    sample = json.loads(FIXTURE.read_text())
    item = deepcopy(sample)
    run_id = "demo-" + scenario
    decision_id = run_id + "-decision"
    item.update(run_id=run_id, input_id=run_id + "-input", decision_id=decision_id,
                evidence=[], routing=[], decision=dict(summary="", limitations=[], evidence_ids=[]))
    ledger = Ledger(Path(root) / "cost.sqlite", run_id, data_limit=5, request_limit=3)
    with closing(_journal(root)) as db:
        prior = _latest(db, decision_id)
    if prior:
        validate(prior)
        if prior["run_id"] != run_id or prior["input_id"] != item["input_id"]:
            raise ValueError("wrong input")
        if prior["status"] != "partial":
            return read_ui(root, decision_id)
        item = prior

    def invoke(index):
        step = deepcopy(sample["routing"][index])
        key = run_id + "-" + step["id"]
        payload = dict(input_id=item["input_id"], tool=step["name"], args=step["arguments"])
        result = ledger.execute(key, payload, 1, lambda: _mock(scenario, step["name"], calls))
        if index == 1 and interrupt:
            raise InterruptedError("after provider commit, before journal append")
        item["routing"].append(step)
        item["resume"] = dict(revision=index + 1, checkpoint_id=key, idempotency_key=key)
        usage = ledger.usage()
        if usage["pending"] or usage["quarantined"] or usage["unknown"]:
            raise ValueError("unsettled usage")
        item["usage"] = {k: usage[k] for k in ("requests", "ai_credits", "data_credits")}
        item["usage"]["elapsed_ms"] = 10 * (index + 1)
        return result

    if not prior:
        data = invoke(0)
        price = data["price"]
        if price is None:
            item["price"].update(basis="unavailable", final=False, as_of=item["as_of"])
            item["routing"][0]["evidence_ids"] = []
            issue = "Missing price."
        else:
            item["price"]["final"] = data["final"]
            item["price"]["as_of"] = price["period_end"] + "T21:00:00Z"
            item["evidence"].append(price)
            item["decision"]["evidence_ids"].append(price["id"])
            issue = ("Stale price." if price["freshness"] != "fresh" else
                     "Provisional bar." if not data["final"] else None)
        if issue:
            item.update(status="blocked")
            item["decision"].update(summary="No current conclusion.", limitations=[issue])
        elif scenario in {"complex", "revised"}:
            item.update(status="partial")
            item["decision"].update(summary="Awaiting filing.", limitations=["Holdings pending."])
        else:
            item["decision"].update(summary=price["summary"])
        deliver(root, item)
    if item["status"] == "partial":
        versions = invoke(1)["versions"]
        filing = max((v for v in versions if utc(v["published_at"]) <= utc(v["retrieved_at"]) <= utc(item["as_of"])),
                     key=lambda v: utc(v["published_at"]))
        item["routing"][-1]["evidence_ids"] = [filing["id"]]
        item["evidence"].append(filing)
        item["decision"]["evidence_ids"].append(filing["id"])
        item["decision"].update(summary=sample["decision"]["summary"],
                                limitations=["Current holdings unknown."])
        item["status"] = "completed"
        deliver(root, item)
    return read_ui(root, decision_id)
