"""Offline unit checks using only small synthetic graph inputs and test packets."""
import json
import sys

import pytest

from scripts.audit_v23 import audit, ROLES
from test_dq_review import packet
from test_review_v228 import close_packet
from tradingagents.dataflows import dq_v23 as v, dq_panel_market as market
from tradingagents.graph import verify_run

SID = "b"*64
DAY = "2025-07-03"
MARKER = f"v23 snapshot {SID} | retrospective only | Wait"


@pytest.fixture
def frames(close_packet, monkeypatch):
    m = close_packet["market"]
    m["history_crosscheck"] = market.crosscheck(m["series"][market.SA], {})
    m["attempts"] = [dict(source=k, url=url, fetched_at=m["captured_at"],
                          sha256="0"*64, sessions=370) for k, url in market.sources("NVDA")]
    later = "2025-07-03T20:03:00+00:00"
    bars = [dict(b, fetched_at=later, close=101.5, volume=789) for b in m["bars"]]
    row = dict(primary=bars[0], observations=bars, status="matched")
    snap = dict(rows={"NVDA": row}, cutoff=later)
    monkeypatch.setattr(v, "_load", lambda *a: (close_packet, snap, "1"*64))
    return close_packet, row


def test_graph_binding(frames, tmp_path):
    inputs = v.SnapshotInputs(None, tmp_path, None, SID, "NVDA", DAY)
    assert inputs.trace["role_snapshots"] == dict.fromkeys(ROLES, SID)
    assert inputs.trace["graph_cutoff"] != inputs.trace["collection_cutoff"]
    assert inputs.trace["quality"]["gate"] == "wait" and "v23_retrospective_only" in inputs.wait_reasons
    assert MARKER in inputs.quality_note
    assert len(inputs.frame) == 371 and inputs.frame.iloc[-1].Volume == 789
    assert MARKER in inputs.tool("get_stock_data", "NVDA", DAY, DAY)
    for key, value in inputs.trace["indicators"].items():
        assert str(value) in inputs.tool("get_indicators", "NVDA", key, DAY, 10)
    assert inputs.tool("get_indicators", "MSFT", "macd", DAY, 5).startswith("Unavailable")
    assert inputs.tool("get_stock_data", "NVDA", DAY, "2025-07-04").startswith("Unavailable")


@pytest.mark.parametrize("failure", ["missing", "symbol", "older", "wrongday", "news", "cutoff"])
def test_no_substitution(frames, tmp_path, failure):
    bundle, row = frames
    if failure == "missing":
        row["primary"] = None
    elif failure == "symbol":
        row["primary"]["symbol"] = "AAPL"
    elif failure == "older":
        row["primary"]["fetched_at"] = "2025-07-03T16:59:00Z"
    elif failure == "wrongday":
        row["primary"]["date"] = "2025-07-02"
    elif failure == "news":
        bundle["media"]["news"]["items"][0]["published_at"] = "2025-07-03T17:01:00Z"
    else:
        bundle["market"]["series"][market.SA].pop()
    with pytest.raises(ValueError):
        v.SnapshotInputs(None, tmp_path, None, SID, "NVDA", DAY)


@pytest.mark.parametrize("missing", ["--v23-db", "--v23-snapshot", "--panel-inputs", "--chat-queue"])
def test_require_cli_bundle(monkeypatch, missing):
    args = ["verify_run", "NVDA"]
    for flag in ("--v23-db", "--v23-snapshot", "--panel-inputs", "--chat-queue"):
        if flag != missing:
            args.extend([flag, "sample"])
    monkeypatch.setattr(sys, "argv", args)
    with pytest.raises(SystemExit) as e:
        verify_run.main()
    assert e.value.code == 2


def test_verify_archive_provenance(tmp_path, monkeypatch):
    monkeypatch.setattr(v, "read_snapshot", lambda *a: dict(mode="archive", day=DAY, trading_approved=False))
    panel = tmp_path / "baseline" / "work28" / "cards" / "NVDA" / DAY / "inputs.json"
    panel.parent.mkdir(parents=True)
    panel.write_text("{}")
    (tmp_path / "SHA256SUMS").write_text("invalid")
    with pytest.raises(ValueError, match="manifest"):
        v._load(panel, None, SID, "NVDA", DAY)


@pytest.mark.parametrize("bad", [None, "citation", "response", "worker", "decision", "snapshot", "scope"])
def test_audit_synthetic_bridge(tmp_path, bad):
    rid = "c"*32
    workers = {k: f"test-{k}" for k in ROLES}
    refs = ["E1"]
    card = dict(day=DAY, symbol="NVDA", schema="tradingagents.dq.v23", snapshot_id=SID, gate="wait")
    summary = dict(quality=card, snapshot_id=SID, role_snapshots=dict.fromkeys(ROLES, SID),
                   trade_authorized=False, backtest_eligible=False, retrospective_only=True)
    log = dict(id=rid, input_summary=summary, cutoff=DAY, ticker="NVDA",
               requested=dict(llm_provider="chatgpt-workspace", quick_think_llm="delegated",
                              deep_think_llm="delegated"), decision="Wait",
               wait_reasons=["quality_review_only", "quality_checks_unresolved", "v23_retrospective_only"],
               started_at=DAY, completed_at=DAY, state=dict(final_trade_decision="Rating: Wait\nreview"),
               evidence=dict(E1=dict(tool="get_stock_data", args=["NVDA", DAY, DAY], requested_at=DAY,
                                     vendor="dq_v23", cutoff=DAY, status="ok", result=MARKER)), role_audit=[])
    for n, name in enumerate(ROLES):
        key = f"{n:032x}"
        dest = tmp_path / rid / name
        dest.mkdir(parents=True)
        info = dict(run=rid, role=name, id=key)
        req = dict(info, messages=[MARKER, "[E1]"], day=DAY, symbol="NVDA")
        reply = dict(info, response="[E1]")
        if n == 0 and bad == "citation":
            req["messages"] = [MARKER]
        if n == 0 and bad == "response":
            reply["run"] = "wrong"
        (dest / f"{key}.request.json").write_text(json.dumps(req))
        (dest / f"{key}.reply.json").write_text(json.dumps(reply))
        log["role_audit"].append(dict(role=name, visible=refs, usable=refs, cited=refs, reasons=[], unsupported=[]))
    if bad == "worker":
        workers["market"] = workers["news"]
    if bad == "decision":
        log["decision"] = "Buy"
    if bad == "snapshot":
        summary["snapshot_id"] = "0"*64
    if bad == "scope":
        log["evidence"]["E1"]["status"] = "blocked"
    if bad:
        with pytest.raises(ValueError):
            audit(log, tmp_path, workers, SID)
    else:
        out = audit(log, tmp_path, workers, SID)
        assert out["role_count"] == out["exchanges"] == len(out["receipts"]) == 12
        assert all(len(r["reply_sha256"]) == 64 for r in out["receipts"])
