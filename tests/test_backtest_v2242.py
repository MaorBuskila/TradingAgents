"""Regression cases for offline portfolio replay. No network or caches."""
import sys
from pathlib import Path

import numpy as np
import pandas as pd
import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
from backtest_v2242 import (CAPITAL, FIELDS, execute, planned_weights, read_panel, run,
                            spy_control, statistics)


def sample(n=4):
    # Open, high, low, close, ATR, old flag, new flag.
    data = np.tile([100., 101., 99., 100., 3., 0., 0.], (n, 1))
    data[0, 6] = 1
    return data


def replay(data, bps=0, mode="new", **kwargs):
    return execute("ABC", list(range(len(data))), data, mode, bps, 1000, **kwargs)


def test_next_open_uses_previous_atr_and_actual_fill():
    bars = sample()
    bars[1, :5] = [120, 126, 118, 121, 50]
    p = replay(bars)
    assert p.invested[0] == 0 and p.equity[0] == 1000
    assert len(p.ledger) == 1
    t = p.ledger[0]
    assert (t["signal_date"], t["entry_date"], t["entry"], t["exit"], t["reason"]) == (
        0, 1, 120, 126, "target")
    assert t["sessions"] == 1 and p.equity[-1] == pytest.approx(1050)


@pytest.mark.parametrize("opening,why,fill", [(90,"gap_stop",90), (110,"gap_target",110),
                                               (100,"both_stop",97)])
def test_gap_then_adverse_intraday_order(opening, why, fill):
    bars = sample()
    bars[2, :4] = [opening, 116, 88, 100]
    t = replay(bars).ledger[0]
    assert (t["exit"], t["reason"]) == (fill, why)
    if why == "both_stop":
        assert replay(bars, target_first=True).ledger[0]["exit"] == 106


def test_single_position_timeout_and_reentry():
    bars = sample(13)
    bars[:, 6] = 1
    first, second = replay(bars).ledger
    assert (first["entry_date"], first["exit_date"], first["reason"]) == (1, 10, "timeout")
    assert (second["entry_date"], second["exit_date"], second["reason"]) == (11, 12, "end")


def test_no_trade_from_last_close_or_inactive_version():
    bars = sample()
    bars[-1, 5] = 1
    p = replay(bars, 25, "old")
    assert not p.ledger and np.all(p.equity == 1000)


def test_prior_results_unchanged_by_future_data():
    bars = sample(15)
    before = replay(bars, 5)
    bars[7:, :4] = [110, 150, 70, 105]
    bars[7:, 6] = 1
    after = replay(bars, 5)
    np.testing.assert_array_equal(before.equity[:7], after.equity[:7])
    np.testing.assert_array_equal(before.invested[:7], after.invested[:7])


@pytest.mark.parametrize("mode", ["hold","new"])
def test_both_legs_fee_and_terminal_cash(mode):
    bars = sample()
    p = replay(bars, 5, mode)
    net = 1000 * .9995 / 1.0005
    assert p.equity[-1] == pytest.approx(net)
    assert p.ledger[0]["cost"] == pytest.approx(1000-net)
    assert p.ledger[0]["net_pnl"] == pytest.approx(net-1000)


def test_nav_includes_initial_high_water_mark_and_cash_days():
    metrics, dd = statistics(np.array([90., 90., 99.]), 100.)
    assert dd == pytest.approx([-10, -10, -1])
    assert metrics["drawdown_pct"] == pytest.approx(-10)
    assert metrics["return_pct"] == pytest.approx(-1)
    assert metrics["sharpe"] == pytest.approx(0, abs=1e-12)
    assert statistics(np.ones(5), 1.)[0]["sharpe"] == 0


def test_planned_exposure_excludes_future_open_prices():
    bars = sample()
    a = replay(bars, 5)
    b = replay(bars, 5, "old")
    original = planned_weights([a,b], 2000)
    bars[1, :4] = [117, 120, 110, 115]
    revised = planned_weights([replay(bars, 5), b], 2000)
    assert original[0] == 0 and original[1] == revised[1] == .5


def test_matched_spy_constant_exposure_and_liquidation():
    bars = sample()
    _, nav = spy_control(bars, np.ones(4), 5)
    np.testing.assert_allclose(nav, replay(bars, 5, "hold").equity * (CAPITAL/1000))
    stats, nav = spy_control(bars, np.array([0., .5, .5, 0.]), 5)
    assert stats["cost"] == pytest.approx(CAPITAL - nav[-1])
    assert stats["cost"] == pytest.approx(2 * CAPITAL * .5 * .0005 / 1.00025)
    assert stats["exposure_pct"] == 25


def fixture():
    df = pd.DataFrame(sample(), columns=FIELDS[2:])
    df.insert(0, "date", ["2023-12-28","2023-12-29","2024-01-02","2024-01-03"])
    df.insert(0, "symbol", "ABC")
    return df


@pytest.mark.parametrize("field,value", [("open", 0), ("low", 102), ("atr", np.nan),
                                          ("old", -1), ("new", 2), ("date","2024-01-01")])
def test_invalid_input(tmp_path, field, value):
    df = fixture()
    df.loc[1, field] = value
    path = tmp_path/"data.csv"
    df.to_csv(path, index=False)
    with pytest.raises(ValueError):
        read_panel(path)


def test_missing_session(tmp_path):
    p = tmp_path/"daily.csv"
    pd.concat([fixture(), fixture().assign(symbol="XYZ").drop(1)]).to_csv(p, index=False)
    with pytest.raises(ValueError, match="session"):
        read_panel(p)


def test_end_to_end_costs_years_benchmark_and_no_overwrite(tmp_path):
    p, ref, out = (tmp_path/k for k in ("daily.csv","spy.csv","report"))
    fixture().assign(symbol="SPY").to_csv(ref, index=False)
    pd.concat([fixture(), fixture().assign(symbol="XYZ", new=0)]).to_csv(p, index=False)
    results = run(p, out, ref)
    years = pd.read_csv(out/"years.csv")
    assert len(results) == 20 and len(years) == 40
    for r in results.itertuples():
        series = years[(years.strategy==r.strategy) & (years.bps==r.bps)]
        assert (1+series.return_pct/100).prod() == pytest.approx(r.ending/CAPITAL)
        assert r.cost >= 0 and r.drag_pp >= 0
        assert r.trades == dict(old=0, new=1, hold=2, spy=1)[r.strategy]
    with pytest.raises(ValueError, match="fresh"):
        run(p, out)
