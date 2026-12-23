"""The holdout must be isolated, causally dated, and scored against both references."""
import sys
from pathlib import Path

import numpy as np
import pandas as pd
import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
from panel_v226 import dates, history, selection, base
from replay_v226 import decision, verify_signal


def test_exclusions_and_deterministic_sample():
    names = [f"X{i:03}" for i in range(250)] + ["NVDA", "LEU", "AMD-202607", "RKLB", "IONQ"]
    data = pd.DataFrame(dict(ticker=names, start=pd.Timestamp("2019-01-01"), end=pd.NaT))
    data.loc[0, "start"] = pd.Timestamp("2026-01-01")
    data.loc[1, "end"] = pd.Timestamp("2025-12-31")
    out = selection(data, 2026)
    past = selection(data, 2025)
    assert len(out) == 100 and out.ticker.is_unique
    assert not set(out.ticker.map(base)).intersection(set(past.ticker) |
               {"NVDA", "AMD", "LEU", "RKLB", "IONQ", "X000", "X001"})
    assert list(out.ticker) == list(selection(data.sample(frac=1, random_state=2), 2026).ticker)
    assert base("BRK-B") == "BRK-B"
    assert base("ABC-202603") == "ABC"
    with pytest.raises(ValueError):
        selection(data, 2024)
    with pytest.raises(ValueError):
        selection(data.head(103), 2026)


def test_training_cutoff():
    assert len(dates(2026)) == 229
    assert dates(2026)[-1] == pd.Timestamp("2026-11-30")
    assert history(2026)[-1] == pd.Timestamp("2025-12-31")
    assert len(history(2026).intersection(dates(2026))) == 0


@pytest.fixture
def predictions():
    training = history(2026)
    cfg = dict(fit_end=str(training[-1].date()), label_end=str(training[-21].date()), purge=20,
               validation_days=960, folds=16, label="net_positive", objective="net_compound",
               fee_bps=5, feature_variant="both", threshold_a=.5, threshold_b=.55)
    data = pd.DataFrame([[.5, .9, 1, 0, 1], [.6, .6, 1, 1, 1], [.9, .94, 0, 0, 2],
                         [np.nan]*5], columns=["combined_"+k for k in ("a","b","gate","flag","atr")])
    return training, cfg, data


def test_strict_gates_and_missing_tail(predictions):
    train, cfg, df = predictions
    check = verify_signal(df, "combined", cfg, 3, train)
    assert list(check[:3, 1]) == [0, 1, 0]
    assert np.isnan(check[-1]).all()


@pytest.mark.parametrize("key,value", [("threshold_a", .49), ("purge", 19), ("fee_bps", 0),
    ("label_end", "2025-12-31"), ("fit_end", "2026-01-02"), ("feature_variant", "baseline"),
    ("objective", "one_bar_sharpe"), ("validation_days", 1080)])
def test_bad_audit_is_rejected(predictions, key, value):
    train, cfg, df = predictions
    with pytest.raises(ValueError):
        verify_signal(df, "combined", {**cfg, key:value}, 3, train)


@pytest.mark.parametrize("row,col,value", [(0,"flag",1), (1,"atr",0), (2,"flag",1),
                                         (1,"a",1.1), (3,"a",.1), (0,"gate",2)])
def test_bad_predictions_are_rejected(predictions, row, col, value):
    train, cfg, df = predictions
    df.loc[row,"combined_"+col] = value
    with pytest.raises(ValueError):
        verify_signal(df, "combined", cfg, 3, train)


@pytest.fixture
def winning():
    rows, bounds = [], []
    for strategy in ("baseline", "combined_control", "combined"):
        score = 2. if strategy == "combined" else 1.
        for cost in (5, 10):
            rows.append(dict(strategy=strategy, bps=cost, scenario="main", return_pct=score,
                             drawdown_pct=-1., sharpe=score))
        if strategy != "combined":
            bounds.append(dict(strategy="combined", reference=strategy, block=20,
                               count=10000, low_pp=.01, high_pp=.8))
    return pd.DataFrame(rows), pd.DataFrame(bounds)


def test_diagnostic_years_cannot_pass(winning):
    assert decision(*winning, 2026)["passes"]
    assert not decision(*winning, 2025)["passes"]


@pytest.mark.parametrize("ref", ["baseline", "combined_control"])
@pytest.mark.parametrize("key, cost, value", [("sharpe", 5, 2.), ("sharpe", 5, np.nan),
    ("return_pct", 5, 2.), ("return_pct", 10, 2.), ("drawdown_pct", 5, -.9), ("low_pp", 5, 0.)])
def test_either_reference_can_veto(winning, ref, key, cost, value):
    rows, ci = winning
    if key == "low_pp":
        ci.loc[ci.reference == ref, key] = value
    else:
        rows.loc[(rows.strategy == ref) & (rows.bps == cost), key] = value
    assert not decision(rows, ci, 2026)["passes"]


def test_incomplete_comparisons_fail(winning):
    rows, ci = winning
    with pytest.raises(ValueError):
        decision(pd.concat([rows, rows]), ci, 2026)
    with pytest.raises(ValueError):
        decision(rows, ci.iloc[1:], 2026)
