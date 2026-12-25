"""Import one frozen cloud243 MCP snapshot. No transport or execution."""
import hashlib
import json
import re

from governance.contract.validate import require, utc, validate
from governance.e2e.harness import deliver, read_ui

REPO = "https://github.com/MaorBuskila/TradingAgents/blob/"
ARCHIVE = REPO + "55eb7e7d5604dd657ca73bf4ec11eddaeb8bd6fb/cloud243/result.json"
CAPTURE = REPO + "ops/gov-003-004-validation/governance/bridge/capture.json"
SOURCES = {"auto243a": ARCHIVE, "restore243z": ARCHIVE, "gov34eb3a": CAPTURE}


def digest(data):
    canonical = json.dumps(data, sort_keys=True, allow_nan=False, separators=(",", ":"))
    return hashlib.sha256(canonical.encode()).hexdigest()


def project(view, observed_at, usage):
    """Use computed event publication times, never infer market timestamps."""
    run, data, history = view["run"], view["input"], view["history"]
    require(run in SOURCES, "unregistered capture")
    require(data["gate"] == "Wait" and data["symbol"] == "NVDA", "unsupported gate or symbol")
    require(view["revision"] == view["turns"] == len(history), "incomplete history")
    days = [bar["day"] for bar in data["bars"]]
    require(days and days == sorted(set(days)), "invalid bar order")
    require(all(b["symbol"] == data["symbol"] for b in data["bars"]), "mixed symbols")
    require(days[-1] <= observed_at[:10], "future input")
    decision_id = "cloud243-" + run
    checkpoint = decision_id + "-rev" + str(view["revision"])
    limitations = list(data["limitations"]) + list(data["waitReasons"])
    limitations.extend([
        f'{data["source"]} {data["basis"]} through {days[-1]}, priceId={data["priceId"]}.',
        "Bar timestamp and finality unverified. Price cutoff denotes the attempted lookup.",
        "Evidence dates describe derived computations. Underlying market publication times unknown.",
        "Wait was required. Routing reasons unavailable. No independent verification.",
    ])
    routes, evidence, citations = [], [], []
    final, previous = None, None
    for i, turn in enumerate(history, 1):
        choice, answer, created = turn["choice"], turn["answer"], turn["created"]
        event_time = utc(created)
        require(event_time <= utc(observed_at) and (previous is None or previous <= event_time),
                "invalid event order or observation cutoff")
        previous = event_time
        if "text" in choice:
            require(i == len(history) and choice["text"] == answer, "invalid final response")
            final = answer
            citations = list(dict.fromkeys(re.findall(r"\[(e\d+)\]", answer)))
            continue
        name = choice["name"]
        require(name in ("calc", "returns_risk") and name in view["options"], "unknown tool")
        match = re.match(r"^\[(e\d+)\]\s+(\w+)\b", answer)
        require(match and match[2] == name and "source: computed" in answer, "invalid tool event")
        eid = match[1]
        evidence.append(dict(id=eid, kind="computed", source="cloud243 " + name,
                             uri=SOURCES[run] + "#" + checkpoint + "-" + eid,
                             period_end=days[-1], published_at=created, retrieved_at=observed_at,
                             freshness="unknown", summary=answer))
        routes.append(dict(id=checkpoint + "-turn" + str(i), kind="tool", name=name,
                           arguments={"args_sha256": digest(choice["args"]), "turn": i},
                           reason="Host selection recorded without a reason.", evidence_ids=[eid]))
    require(view["evidence"] == len(evidence), "evidence count mismatch")
    require((view["status"] == "completed") == (final is not None), "inconsistent status")
    if not final:
        limitations.append("No final response in capture.")
    if None in usage.values():
        limitations.append("Some usage measurements unavailable.")
    item = dict(schema_version="v24.1", run_id=decision_id, decision_id=decision_id,
                input_id=digest(dict(input=data, objective=view["objective"], options=view["options"])),
                symbol=data["symbol"], as_of=observed_at, status="partial", trading_approved=False,
                price=dict(basis="unavailable", final=False, as_of=observed_at, currency=data["currency"]),
                evidence=evidence, routing=routes, usage=dict(usage),
                decision=dict(summary=final or "No final response recorded.",
                              evidence_ids=citations, limitations=limitations),
                resume=dict(revision=1, checkpoint_id=checkpoint, idempotency_key=checkpoint))
    validate(item)
    return item


def import_view(root, view, observed_at, usage):
    item = project(view, observed_at, usage)
    inserted = deliver(root, item)
    return item, inserted, read_ui(root, item["decision_id"])
