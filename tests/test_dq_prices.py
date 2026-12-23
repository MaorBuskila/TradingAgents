"""Synthetic bars and event terms for the isolated quote audit."""

import json
import exchange_calendars as xc
import numpy as np
import pandas as pd
import pytest

from tradingagents.dataflows.dq_prices import assess, reconcile_action
from tradingagents.dataflows.price_quality import reconcile


DAY = "2025-07-03"  # short session
NOW = "2025-07-03T18:00:00Z"


@pytest.fixture(scope="module")
def prior():
    calendar = xc.get_calendar("XNYS", start="2023-01-01", end="2025-12-31")
    dates = calendar.sessions_in_range("2024-01-01", DAY)[-241:-1]
    close = 101 + 4*np.sin(np.arange(len(dates))/8)
    return pd.DataFrame(dict(date=dates,close=close,open=close-.25,high=close+1,
                             low=close-1,volume=10000.))


def quote(name, **patch):
    row = dict(symbol="ABC",source=name,family=name,date=DAY,fetched_at="2025-07-03T17:01:00Z",
               open=103.,high=105.,low=102.,close=104.,volume=10000.)
    return {**row,**patch}


def run(prior, *quotes, **kwargs):
    data = assess(quotes,prior,symbol="ABC",day=DAY,as_of=NOW,**kwargs)
    json.dumps(data, allow_nan=False)
    return data


@pytest.mark.parametrize("lows", [(102.,102.,102.),(102.,102.015,102.),
                                  (102.,102.01,102.02),(102.,102.02,102.05),
                                  (102.,102.02,102.02)])
def test_same_strict_ohlc_rule_as_existing_gate(prior,lows):
    pages = {"ChartExchange":[f"{DAY}|103|105|{lows[0]}|104|-1%|10,000"],
             "Stock Analysis":[f"Jul 3, 2025|103|105|{lows[1]}|104|100|1%|10,000"],
             "Investing.com":[f"Jul 03, 2025|104|104|103|105|{lows[2]}|10K"]}
    reference = reconcile("ABC",DAY,pages)
    new = run(prior,*(quote(name,low=low) for name,low in zip(pages,lows)))
    assert reference["verified"] is new["strict"]["verified"]
    assert new["actionable"] == reference["verified"]
    if reference["verified"]:
        assert reference["selected"] == new["strict"]["selected"]
        assert reference["excluded"] == new["strict"]["excluded"]
    else:
        assert new["strict"]["selected"] is None
        assert new["gate"] == "diagnostic_only"


def test_shared_source_and_missing_volume(prior):
    assert run(prior,quote("a"),quote("b",family=" A "))["status"] == "partial"
    assert run(prior,quote("a"),quote(" A "))["rejected"]
    single = run(prior,quote("a"))
    assert single["status"]=="partial" and not single["actionable"]
    no_volume = run(prior,quote("a",volume=None),quote("b"))
    assert no_volume["strict"]["verified"] and not no_volume["actionable"]
    row = no_volume["impact"]["by_source"]["a"]
    assert row["atr14"]>0 and row["sniper"] is None
    assert not run(prior.drop(columns="volume"),quote("a"),quote("b"))["actionable"]


@pytest.mark.parametrize("change", [
    dict(fetched_at="2025-07-03T16:59:59Z"),dict(fetched_at="2025-07-03T18:00:01Z"),
    dict(fetched_at="2025-07-03T17:00:00"),dict(date="2025-07-02"),dict(symbol="XYZ"),
    dict(high=np.nan),dict(volume=0),dict(close=106.),dict(low=False),
    dict(basis="adjusted"),dict(session="after"),dict(currency="ILS"),dict(family="unknown")])
def test_rejections_never_form_new_consensus(prior,change):
    r = run(prior,quote("a"),quote("b"),quote("c",**change))
    assert r["rejected"] and not r["actionable"]
    assert run(prior,quote("a",**change))["status"]=="blocked"


def test_date_and_history_guards(prior):
    for hist in (prior.iloc[:-1],prior.iloc[-100:],prior.iloc[::-1],prior.assign(symbol="BAD"),
                 prior.assign(basis="adjusted"),prior.assign(volume=-1),prior.drop(index=7)):
        assert run(hist,quote("a"),quote("b"))["status"]=="blocked"
    args = dict(bars=[quote("a"),quote("b")],history=prior,symbol="ABC")
    for day, at in ((DAY,"2025-07-03T16:59:59Z"), (DAY,"2025-07-07T20:30:00Z"),
                    (DAY,"2025-07-06T17:00:00Z"), ("2025-07-04",NOW)):
        assert assess(**args,day=day,as_of=at)["status"]=="blocked"


