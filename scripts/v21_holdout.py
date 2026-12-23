"""Frozen-model holdout. Keep v21 actions and experimental LONG flags separate."""
from inspect import signature
from unittest.mock import patch
import numpy as np
import pandas as pd
from compare_v21 import reference, require

TEST_DAYS = 252
RESERVE = 20


def boundaries(df):
    pos = len(df) - TEST_DAYS - RESERVE - 1
    require(pos >= 1399, "Insufficient training history")
    origin = df.Date.iloc[pos]
    start = origin - pd.DateOffset(years=8)
    require(df.Date.iloc[0] <= start, "Need an eight-year training window")
    sample = df[df.Date >= start].reset_index(drop=True)
    n = len(sample) - TEST_DAYS - RESERVE
    require(sample.Date.iloc[n-1] == origin, "Wrong cutoff")
    return sample, n


def capture(module, name, symbol, df):
    """Call native trainer. Retain fitted objects, full precision cutoffs and audit folds."""
    from tradingagents.quant_ml.optimizers import rsi_dt_optimizer as rd
    day = df.Date.iloc[-1].date().isoformat()
    fitter = getattr(module, "run_"+name+"_dt_optimizer")
    native_scaler, make = module.StandardScaler, module._make_model
    models, scalers, quantiles = [], [], []
    original_quantile = rd._rolling_quantile

    def fit(*a, **kw):
        models.append(make(*a, **kw))
        return models[-1]

    def scale(*a, **kw):
        scalers.append(native_scaler(*a, **kw))
        return scalers[-1]

    def quantile(*a, **kw):
        quantiles.append(original_quantile(*a, **kw))
        return quantiles[-1]

    with patch.object(module, "yf_retry", lambda f: df.set_index("Date").copy()), \
         patch.object(module, "StandardScaler", scale), patch.object(module, "_make_model", fit), \
         patch.object(rd, "_rolling_quantile", quantile), patch.object(rd, "_sentiment_today", lambda s: None):
        result = fitter(symbol, day)
    for key in ("tp_mult", "sl_mult"):
        result.setdefault(key, signature(fitter).parameters[key].default)
    folds = result["slides"]
    require(result["signal_date"] == day and not result["cache_hit"], "Wrong model snapshot")
    require(len(models) == len(scalers) == len(folds)+2 and folds, "Unexpected fit sequence")
    horizon = result["label_horizon"]
    end = 0
    widths = []
    for f in folds:
        require(f["oos_start"] >= max(f["is_end"], folds[0]["is_end"]) + horizon,
                "Calibration label leakage")
        require(f["oos_start"] >= end and f["oos_end"] > f["oos_start"], "Overlapping or empty fold")
        end = f["oos_end"]
        widths.append(end-f["oos_start"])
    result["actual_fold_sizes"] = sorted(set(widths))
    result["calibration_rows"] = sum(widths)
    result["input_bars"] = len(df)
    result["input_start"] = df.Date.iloc[0].date().isoformat()
    thresholds = tuple(quantiles) if name == "rsi" else (result["threshold_a"], result["threshold_b"])
    require(tuple(round(t,4) for t in thresholds) == (result["threshold_a"], result["threshold_b"]),
            "Rounded and actual cutoffs disagree")
    return result, [(models[i], scalers[i]) for i in (-1,0)], thresholds


def features(module, name, symbol, df):
    if name == "rsi":
        data = module._build_features(df.set_index("Date"), 14).reset_index(drop=True)
        veto = data.price > data.ema200
        atr = data.atr_14
    else:
        data = module._build_ml_features(df.copy(), symbol=symbol)
        veto = data.bull_score >= 5
        atr = data.atr_norm * data.Close
    return data[module.ML_COLS].to_numpy(dtype=float), veto.to_numpy(), atr.to_numpy()


