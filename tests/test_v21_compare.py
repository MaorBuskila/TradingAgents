"""Offline unit tests. Only the private runs use actual quotes and the pinned v21 file."""
import sys
from pathlib import Path

import pandas as pd
import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
from compare_v21 import differences, frame, reference, sessions
from v21_holdout import TEST_DAYS, RESERVE, barrier, boundaries, describe


def bars():
    return [dict(date=t.strftime("%Y-%m-%d"), open=100, high=101, low=99, close=100, volume=10)
            for t in sessions(2025, 2025).sessions_in_range("2025-01-02", "2025-07-31")]


def test_weekend_holiday_and_hole():
    rows = bars()
    assert len(frame(rows)) == len(rows)
    del rows[65]
    with pytest.raises(ValueError, match="Missing"):
        frame(rows)


@pytest.mark.parametrize("change", [dict(volume=0), dict(close=102), dict(open=float("nan")),
                                     dict(high=98), dict(date="2025-03-01")])
def test_invalid_bar(change):
    rows = bars()
    rows[57].update(change)
    with pytest.raises(ValueError):
        frame(rows)


def test_duplicate_date():
    rows = bars()
    rows[11] = rows[10]
    with pytest.raises(ValueError, match="duplicate"):
        frame(rows)


def test_reject_wrong_engine(tmp_path):
    engine = tmp_path / "incorrect.mjs"
    engine.write_text("throw Error('never execute')")
    with pytest.raises(ValueError, match="Wrong v21"):
        reference(engine, frame(bars()), [80])


def test_score_gaps_even_if_action_is_same():
    actual = differences({"action":"HOLD","bull":6}, {"action":"HOLD","score":5.5},
                         {"action":"action","bull":"score"})
    assert actual == {"bull":[6,5.5]}


def test_no_short_sample_for_dt():
    with pytest.raises(ValueError, match="training"):
        boundaries(frame(bars()))


def test_holdout_boundaries():
    df = pd.DataFrame({"Date":pd.bdate_range("2013-01-01", periods=2800)})
    sample, n = boundaries(df)
    assert n+TEST_DAYS+RESERVE == len(sample)
    assert sample.Date.iloc[n-1] == df.Date.iloc[-TEST_DAYS-RESERVE-1]
    assert sample.Date.iloc[n] > sample.Date.iloc[n-1]
    assert sample.Date.iloc[0] >= sample.Date.iloc[n-1]-pd.DateOffset(years=8)


def test_barrier_order_and_ambiguous_touch():
    df = frame(bars())
    df.loc[0, ["High","Low"]] = [140,60]
    assert barrier(df, 0, 2, 3, 2, 1) == "timeout"
    df.loc[2, ["High","Low"]] = [104,98]
    assert barrier(df, 0, 2, 3, 2, 1) == "both"
    df.loc[1, "Low"] = 98
    assert barrier(df, 0, 2, 3, 2, 1) == "stop"
    with pytest.raises(ValueError, match="Missing"):
        barrier(df, len(df)-2, 2, 3, 2, 1)


def test_long_is_not_an_action():
    rows = [dict(v21="SELL",long=1,result="stop"),dict(v21="BUY",long=0,result="timeout"),
            dict(v21="HOLD",long=0,result="target")]
    summary = describe(rows)
    assert summary["intersection"]["count"] == 0
    assert summary["long_on_sell"] == 1
    assert summary["dt_long"]["count"] == summary["v21_buy"]["count"] == 1


def test_secondary_inputs_are_not_independent_samples():
    from summarize_v21 import unique
    first = dict(symbol="NVDA", date="2026-12-22", group="site")
    other = dict(first, group="audit")
    assert len(unique([first, other], {"site"})) == 1
    with pytest.raises(ValueError, match="Overlapping"):
        unique([first, other], {"site","audit"})


def test_no_long_is_not_sell():
    from summarize_v21 import stats
    result = stats([dict(v21="HOLD",long="0",result="stop"),
                    dict(v21="SELL",long="1",result="target")])
    assert result["v21_sell_dt_long"] == 1
    assert result["v21_buy"]["n"] == 0
    assert result["dt_long"] == dict(n=1, target=1)
