"""Reproducible, offline v22 runtime checks. No broker, network or real holdings."""
from datetime import timedelta

import numpy as np
import pandas as pd
import pytest

from tradingagents.dataflows import rsi_cache, macd_cache, rsi_dt_cache, ema_cache, sniper_cache
from tradingagents.quant_ml.optimizers import (
    rsi_node, rsi_optimizer_algo as rsi, macd_optimizer_algo as macd,
    rsi_dt_optimizer as rd, sniper_dt_optimizer as sd,
)
from tradingagents.quant_ml.signals import rsi_signal, macd_signal


@pytest.fixture(autouse=True)
def isolated(tmp_path, monkeypatch):
    for module in (rsi_cache, macd_cache, rsi_dt_cache, ema_cache, sniper_cache):
        monkeypatch.setattr(module, "_DB_PATH", tmp_path / (module.__name__ + ".db"))
        module._ensure_table()


@pytest.fixture
def bars():
    rng = np.random.default_rng(22)
    n = 2000
    c = 100 * np.exp(rng.normal(0, .015, n).cumsum())
    return pd.DataFrame(dict(Open=c, Close=c, High=c*1.01, Low=c*.99,
                             Volume=rng.integers(1000, 5000, n)),
                        index=pd.bdate_range(end="2025-12-31", periods=n, name="Date"))


def test_snapshot_and_failure(monkeypatch):
    today = pd.Timestamp.now(tz="UTC").date()
    day = today.isoformat()
    state = {"company_of_interest":"TEST", "trade_date":day}
    node = rsi_node.create_rsi_optimizer_node()
    def fail(*args, **kwargs):
        raise RuntimeError("unavailable")
    monkeypatch.setattr(rsi, "run_algo_optimizer", fail)
    assert node(state)["rsi_source"] == "default:unavailable"
    assert rsi_cache.get_rsi_params("TEST") is None
    def success(symbol, curr_date, *, is_days, oos_days):
        assert (is_days, oos_days) == (180, 90)
        return dict(optimal_period=7, optimal_upper=75, optimal_lower=25,
                    confidence="HIGH", is_sharpe=1.1, oos_sharpe=.9)
    monkeypatch.setattr(rsi, "run_algo_optimizer", success)
    assert node(state)["rsi_source"] == "computed"
    assert node(state)["rsi_source"] == "cache"
    assert node(state)["rsi_optimal_period"] == 7
    get = rsi_cache.get_rsi_params
    assert get("TEST", as_of=(today - timedelta(days=1)).isoformat()) is None
    assert get("TEST", as_of=(today + timedelta(days=8)).isoformat()) is None
    rsi_cache.upsert_rsi_params("TEST", 9, 70, 30, 1, 1, "HIGH",
                                through=(today + timedelta(days=1)).isoformat())
    assert get("TEST", as_of=day)["optimal_period"] == 7
    rsi_cache.delete_rsi_params("TEST")
    assert get("TEST", as_of=day) is None


def test_real_optimizers_and_signals(monkeypatch, bars):
    data = bars.reset_index()
    day = "2025-12-31"
    monkeypatch.setattr(rsi, "_load_price_data", lambda *a, **kw: data.copy())
    monkeypatch.setattr(macd, "_load_price_data", lambda *a, **kw: data.copy())
    graph = rsi_node.create_rsi_optimizer_node()
    result = graph({"company_of_interest":"TEST", "trade_date":day})
    assert result["rsi_source"] in ("computed", "default:computed")
    assert np.isfinite(result["rsi_oos_sharpe"])
    params = macd.run_algo_optimizer("TEST", day, is_days=180, oos_days=90)
    assert params["optimal_fast"] < params["optimal_slow"]
    monkeypatch.setattr(rsi_signal, "_load_recent_prices", lambda *a, **kw: data.copy())
    monkeypatch.setattr(macd_signal, "_load_recent_prices", lambda *a, **kw: data.copy())
    current = pd.Timestamp.now(tz="UTC").date().isoformat()
    rsi_cache.upsert_rsi_params("TEST", 7, 75, 25, 1, 1, "HIGH", through=current)
    macd_cache.upsert_macd_params("TEST", 8, 23, 6, 1, 1, "HIGH", through=current)
    a = rsi_signal.compute_rsi_signal("TEST", current)
    b = macd_signal.compute_macd_signal("TEST", current)
    assert a["using_cached"] and a["period"] == 7
    assert b["using_cached"] and (b["fast_period"], b["slow_period"], b["signal_period"]) == (8, 23, 6)