def barrier(df, i, atr, horizon, tp, sl):
    """Exclude the entry bar. Tag ambiguous same-day touches explicitly."""
    require(i+horizon < len(df) and np.isfinite(atr) and atr > 0, "Missing outcome data")
    close = df.Close.iloc[i]
    upper, lower = close + tp*atr, close - sl*atr
    for row in df.iloc[i+1:i+horizon+1].itertuples():
        if row.High >= upper:
            return "both" if row.Low <= lower else "target"
        if row.Low <= lower:
            return "stop"
    return "timeout"


def describe(rows):
    def count(test):
        sample = [r for r in rows if test(r)]
        return dict(count=len(sample), target=sum(r["result"]=="target" for r in sample),
                    both=sum(r["result"]=="both" for r in sample),
                    stop=sum(r["result"]=="stop" for r in sample),
                    timeout=sum(r["result"]=="timeout" for r in sample))
    return dict(all=count(lambda r: True), v21_buy=count(lambda r: r["v21"]=="BUY"),
                dt_long=count(lambda r: r["long"]),
                intersection=count(lambda r: r["v21"]=="BUY" and r["long"]),
                long_on_sell=sum(r["v21"]=="SELL" and r["long"] for r in rows))


def compare(engine, item, df):
    from tradingagents.quant_ml.optimizers import rsi_dt_optimizer as rd, sniper_dt_optimizer as sd
    sample, n = boundaries(df)
    symbol, group = item["symbol"], item["group"]
    evaluation = sample.iloc[:n+TEST_DAYS]
    refs = reference(engine, evaluation, list(range(n+1, n+TEST_DAYS+1)))
    # The latest snapshot is a separate, post-test diagnostic, never used to fit the holdout.
    latest = df[df.Date >= df.Date.iloc[-1]-pd.DateOffset(years=8)].reset_index(drop=True)
    js_latest = reference(engine, latest, [len(latest)])[0]
    summary = dict(symbol=symbol, group=group, frozen_at=str(sample.Date.iloc[n-1].date()),
                   first=str(sample.Date.iloc[n].date()), last=str(evaluation.Date.iloc[-1].date()),
                   reserved=RESERVE, js_latest=js_latest)
    all_rows = []
    for name, module in (("rsi",rd), ("sniper",sd)):
        result, models, thresholds = capture(module, name, symbol, sample.iloc[:n])
        require(result["label_horizon"] <= RESERVE, "Insufficient future outcome reserve")
        x, veto, atr = features(module, name, symbol, evaluation)
        # Check feature stability against independent prefixes, including the fitting endpoint.
        for size in (n, n+1, n+TEST_DAYS//2):
            fx, fv, fa = features(module, name, symbol, evaluation.iloc[:size])
            require(np.array_equal(x[size-1], fx[-1]) and veto[size-1]==fv[-1] and atr[size-1]==fa[-1],
                    "Features changed when future prices arrived")
        require(np.isfinite(x[n-1:]).all(), "Invalid holdout features")
        pa, pb = [m.predict_proba(s.transform(x[n-1:]))[:,1].astype(float) for m,s in models]
        gate = (pa > thresholds[0]) & (pb > thresholds[1]) & veto[n-1:]
        require(int(gate[0]) == result["last_signal"] and round(float(pa[0]),4)==result["last_prob_a"]
                and round(float(pb[0]),4)==result["last_prob_b"], "Cannot reproduce native prediction")
        rows = []
        for j, ref in enumerate(refs, 1):
            i = n+j-1
            rows.append(dict(group=group, symbol=symbol, model=name, date=str(sample.Date.iloc[i].date()),
                             v21=ref[name]["action"], long=int(gate[j]), gate_ok=bool(veto[i]),
                             prob_a=float(pa[j]), prob_b=float(pb[j]), threshold_a=thresholds[0],
                             threshold_b=thresholds[1], horizon=result["label_horizon"],
                             result=barrier(sample, i, atr[i], result["label_horizon"],
                                            result["tp_mult"], result["sl_mult"])))
        last, _, _ = capture(module, name, symbol, latest)
        summary[name] = dict(training=result, latest=last, holdout=describe(rows))
        all_rows.extend(rows)
    return summary, all_rows
