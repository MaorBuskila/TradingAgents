"""Offline v22.7 review, graph boundary, snapshot binding and expiry."""
from copy import deepcopy
from datetime import date
import json
from math import sin

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

from api.quality import router, snapshot
from tradingagents.dataflows import data_quality as dq
from tradingagents.dataflows.dq_inputs import QualityInputs
from tradingagents.dataflows.dq_market import instant, sessions
from tradingagents.dataflows.research_run import research_run
from tradingagents.agents.utils.agent_utils import get_language_instruction
from tradingagents.agents.utils.evidence import instruct
from tradingagents.graph.trading_graph import TradingAgentsGraph

END = "2025-07-03T19:00:00Z"
SEEN = "2025-07-03T19:02:00Z"
DAY = "2025-07-03"


@pytest.fixture
def packet():
    dates, close = sessions(END)
    series = []
    for i, day in enumerate(dates):
        price = 100 + sin(i / 4)
        series.append(dict(date=day, open=100, high=102, low=98, close=price,
                           adj_close=price, volume=1200000))
    prior, latest = series[:-1], series[-1]
    firms = ("Stock Analysis", "Yahoo Finance")
    meta = dict(symbol="NVDA", as_of=END)
    bars = [dict(latest, source=name, family=name, symbol="NVDA", fetched_at=SEEN) for name in firms]
    market = dict(meta, day=DAY, close_at=close, captured_at=SEEN, bars=bars, attempts=[], events={},
                  series={name: deepcopy(prior) for name in reversed(firms)})
    fields = {name: dict(value=1, published_at="2025-05-01T20:01:00Z", sources=[])
              for name in dq.REQUIRED}
    sec = dict(meta, status="verified", issues=[], fields=fields, period_end="2025-04-01",
               period_age_days=(date.fromisoformat(DAY)-date(2025,4,1)).days, stale=False)
    feed = dict(status="verified", items=[], issues=[], duplicates=0, fresh_families_48h=2)
    social = dict(feed, status="partial", independent_sources=1, sentiment=dict(sample_size=0, score=None))
    media = dict(meta, news=deepcopy(feed), social=deepcopy(social), point_in_time_verified=False)
    return dict(market=market, sec=sec, media=media)


def test_read_only_and_order_independent(packet):
    result = dq.evaluate(packet)
    assert result["prices"]["actionable"] and result["history_source"] == "Stock Analysis"
    assert result["card"]["gate"] == "research_only"
    assert not result["trade_authorized"] and not result["backtest_eligible"]
    assert "publication_cutoff_only" in result["card"]["reasons"]
    assert "Data quality · NVDA · 2025-07-03" in dq.markdown(result)


@pytest.mark.parametrize("key", ["sec", "media", "market"])
def test_wrong_identity(packet, key):
    packet[key]["symbol"] = "MSFT"
    with pytest.raises(ValueError):
        dq.evaluate(packet)


@pytest.mark.parametrize("case", ["news", "filing", "session", "history", "future_receipt", "old_filing"])
def test_cutoffs(packet, case):
    if case == "news":
        packet["media"]["news"]["items"].append(dict(published_at=SEEN))
    elif case == "filing":
        packet["sec"]["fields"]["fcf"]["published_at"] = SEEN
    elif case == "session":
        packet["market"]["day"] = "2025-07-04"
    elif case == "history":
        packet["market"]["series"]["Yahoo Finance"].pop()
    elif case == "future_receipt":
        packet["market"]["captured_at"] = "2025-07-03T18:58:00Z"
    else:
        packet["sec"]["period_end"] = "2024-12-31"
    with pytest.raises(ValueError):
        dq.evaluate(packet)


def test_conflicting_history_and_missing_feed_block(packet):
    packet["market"]["series"]["Yahoo Finance"][0]["close"] += .02
    packet["market"]["events"] = None
    result = dq.evaluate(packet)
    assert result["card"]["gate"] == "wait"
    assert {"history_conflict", "actions_blocked"} <= set(result["card"]["reasons"])
    assert result["prices"]["gate"] == "pass"