def test_unresolved_never_authorizes_even_if_stable(prior):
    pair = run(prior,quote("a"),quote("b",low=102.02))
    assert pair["impact"]["stable"] and pair["gate"] == "diagnostic_only"
    assert not pair["actionable"]
    # Yesterday's close lies below both lows, so only the high changes true range.
    assert pair["impact"]["atr_range_usd"] == 0.
    shifted = run(prior,quote("a"),quote("b",high=105.02))
    assert shifted["impact"]["atr_range_usd"] == pytest.approx(.02/14)
    assert pair["impact"]["by_source"]["a"]["sma"].keys()=={"20","50","100","200"}
    large = run(prior,quote("a"),quote("b",high=105.3))
    assert large["gate"]=="wait" and "atr_distance" in large["impact"]["changed"]


def test_small_difference_changes_exit_and_level(prior):
    a,b = quote("a"),quote("b",low=102.01)
    yes = run(prior,a,b)
    assert yes["actionable"]
    diff = run(prior,a,b,position=dict(stop=102.005,target=106),levels={"trigger":102.005})
    assert diff["strict"]["verified"] and diff["gate"]=="wait"
    assert {"levels","fill","exit"} <= set(diff["impact"]["changed"])
    assert diff["impact"]["by_source"]["a"]["exit"]=="stop"
    assert diff["impact"]["by_source"]["b"]["exit"]=="held"
    assert run(prior,a,b,position=dict(stop=107,target=106))["status"]=="blocked"


def test_open_gaps_and_ambiguous_bar(prior):
    a,b=quote("a"),quote("b")
    for stop, target, expected in ((103.1,107,"gap_stop"), (100,102.9,"gap_target"),
                                   (102.1,104.9,"both_stop"),(100,104.9,"target")):
        result=run(prior,a,b,position=dict(stop=stop,target=target))
        assert result["impact"]["by_source"]["a"]["exit"]==expected


def test_outlier_still_tested_for_sensitivity(prior):
    data = run(prior,quote("a"),quote("b"),quote("c",low=102.02,volume=1e6))
    assert data["strict"]["verified"] and data["strict"]["excluded"] == ["c"]
    assert "volume_burst" in data["impact"]["changed"]
    assert data["status"]=="conflict" and not data["actionable"]


def actions(p,q,a,kind,**kwargs):
    return reconcile_action({"close":p,"adj_close":100.},
                            {"close":q,"adj_close":a},kind=kind,**kwargs)


def test_cash_methods_and_uncertainty():
    gross = actions(100.,98.,99.,"cash_dividend",cash=1.)
    assert gross["method"] == "close_plus_cash"
    divisor = actions(100.,98.,9800./99,"cash_dividend",cash=1.)
    assert divisor["method"] == "ex_divisor"
    assert divisor["economic_return_pct"] == pytest.approx(-1.)
    assert divisor["raw_change_pct"] == pytest.approx(-2.)
    fraction = actions(100.,98.,9800./99.25,"cash_dividend",cash=1.,cash_fraction=.75)
    assert fraction["method"] == "fractional_divisor" and fraction["status"]=="partial"
    assert actions(100.,98.,97.,"cash_dividend",cash=1.)["status"]=="conflict"


def test_splits_do_not_double_count():
    raw = actions(400.,102.,102.,"split",ratio=4)
    normalized = actions(100.,102.,102.,"split",ratio=4,prior_basis="split_normalized")
    assert raw["status"]==normalized["status"]=="verified"
    assert raw["economic_return_pct"]==normalized["economic_return_pct"]==pytest.approx(2.)
    assert normalized["issues"]==["pre_split_quote_reconstructed"]
    assert actions(100.,102.,102.,"split",ratio=4)["status"]=="conflict"


def test_spinoff_needs_child_mark():
    args = dict(kind="spinoff",ratio=1/3)
    assert actions(100.,85.,102.,**args)["status"]=="partial"
    mark = actions(100.,85.,102.,child_close=51.,**args)
    assert mark["method"]=="parent_plus_child"
    before = actions(100.,85.,8500./84,child_close=51.,child_prior=48.,**args)
    assert before["method"]=="prior_child_divisor"
    assert before["economic_return_pct"]==pytest.approx(2.)
    assert actions(100.,85.,102.,child_close=-1.,**args)["status"]=="blocked"


def test_incompatible_action_terms():
    for kwargs in [dict(kind="split",ratio=0),dict(kind="cash_dividend",cash=np.nan),
                   dict(kind="none",ratio=2.),dict(kind="unknown"),dict(kind="split",ratio=2,cash=1)]:
        assert actions(100.,100.,100.,**kwargs)["status"]=="blocked"
    assert reconcile_action({"close":100},{"close":101},kind="none")["status"]=="partial"
    assert actions(100.,99.,99.,"none")["status"]=="verified"
