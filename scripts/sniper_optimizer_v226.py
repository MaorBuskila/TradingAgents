"""Opt-in, single-worker Sniper DT experiments using screened daily OHLCV.

Call fit_v2244.setup in a fresh process before predict_variants. The native
capture helper temporarily intercepts the model and quote factories, so use
separate processes, never concurrent threads in a shared live application.
"""
from contextlib import nullcontext
from itertools import product
from unittest.mock import patch

import numpy as np
import pandas as pd

from compare_v21 import require
from sniper_features_v226 import apply_variant
from v21_holdout import capture

VARIANTS = ("baseline", "macd", "weekly", "features", "execution", "combined")
_FEATURE = dict(zip(VARIANTS, ("baseline", "macd", "weekly", "both", "baseline", "both")))
HORIZON, TRAIN, VALIDATE = 20, 750, 60
FEE = 5 / 10000


def payoffs(ohlc, atr):
    """Net return and exit index per eligible close. Exclude immature tails."""
    bars, atr = np.asarray(ohlc, float), np.asarray(atr, float)
    require(bars.shape == (len(bars), 4) and atr.shape == (len(bars),) and len(bars) > HORIZON,
            "Incomplete price window")
    op, hi, lo, close = bars.T
    require(np.isfinite(bars).all() and np.isfinite(atr).all() and (atr > 0).all()
            and (lo > 0).all() and (lo <= np.minimum(op, close)).all()
            and (hi >= np.maximum(op, close)).all(), "Invalid price or ATR")
    n = len(bars) - HORIZON
    entry = op[1:n+1]
    stop, target = entry - atr[:n], entry + 1.5 * atr[:n]
    signal = np.arange(n)
    exits = signal + HORIZON
    price = close[exits].copy()
    # Scan backwards. Earlier hits replace later exits, with opening gaps
    # first and the stop before a same-bar target when the open is inside.
    for delay in range(HORIZON, 0, -1):
        j = signal + delay
        gap = (op[j] <= stop) | (op[j] >= target)
        stopped = lo[j] <= stop
        hit = gap | stopped | (hi[j] >= target)
        fill = np.where(gap, op[j], np.where(stopped, stop, target))
        exits[hit], price[hit] = j[hit], fill[hit]
    return price * (1 - FEE) / (entry * (1 + FEE)) - 1, exits


def nonoverlap(signals, returns, exits):
    """Trade one position at a time, permitting a fresh signal at exit close."""
    wealth, count, wins, unlocked = 1., 0, 0, 0
    for i in signals:
        if i >= unlocked:
            wealth *= 1 + returns[i]
            unlocked = exits[i]
            wins += int(returns[i] > 0)
            count += 1
    return dict(validation_trades=count, validation_wins=wins,
                validation_return=float(wealth - 1), validation_signals=len(signals))


def _positions(wfo, size):
    """Require a continuous, strictly purged out-of-fold prediction sequence."""
    slides = wfo["slides"]
    require(slides and wfo["b_end"] == TRAIN, "Unexpected fixed model")
    for k, fold in enumerate(slides):
        start = k * VALIDATE
        cut = start + TRAIN
        require((fold["is_start"], fold["is_end"], fold["oos_start"], fold["oos_end"]) ==
                (start, cut, cut + HORIZON, cut + HORIZON + VALIDATE)
                and fold["oos_end"] <= size, "Unpurged or misaligned fold")
    indexes = np.arange(TRAIN + HORIZON, slides[-1]["oos_end"])
    require(all(len(wfo[k]) == len(indexes) for k in ("oos_preds_a", "oos_preds_b", "oos_grade")),
            "Missing validation predictions")
    return indexes


def rank_pairs(wfo, pairs, returns, exits):
    """Pick maximum net compound return on stitched folds. First pair wins ties."""
    idx = _positions(wfo, len(returns))
    best = None
    for a, b in pairs:
        take = (wfo["oos_preds_a"] > a) & (wfo["oos_preds_b"] > b) & wfo["oos_grade"]
        stats = nonoverlap(idx[take], returns, exits)
        if best is None or stats["validation_return"] > best["validation_return"]:
            best = dict(threshold_a=a, threshold_b=b, **stats)
    require(best is not None, "No threshold candidates")
    return dict(validation_days=len(idx), folds=len(wfo["slides"]), purge=HORIZON, **best)


def _native(sd, train, symbol, variant, returns, exits):
    """Keep the original training, label definition and threshold search."""
    build, run = sd._build_ml_features, sd._run_wfo
    captured = {}

    def features(*args, **kwargs):
        return apply_variant(build(*args, **kwargs), variant)

    def observe(*args, **kwargs):
        result = run(*args, **kwargs)
        captured.update(result)
        return result

    method = nullcontext() if variant == "baseline" else patch.object(sd, "_build_ml_features", features)
    with method, patch.object(sd, "_run_wfo", observe):
        result, models, pair = capture(sd, "sniper", symbol, train)
    # Evaluate the already-selected pair on the same trade convention for
    # diagnostics only. This step cannot change the native thresholds.
    audit = rank_pairs(captured, [pair], returns, exits)
    require(result["oos_trade_count"] == audit["validation_signals"], "Native signal mismatch")
    audit.update(objective="one_bar_sharpe", label="native_target")
    return models, audit, result