def test_target_session_adjustment(packet):
    m = packet["market"]
    m["events"] = {DAY: {"kind": "cash_dividend", "cash": 1.0}}
    prior = m["series"]["Stock Analysis"][-1]
    latest = m["bars"][0]
    latest["adj_close"] = (latest["close"] + 1) / prior["close"] * prior["adj_close"]
    result = dq.evaluate(packet)
    assert result["actions"][0]["status"] in ("verified", "partial")
    assert result["actions"][0]["method"] == "close_plus_cash"


def test_missing_sec_fields_dont_become_zero(packet, tmp_path):
    packet["sec"]["fields"]["fcf"] = {"value": None}
    packet["sec"]["fields"]["capex"]["published_at"] = "2025-07-03T17:01:00Z"
    q = QualityInputs(packet, tmp_path)
    data = json.loads(q.tool("get_cashflow", "NVDA", "quarterly", DAY))
    assert "fcf" in data["missing"] and "capex" in data["missing"]
    assert "capex" not in data["facts"]
    assert q.tool("get_cashflow", "NVDA", "annual", DAY).startswith("Unavailable")
    assert q.tool("get_news", "MSFT", DAY, DAY).startswith("Unavailable")
    assert q.tool("get_global_news", DAY, 7, 5).startswith("Unavailable")


def test_graph_filters_after_early_close(packet, tmp_path):
    article = dict(publisher="Example", url="https://example.org/a")
    packet["media"]["news"]["items"] = [
        dict(article, published_at="2025-07-03T16:59:00Z", title="Eligible"),
        dict(article, published_at="2025-07-03T17:01:00Z", title="Late")]
    q = QualityInputs(packet, tmp_path)
    news = json.loads(q.tool("get_news", "NVDA", DAY, DAY))
    assert [x["title"] for x in news["headlines"]] == ["Eligible"]
    assert news["direct_stocktwits_labels"]["score"] is None
    with research_run(DAY, {}) as run:
        assert "v22.7" not in instruct("argument")
        run.inputs = q
        assert "v22.7" in instruct("argument") and "v22.7" in get_language_instruction()
    graph = object.__new__(TradingAgentsGraph)
    graph.config = dict(data_cache_dir=str(tmp_path), results_dir=str(tmp_path))
    with pytest.raises(ValueError):
        graph.propagate("AAPL", DAY, inputs=q)
    with pytest.raises(ValueError):
        graph.propagate("NVDA", DAY, inputs=q, price_check={"verified": True})
    graph.config["checkpoint_enabled"] = True
    with pytest.raises(ValueError):
        graph.propagate("NVDA", DAY, inputs=q)


def test_read_only_expiry_and_projection(packet, tmp_path, monkeypatch):
    card = dq.evaluate(packet)["card"]
    folder = tmp_path / "NVDA" / DAY
    folder.mkdir(parents=True)
    path = folder / "card.json"
    path.write_text(json.dumps(dict(card, internal="hidden")))
    at = instant(SEEN)
    assert not snapshot(tmp_path, "NVDA", None, at)["stale"]
    expired = snapshot(tmp_path, "NVDA", DAY, instant(card["expires_at"]))
    assert expired["stale"] and expired["gate"] == "wait"
    assert snapshot(tmp_path, "NVDA", "2025-07-02", at) is None
    assert snapshot(tmp_path, "..", DAY, at) is None
    assert snapshot(tmp_path, "NVDA", "../NVDA", at) is None
    app = FastAPI()
    app.include_router(router)
    client = TestClient(app)
    monkeypatch.delenv("TRADINGAGENTS_DQ_DIR", raising=False)
    assert client.get("/data-quality/NVDA").json() is None
    monkeypatch.setenv("TRADINGAGENTS_DQ_DIR", str(tmp_path))
    response = client.get("/data-quality/nvda")
    assert "internal" not in response.json() and response.headers["cache-control"] == "no-store"
    assert client.post("/data-quality/NVDA").status_code == 405
    path.write_text(json.dumps(dict(card, symbol="MSFT")))
    assert client.get("/data-quality/NVDA").status_code == 503
