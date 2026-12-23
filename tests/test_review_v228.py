"""Offline graph, review and independent audit checks."""
from copy import deepcopy
import json

import pytest

from api.quality import snapshot
from scripts.audit_v228 import ROLES, audit
from tradingagents.dataflows import dq_v228, dq_panel_market
from tradingagents.dataflows.dq_market import instant
from tradingagents.dataflows.dq_media import NAMES, EXCHANGES
from test_dq_review import packet


@pytest.fixture
def close_packet(packet):
    for key in ("market", "sec", "media"):
        packet[key]["as_of"] = packet["market"]["close_at"]
    media = packet["media"]
    media["macro"] = dict(status="verified", independent_sources=2, issues=[], items=[
        dict(title="Old", published_at="2025-06-27T15:01:00Z"),
        dict(title="New", published_at="2025-07-03T17:00:00Z")])
    media["news"]["items"] = [dict(title="News", publisher="Example", url="https://example.org",
                                   published_at="2025-07-03T16:00:00Z")]
    return packet


def test_frozen_universe():
    assert len(dq_panel_market.SYMBOLS) == len(set(dq_panel_market.SYMBOLS)) == 50
    assert set(dq_panel_market.SYMBOLS) == set(NAMES) == set(EXCHANGES)
    assert {s for s, e in EXCHANGES.items() if e == "NASDAQ"} == dq_panel_market.NASDAQ


def test_review_only_does_not_trade(close_packet):
    review = dq_v228.evaluate(close_packet)
    assert review["card"]["gate"] == "research_only"
    assert review["card"]["quality"] == "warning"
    assert review["card"]["blockers"] == []
    assert not review["trade_authorized"] and not review["backtest_eligible"]


@pytest.mark.parametrize("failure", ["price", "sec", "news", "actions", "history"])
def test_do_not_substitute_noncritical_scores(close_packet, failure):
    m = close_packet["market"]
    if failure == "price":
        m["bars"][0]["low"] -= 1.2
    elif failure == "sec":
        close_packet["sec"]["status"] = "conflict"
    elif failure == "news":
        close_packet["media"]["news"]["status"] = "blocked"
    elif failure == "actions":
        m["events"] = None
    else:
        m["series"]["Yahoo Finance"][0]["close"] += .02
    card = dq_v228.evaluate(close_packet)["card"]
    assert failure in card["blockers"]
    assert card["quality"] == "blocked" and card["gate"] == "wait"


def test_different_close_or_future_macro(close_packet, tmp_path):
    bad = deepcopy(close_packet)
    bad["media"]["macro"]["items"][0]["published_at"] = "2025-07-03T17:00:01Z"
    with pytest.raises(ValueError, match="Future macro"):
        dq_v228.evaluate(bad)
    bad["market"]["as_of"] = "2025-07-03T19:00:00Z"
    with pytest.raises(ValueError, match="exact session-close"):
        dq_v228.PanelInputs(bad, tmp_path)


def test_published_social_labels_and_macro_window(close_packet, tmp_path):
    media = close_packet["media"]
    media["social"]["items"] = [
        dict(published_at="2025-07-03T16:00:00Z", source=source, stance="bullish",
             id=source+str(i), author_id=str(i), age_hours=1)
        for source in ("stocktwits", "tradingview") for i in range(5)]
    q = dq_v228.PanelInputs(close_packet, tmp_path)
    assert q.vendor == "dq_v228" and "v22.8" in q.quality_note
    assert "quality_review_only" in q.wait_reasons
    assert q.tool("get_global_news", "2025-07-02", 1, 5).startswith("Unavailable")
    data = json.loads(q.tool("get_global_news", q.day, 1, 5))
    assert [x["title"] for x in data["macro"]] == ["New"]
    short = json.loads(q.tool("get_news", "NVDA", q.day, q.day))
    assert "platform_labels" not in short
    full = json.loads(q.tool("get_news", "NVDA", "2025-07-02", q.day))
    assert full["platform_labels"]["score"] == 1 and "vote_ids" not in full["platform_labels"]
    assert "Closing quote variants" in q.tool("get_stock_data", "NVDA", q.day, q.day)
    assert "Closing quote variants" not in q.tool("get_stock_data", "NVDA", "2025-06-30", "2025-07-02")


def test_warn_to_expired_and_legacy_compatible(close_packet, tmp_path):
    card = dq_v228.evaluate(close_packet)["card"]
    folder = tmp_path / "NVDA" / card["day"]
    folder.mkdir(parents=True)
    (folder / "card.json").write_text(json.dumps(card))
    assert snapshot(tmp_path, "NVDA", None, instant(card["captured_at"]))["quality"] == "warning"
    expired = snapshot(tmp_path, "NVDA", card["day"], instant(card["expires_at"]))
    assert expired["quality"] == "blocked" and expired["gate"] == "wait"


def test_aggregate_cannot_be_replayed_as_independent_workers(tmp_path):
    # Tiny protocol records, only for testing the consistency checker.
    rid = "f"*32
    card = dict(schema=dq_v228.SCHEMA, symbol="NVDA", day="2025-07-03", gate="research_only")
    workers = {role: "worker-" + role for role in ROLES}
    log = dict(id=rid, cutoff=card["day"], ticker=card["symbol"], input_summary=dict(quality=card),
               requested=dict(llm_provider="chatgpt-workspace", quick_think_llm="delegated",
                              deep_think_llm="delegated"), decision="Wait", wait_reasons=["quality_review_only"],
               state=dict(final_trade_decision="Rating: Wait\nquality_review_only"),
               started_at="start", completed_at="end", role_audit=[],
               evidence={"E1": dict(vendor="dq_v228", cutoff=card["day"], status="ok", result="data",
                                    tool="get_news", args=[], requested_at="start")})
    for idx, role in enumerate(ROLES):
        record = dict(role=role, id=f"{idx:032x}", run=rid)
        folder = tmp_path / rid / role
        folder.mkdir(parents=True)
        (folder / (record["id"]+".request.json")).write_text(json.dumps(
            dict(record, messages=["Data quality v22.8"], symbol=card["symbol"], day=card["day"])))
        target = folder / (record["id"]+".reply.json")
        target.write_text(json.dumps(dict(record, response="test [E1]")))
        log["role_audit"].append(dict(role=role, reasons=[], cited=["E1"], visible=["E1"],
                                      usable=["E1"], unsupported=[]))
    assert audit(log, tmp_path, workers, card)["role_count"] == 12
    with pytest.raises(ValueError, match="Distinct"):
        audit(log, tmp_path, dict(workers, market=workers["bear"]), card)
    log["role_audit"][2]["cited"] = ["E9"]
    with pytest.raises(ValueError, match="scope"):
        audit(log, tmp_path, workers, card)
    target.unlink()
    with pytest.raises(FileNotFoundError):
        audit(log, tmp_path, workers, card)
