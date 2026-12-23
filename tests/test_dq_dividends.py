"""Hermetic closing sensitivity tests for conventional US cash dividends."""
from copy import deepcopy
import json
import math

import pytest

from tradingagents.dataflows import dq_dividends as dq
from tradingagents.dataflows.data_quality import _actions
from tradingagents.dataflows.dq_market import sessions

PRIMARY = "Stock Analysis"


def sample(days=(11,), cash=.01, base=100.):
    dates, _ = sessions("2025-07-03T17:02:00Z", count=241)
    rows = []
    for i, date in enumerate(dates):
        close = base*(1+.025*math.sin(i/6))
        rows.append(dict(date=date, open=close-.1, high=close+1, low=close-1, close=close,
                         adj_close=close, volume=100000))
    events = {}
    for lag in days:
        i = len(rows)-1-lag
        terms = events[dates[i]] = dict(kind="cash_dividend", cash=cash)
        factor = 1-terms["cash"]/rows[i-1]["close"]
        for row in rows[:i]:
            row["adj_close"] *= factor
    latest = rows.pop()
    bars = [dict(latest, symbol="ABC", source=source) for source in (PRIMARY, "B")]
    return dict(symbol="ABC", day=latest["date"], bars=bars,
                series={PRIMARY: rows}, events=events)


def review(data, **kwargs):
    checks, _ = _actions(data, data["series"][PRIMARY], PRIMARY)
    out = dq.assess_adjustments(data, checks, PRIMARY, **kwargs)
    json.dumps(out, allow_nan=False)
    assert not out["trade_authorized"]
    return out


def test_warning_all_paths_and_no_mutation():
    data = sample((20, 10, 4))
    frozen = deepcopy(data)
    result = review(data)
    assert result["status"] == "warning"
    assert result["ambiguous_count"] == 3
    assert result["scenarios"] == 9 and result["evaluations"] == 18
    assert 0 < result["bounds"]["max_ohlc_usd"] < .015
    assert result["bounds"]["max_return_spread_bp"] > 0
    assert not result["changed"]
    assert data == frozen


def test_precise_threshold_crossing_is_blocked():
    data = sample((0,))
    # The observed divisor gives exactly the quoted high. The other formula
    # moves the prior 20-day high just outside (or inside) the target bar.
    peak = max(b["high"]*b["adj_close"]/b["close"] for b in data["series"][PRIMARY][-20:])
    paths = list(dq._paths(data, PRIMARY, [dict(date=data["day"], cash=.01)]))
    highest = max(b["high"]*f for b, f in zip(data["series"][PRIMARY][-20:], paths[1][-20:]))
    boundary = (peak + highest) / 2
    for bar in data["bars"]:
        bar["high"] = boundary
        assert bar["close"] < bar["high"]
    result = review(data)
    assert result["status"] == "blocked" and "levels" in result["changed"]
    assert result["bounds"]["max_ohlc_usd"] < .015


def test_chained_adjustments_are_not_treated_as_single_day_differences():
    # For a high nominal price, cumulative repricing can cross the dollar
    # budget even if every separate return fits the candidate tolerance.
    data = sample((0, 1, 2, 3), cash=7., base=5950.)
    out = review(data)
    assert out["ambiguous_count"] == 4
    assert out["bounds"]["max_ohlc_usd"] > .015
    assert "cumulative_ohlc_spread" in out["changed"]
    assert out["status"] == "blocked"


def test_explicit_full_coverage_without_events():
    assert review(sample(()))["status"] == "verified"
    assert review(sample((0,), cash=2.))["status"] == "verified"


@pytest.mark.parametrize("problem", ["missing", "unknown", "extra", "adjusted", "fractional",
                                     "volume", "mismatch", "other_day", "target", "hole"])
def test_gaps_never_warn(problem):
    data = sample()
    rows = data["series"][PRIMARY]
    if problem == "missing":
        data["events"] = None
    if problem == "unknown":
        next(iter(data["events"].values()))["kind"] = "multiple"
    if problem == "extra":
        data["events"]["2021-01-01"] = dict(kind="cash_dividend", cash=.1)
    if problem == "adjusted":
        rows[1]["adj_close"] = None
    if problem == "fractional":
        next(iter(data["events"].values()))["cash_fraction"] = .75
    if problem == "volume":
        rows[4].pop("volume")
    if problem == "mismatch":
        rows[5]["adj_close"] *= 1.04
    if problem == "other_day":
        data["bars"][0]["date"] = rows[-1]["date"]
    if problem == "target":
        data["bars"].pop(0)
    if problem == "hole":
        rows.pop(10)
    assert review(data)["status"] == "blocked"


def test_reject_forged_check_and_truncated_search():
    data = sample()
    assert dq.assess_adjustments(data, [], PRIMARY)["status"] == "blocked"
    result = review(sample(range(7)))
    assert result["status"] == "blocked" and "exhaustive_search_budget_exceeded" in result["issues"]