@pytest.mark.parametrize("module", [sd, rd])
def test_real_xgb_purge_and_latest(monkeypatch, bars, module):
    monkeypatch.setattr(module, "yf_retry", lambda f: bars.copy())
    monkeypatch.setattr(rd, "_sentiment_today", lambda symbol: None)
    monkeypatch.setattr(module, "MODEL_B_TRAIN_BARS", 1500)
    original = module._run_wfo
    def audit(*args, **kw):
        out = original(*args, **kw)
        assert len(out["slides"]) >= 2
        for fold in out["slides"]:
            assert max(out["b_end"], fold["is_end"]) + 20 <= fold["oos_start"]
        return out
    monkeypatch.setattr(module, "_run_wfo", audit)
    run = sd.run_sniper_dt_optimizer if module is sd else rd.run_rsi_dt_optimizer
    out = run("TEST", "2025-12-31", is_days=500, oos_days=100, label_horizon=20)
    assert out["signal_date"] == "2025-12-31"
    assert 0 <= out["last_prob_a"] <= 1 and 0 <= out["last_prob_b"] <= 1


def test_analyst_adaptive_rsi(monkeypatch, bars):
    from tradingagents.dataflows import y_finance
    data = bars.reset_index()
    monkeypatch.setattr(y_finance, "load_ohlcv", lambda *a: data.copy())
    expected = rsi._calc_rsi(data.Close, 7).iloc[-1]
    assert y_finance._get_stock_stats_bulk("TEST", "rsi_7", "2025-12-31")["2025-12-31"] == expected
    assert "rsi_7" in y_finance.get_stock_stats_indicators_window("TEST", "rsi_7", "2025-12-31", 30)


def test_ema_and_sniper_daily(monkeypatch, bars):
    from tradingagents.quant_ml.optimizers import ema_optimizer_algo as ema
    from tradingagents.quant_ml.signals import sniper_signal
    data = bars.reset_index()
    day = pd.Timestamp.now(tz="UTC").date().isoformat()
    monkeypatch.setattr(ema, "_load_price_data", lambda *a: data.copy())
    monkeypatch.setattr(sniper_signal, "_load_price", lambda *a: data.copy())
    res = ema.run_algo_optimizer("TEST", day)
    sniper_cache.upsert_sniper_params("TEST", .61, .72, through=day)
    out = sniper_signal.compute_sniper_signal("TEST", day)
    assert out["threshold_a"] == .61 and out["threshold_b"] == .72
    assert out["ema_fast"] == res["optimal_fast"]
    assert out["ema_slow"] == res["optimal_slow"]
    assert out["action"] in ("BUY", "SELL", "HOLD")


def test_heuristic_is_not_reported_as_llm(monkeypatch, bars):
    from tradingagents.quant_ml.optimizers import rsi_optimizer_llm as llm
    monkeypatch.setattr(llm, "_load_price_data", lambda *a: bars.reset_index())
    run = rsi_node.create_rsi_optimizer_node({"rsi_optimizer_provider":"llm", "llm_provider":"heuristic"})
    result = run({"company_of_interest":"TEST", "trade_date":"2025-12-31"})
    assert result["rsi_source"].endswith("heuristic")
    assert rsi_cache.get_rsi_params("TEST") is None


def test_langgraph_rsi_step(monkeypatch, bars):
    from langgraph.graph import StateGraph, START, END
    from typing_extensions import TypedDict

    class State(TypedDict, total=False):
        company_of_interest: str
        trade_date: str
        rsi_source: str
        rsi_optimal_period: int

    monkeypatch.setattr(rsi, "_load_price_data", lambda symbol: bars.reset_index())
    workflow = StateGraph(State)
    workflow.add_node("RSI Optimizer", rsi_node.create_rsi_optimizer_node())
    workflow.add_edge(START, "RSI Optimizer")
    workflow.add_edge("RSI Optimizer", END)
    result = workflow.compile().invoke({"company_of_interest":"TEST", "trade_date":"2025-12-31"})
    assert result["rsi_source"] in ("computed", "default:computed")
    assert 2 <= result["rsi_optimal_period"] <= 50