def _aligned(sd, frame, returns, exits):
    """Use net-profitable-trade labels and the native purged two-model folds."""
    data = frame.iloc[:len(returns)].copy()
    data["_forward"] = returns
    labels = pd.Series((returns > 0.).astype(int), index=data.index)
    wfo = sd._run_wfo(data, labels, data.bull_score, TRAIN, VALIDATE, HORIZON)
    audit = rank_pairs(wfo, product(sd.THRESHOLD_GRID, repeat=2), returns, exits)
    audit.update(objective="net_compound", label="net_positive", fee_bps=5)
    x = data[sd.ML_COLS].to_numpy(float)[-TRAIN:]
    y = labels.to_numpy(float)[-TRAIN:]
    scaler = sd.StandardScaler()
    model = sd._make_model(sd._spw(y))
    model.fit(scaler.fit_transform(x), y)
    return [(model, scaler), (wfo["model_b"], wfo["scaler_b"])], audit, None


def _score(frame, sd, fitted, n):
    models, audit, native = fitted
    tail = frame.iloc[n-1:]
    x = tail[sd.ML_COLS].to_numpy(float)
    gate = tail.bull_score.to_numpy() >= 5.
    atr = (tail.atr_norm * tail.Close).to_numpy(float)
    require(np.isfinite(x).all() and (atr > 0).all(), "Incomplete prediction feature")
    a, b = [model.predict_proba(scaler.transform(x))[:, 1].astype(float)
            for model, scaler in models]
    flag = (a > audit["threshold_a"]) & (b > audit["threshold_b"]) & gate
    if native is not None:
        require(int(flag[0]) == native["last_signal"] and round(float(a[0]), 4) == native["last_prob_a"]
                and round(float(b[0]), 4) == native["last_prob_b"], "Native cutoff mismatch")
    return dict(flag=flag[1:].astype(int), a=a[1:], b=b[1:], gate=gate[1:].astype(int), atr=atr[1:]), audit


def predict_variants(train, test, symbol):
    """Return {variant: (daily arrays, JSON audit)} for one contiguous ticker."""
    from fit_v2244 import modules
    sd = modules["sniper"]
    n, warm = len(train), sd.WARMUP_BARS
    require(n >= warm + 2*HORIZON + TRAIN + VALIDATE, "Insufficient training history")
    require(sd.THRESHOLD_GRID == [.50, .55, .60, .65], "Unexpected grid")
    full = pd.concat([train, test], ignore_index=True) if len(test) else train.copy()
    dates = pd.DatetimeIndex(full.Date)
    require(not dates.hasnans and dates.is_monotonic_increasing and dates.is_unique, "Invalid chronology")
    source = sd._build_ml_features(train.copy(), symbol=symbol)
    base = source.iloc[warm:]
    returns, exits = payoffs(base[["Open", "High", "Low", "Close"]], base.atr_norm * base.Close)
    fitted, prefixes = {}, {}
    for name in VARIANTS:
        variant = _FEATURE[name]
        if variant not in prefixes:
            prefix = apply_variant(source, variant).iloc[warm:]
            require(np.isfinite(prefix[sd.ML_COLS].to_numpy(float)).all(), "Invalid training feature")
            prefixes[variant] = prefix
        if name in ("execution", "combined"):
            trained = _aligned(sd, prefixes[variant], returns, exits)
        else:
            trained = _native(sd, train, symbol, variant, returns, exits)
        trained[1].update(label_end=str(dates[n-HORIZON-1].date()),
                          fit_end=str(dates[n-1].date()), feature_variant=variant)
        fitted[name] = trained

    # The evaluation bars are first passed to the feature builder only after
    # all six calibrations have completed. Verify the full usable prefix.
    extended = sd._build_ml_features(full, symbol=symbol)
    mid = n + len(test)//2
    halfway = sd._build_ml_features(full.iloc[:mid].copy(), symbol=symbol) if mid > n else None
    seen = {}
    for key, prefix in prefixes.items():
        frame = apply_variant(extended, key)
        if halfway is not None:
            prefix = apply_variant(halfway, key).iloc[warm:]
            require(prefix.iloc[:n-warm][sd.ML_COLS].equals(prefixes[key][sd.ML_COLS]),
                    "Post-cutoff input revised training")
        cols = sd.ML_COLS + ["Close"]
        require(frame.iloc[warm:mid][cols].equals(prefix[cols]), "Future feature revision")
        seen[key] = frame
    return {name: _score(seen[_FEATURE[name]], sd, fitted[name], n) for name in VARIANTS}
