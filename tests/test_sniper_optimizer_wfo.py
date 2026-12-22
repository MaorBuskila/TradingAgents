"""Unit tests for Sniper classical WFO (small grid, no heavy parallel)."""

from __future__ import annotations

import pytest
import pandas as pd
from tradingagents.quant_ml.optimizers import ema_optimizer_algo as ema

from tradingagents.dataflows.config import set_config
from tradingagents.default_config import DEFAULT_CONFIG
from tradingagents.quant_ml.optimizers.sniper_optimizer_algo import run_algo_optimizer


def _cfg():
    cfg = DEFAULT_CONFIG.copy()
    set_config(cfg)


@pytest.mark.integration
@pytest.mark.timeout(300)
def test_sniper_algo_small_grid_spy(monkeypatch):
    monkeypatch.setattr(ema, "FAST_GRID", [9])
    monkeypatch.setattr(ema, "SLOW_GRID", [21, 26])
    monkeypatch.setattr(ema, "TREND_GRID", [55])
    _cfg()
    out = run_algo_optimizer(
        "SPY",
        "2025-06-01",
        is_days=120,
        oos_days=40,
    )
    assert out["optimal_fast"] == 9
    assert out["optimal_slow"] in (21, 26)
    assert out["optimal_trend"] == 55
    assert out["combos_tested"] == 2
    assert abs(float(out["oos_sharpe"])) < 1e4


def test_grid_requires_slow_gt_fast(monkeypatch):
    # The Maor Sniper wrapper uses the EMA module's fixed grids.
    monkeypatch.setattr(ema, "FAST_GRID", [9, 21, 30])
    monkeypatch.setattr(ema, "SLOW_GRID", [21])
    monkeypatch.setattr(ema, "_load_price_data", lambda _: pd.DataFrame({
        "Date": pd.date_range("2024-01-01", periods=300),
        "Close": [100 + i % 31 for i in range(300)],
    }))
    monkeypatch.setattr(ema, "upsert_ema_params", lambda **kw: None)
    out = run_algo_optimizer("SPY", "2025-06-01", is_days=120, oos_days=40)
    assert out["combos_tested"] == 1
    assert (out["optimal_fast"], out["optimal_slow"]) == (9, 21)
