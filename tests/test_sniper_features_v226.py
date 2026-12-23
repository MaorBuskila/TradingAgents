"""Offline checks for the isolated Sniper DT ablations."""

import exchange_calendars as xc
import numpy as np
import pandas as pd
import pytest

from scripts.sniper_features_v226 import VARIANTS, apply_variant, build_features, previous_week_bias
from tradingagents.quant_ml.composite.sniper_score import DEFAULT_WEIGHTS, grade_from_score
from tradingagents.quant_ml.indicators.htf_ema_bias import compute_htf_ema_bias
from tradingagents.quant_ml.optimizers.sniper_dt_optimizer import ML_COLS, _build_ml_features


@pytest.fixture(scope="module")
def bars():
    cal = xc.get_calendar("XNYS", start="2023-01-01", end="2025-01-01")
    dates = cal.sessions_in_range("2023-01-03", "2024-12-31")
    rng = np.random.default_rng(226)
    close = 100 * np.exp(rng.normal(0, 0.015, len(dates)).cumsum())
    return pd.DataFrame(dict(Date=dates, Open=close, Close=close, Low=close*0.992,
                             High=close*1.008, Volume=rng.integers(1000, 4000, len(dates))))


@pytest.fixture(scope="module")
def native(bars):
    return _build_ml_features(bars)


@pytest.mark.parametrize(("last_day", "first_day"), [
    ("2024-03-15", "2024-03-18"),  # ordinary weekend
    ("2024-03-28", "2024-04-01"),  # Good Friday
    ("2024-05-24", "2024-05-28"),  # Memorial Day
    ("2024-12-27", "2024-12-30"),  # ISO week 1 of the following year
])
def test_closed_week_on_first_following_session(bars, last_day, first_day):
    frame = bars.loc[bars.Date <= first_day, ["Date", "Close"]].copy()
    assert frame.Date.iloc[-2] == pd.Timestamp(last_day)
    frame["Close"] = 100.0
    frame.iloc[-2:, 1] = [150.0, 1.0]
    bias = previous_week_bias(frame)
    assert not bias.iloc[:-1].any()
    assert bias.iloc[-1]
    assert not compute_htf_ema_bias(frame).iloc[-1]  # native delay is retained only in the control


def test_warmup_and_forming_week_are_independent_of_future_closes(bars):
    frame = bars[["Date", "Close"]].copy()
    frame["Close"] = np.arange(1, len(frame)+1, dtype=float)
    week = frame.Date.dt.to_period("W-SUN")
    bias = previous_week_bias(frame)
    assert np.array_equal(bias, pd.factorize(week)[0] >= 21)
    for n in (1, 31, 92, 100, 101, 210, 343, len(frame)-1):
        pd.testing.assert_series_equal(previous_week_bias(frame.iloc[:n]), bias.iloc[:n])
    mask = week.eq(week.unique()[-3])
    frame.loc[mask, "Close"] = 0.01
    assert previous_week_bias(frame)[mask].equals(bias[mask])


def test_invalid_weeks_and_quotes_fail_closed(bars):
    sample = bars[["Date", "Close"]].iloc[:21].copy()
    for x in (sample.iloc[::-1], sample.iloc[[0, 1, 1]], sample.iloc[[0, -1]],
              sample.assign(Close=np.nan), sample.assign(Close=0), sample.assign(Date=pd.NaT)):
        with pytest.raises(ValueError):
            previous_week_bias(x)


def test_default_and_ablation_do_not_modify_native_settings(bars, native):
    saved = native.copy()
    weights = DEFAULT_WEIGHTS.copy()
    pd.testing.assert_frame_equal(build_features(bars), native, check_exact=True)
    for variant in VARIANTS:
        out = apply_variant(native, variant)
        out.loc[0, "bull_score"] = -1
    pd.testing.assert_frame_equal(native, saved, check_exact=True)
    assert DEFAULT_WEIGHTS == weights


@pytest.mark.parametrize("variant", VARIANTS)
def test_score_contributions_and_gate(bars, native, variant):
    frame = build_features(bars, variant)
    changed_week = variant in ("weekly", "both")
    changed_vote = variant in ("macd", "both")
    want = previous_week_bias(native) if changed_week else native.htf_bias
    assert np.array_equal(want, frame.htf_bias)
    assert np.array_equal(want.astype(float), frame.htf_bias_f)
    delta = (want.astype(int) - native.htf_bias.astype(int)) * 1.5
    for side, sign in (("bull", 1), ("bear", -1)):
        score = native[side+"_score"] + sign * delta
        if changed_vote:
            score = (score - (sign*native.macd_hist > 0).astype(int)) * (10/9)
        assert np.array_equal(score.round(4), frame[side+"_score"])
        assert np.array_equal(score.round(4).map(grade_from_score), frame[side+"_grade"])
        assert frame[side+"_score"].between(0, 10).all()
    if changed_vote:
        assert frame.bull_score.eq(5).any()
    assert np.array_equal(frame.bull_score.ge(5), frame.bull_grade.ne("C"))
    others = [c for c in ML_COLS if c not in ("htf_bias_f", "bull_score", "bear_score")]
    pd.testing.assert_frame_equal(frame[others], native[others], check_exact=True)
    assert np.isfinite(frame[ML_COLS].iloc[210:].to_numpy()).all()


@pytest.mark.parametrize("variant", VARIANTS)
def test_features_prefix_is_stable(bars, variant):
    full = build_features(bars, variant)
    for n in (211, 318, len(bars)-2):
        prefix = build_features(bars.iloc[:n], variant)
        pd.testing.assert_frame_equal(full.iloc[:n], prefix, check_exact=True)


def test_bad_variant_or_invalid_macd_is_rejected(native):
    with pytest.raises(ValueError, match="variant"):
        apply_variant(native, "unknown")
    for hist in (np.nan, np.inf, 0.5):
        with pytest.raises(ValueError, match="MACD"):
            apply_variant(native.assign(macd_hist=hist), "both")
