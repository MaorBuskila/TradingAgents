"""Economic Sniper calibration, independently checked against portfolio playback."""
import json
from pathlib import Path
import sys

import numpy as np
import pandas as pd
import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
import fit_v2244
from replay_v2245 import sleeve
from sniper_optimizer_v226 import FEE, VARIANTS, nonoverlap, payoffs, predict_variants, rank_pairs


def prices(n=21):
    return np.tile([100., 101., 99., 100.], (n, 1))


@pytest.mark.parametrize("event,day,price", [
    ("target", 1, 103.), ("both", 1, 98.), ("late_gap_down", 2, 90.),
    ("late_gap_up", 2, 112.), ("timeout", 20, 100.5), ("tiny_gain", 20, 100.05),
])
def test_execution_order_fee_and_tail(event, day, price):
    x = prices()
    x[0] = [70, 71, 69, 70]  # signal close differs sharply from next open
    if event == "target":
        x[1, 1] = 104
    elif event == "both":
        x[1] = [100, 104, 97, 101]
    elif event.startswith("late_gap"):
        x[2] = [price, 118, 85, 100]
    else:
        x[-1, 3] = price
    atr = np.full(len(x), 50.)
    atr[0] = 2.
    r, exits = payoffs(x, atr)
    assert len(r) == 1 and exits.tolist() == [day]
    assert r[0] == pytest.approx(price * (1 - FEE) / (100 * (1 + FEE)) - 1)
    if event == "tiny_gain":
        assert r[0] < 0


@pytest.mark.parametrize("case", ["nan", "bad_atr", "short", "bad_price"])
def test_bad_inputs_rejected(case):
    x, a = prices(), np.ones(21)
    if case == "nan":
        x[2, 0] = np.nan
    elif case == "bad_atr":
        a[0] = 0
    elif case == "short":
        x, a = x[:-1], a[:-1]
    else:
        x[0, 1] = x[0, 3] - 1
    with pytest.raises(ValueError):
        payoffs(x, a)


def test_reentry_at_exit_close_and_compounding():
    returns = np.array([.1, .5, -.1, .75])
    stats = nonoverlap(np.arange(4), returns, np.array([2, 2, 4, 4]))
    assert stats["validation_trades"] == 2 and stats["validation_wins"] == 1
    assert stats["validation_return"] == pytest.approx(1.1 * .9 - 1)


def test_rolling_validation_against_existing_trade_ledger():
    rng = np.random.default_rng(2262)
    n = 1200
    op = np.exp(rng.normal(0., .02, n).cumsum()) * 100
    close = op * np.exp(rng.normal(0., .016, n))
    bars = np.column_stack([op, np.maximum(op, close) * 1.005,
                            np.minimum(op, close) * .995, close])
    atr = close * np.exp(rng.normal(-3., .7, n))
    r, exits = payoffs(bars, atr)
    for p in (.07, .33, 1.):
        flags = np.zeros(n)
        flags[:len(r)] = rng.random(len(r)) < p
        selected = np.flatnonzero(flags)
        stats = nonoverlap(selected, r, exits)
        ledger = []
        nav, _, _, counts = sleeve("SYMBOL", list(range(n)), np.c_[bars, atr, flags], "sniper",
                                   10000., np.zeros(n), FEE, ledger=ledger)
        assert stats["validation_return"] == pytest.approx(nav[-1]/10000 - 1, abs=1e-12)
        assert counts[2] == stats["validation_trades"]
        assert counts[3] == stats["validation_wins"]
        for row in ledger:
            assert row["exit_day"] == exits[row["signal"]]


def folds():
    return dict(b_end=750, slides=[dict(is_start=i, is_end=i+750, oos_start=i+770, oos_end=i+830)
                                   for i in (0, 60)], oos_preds_a=np.full(120, .55),
                oos_preds_b=np.full(120, .7), oos_grade=np.ones(120, bool))


def test_optimization_uses_net_returns_and_preserves_state_across_folds():
    w = folds()
    w["oos_preds_a"][[59, 60, 68, 80]] = .6
    w["oos_grade"][80] = False
    r = np.full(890, -.01)
    r[[829, 830, 838, 850]] = [.03, -.25, -.25, -.1]
    x = np.arange(len(r)) + 10
    best = rank_pairs(w, [(.50, .50), (.55, .50), (.55, .65), (.60, .50)], r, x)
    assert (best["threshold_a"], best["threshold_b"]) == (.55, .50)
    assert best["validation_signals"] == 3 and best["validation_trades"] == 1
    assert best["validation_return"] == pytest.approx(.03)
    assert rank_pairs(w, [(.60, .50)], r, x)["validation_trades"] == 0


@pytest.mark.parametrize("what", ["overlap", "wrong_gap", "model_b", "overflow", "short"])
def test_reject_fold_leakage_or_missing_predictions(what):
    w = folds()
    n = 890
    if what == "overlap":
        w["slides"][1]["oos_start"] -= 1
    elif what == "wrong_gap":
        w["slides"][0]["is_end"] += 1
    elif what == "model_b":
        w["b_end"] += 1
    elif what == "overflow":
        n -= 1
    else:
        w["oos_grade"] = w["oos_grade"][:-1]
    with pytest.raises(ValueError):
        rank_pairs(w, [(.50, .50)], np.ones(n), np.arange(n) + 1)


def test_native_parity_and_unseen_bars_do_not_change_training(monkeypatch):
    from tradingagents.quant_ml.optimizers import sniper_dt_optimizer as sd

    monkeypatch.setattr(fit_v2244, "modules", {"sniper": sd}, raising=False)
    for method in ("get_ema_params", "get_rsi_params", "get_macd_params"):
        monkeypatch.setattr(sd, method, lambda *args, **kw: None)
    rng = np.random.default_rng(226)
    n = 1160
    c = np.exp(rng.normal(0., .02, n).cumsum()) * 100
    frame = pd.DataFrame(dict(Date=pd.bdate_range(end="2024-12-31", periods=n), Open=c,
                              High=c*1.012, Low=c*.988, Close=c,
                              Volume=rng.integers(1000, 50000, n)))
    train, test = frame.iloc[:-36], frame.iloc[-36:]
    original, meta = fit_v2244.predict(train, test, "SYN", "sniper")
    variants = predict_variants(train, test, "SYN")
    assert tuple(variants) == VARIANTS
    for field, a in original.items():
        np.testing.assert_array_equal(variants["baseline"][0][field], a)
    assert all(variants["baseline"][1][k] == v for k, v in meta.items())
    for length in (0, 11):
        prefix = predict_variants(train, test.iloc[:length], "SYN")
        for name, (rows, audit) in variants.items():
            json.dumps(audit, allow_nan=False)
            assert prefix[name][1] == audit
            for field, values in rows.items():
                np.testing.assert_array_equal(prefix[name][0][field], values[:length])
            expected = ((rows["a"] > audit["threshold_a"]) &
                        (rows["b"] > audit["threshold_b"]) & (rows["gate"] == 1))
            np.testing.assert_array_equal(expected, rows["flag"])
            assert audit["validation_trades"] <= audit["validation_signals"]
            assert audit["label_end"] == str(train.Date.iloc[-21].date())
            assert audit["objective"] == ("net_compound" if name in ("execution", "combined")
                                          else "one_bar_sharpe")
    with pytest.raises(ValueError, match="chronology"):
        predict_variants(train, train.tail(1), "SYN")
