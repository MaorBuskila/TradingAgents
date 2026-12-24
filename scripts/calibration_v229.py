"""Fit the four predeclared Sniper DT arms on the frozen v22.6 panel."""
import argparse
from concurrent.futures import ProcessPoolExecutor
from hashlib import sha256
from itertools import product
import json
import multiprocessing
from pathlib import Path
from unittest.mock import patch

from fit_v2244 import HASHES, setup
from compare_v21 import require
from panel_v226 import bars, dates, history, selection
from sniper_optimizer_v226 import HORIZON, TRAIN, VALIDATE, _positions, nonoverlap, payoffs
from v21_holdout import capture

import numpy as np
import pandas as pd

ARMS = {
    "baseline": ("native_target", "one_bar_sharpe"),
    "labels": ("net_positive", "one_bar_sharpe"),
    "ranking": ("native_target", "net_compound"),
    "execution": ("net_positive", "net_compound"),
}


def grid(sd, wfo, one_bar, pay, exits, objective):
    indexes = _positions(wfo, len(pay))
    pa, pb, labels, gate = (wfo[key] for key in ("oos_preds_a", "oos_preds_b", "oos_labels", "oos_grade"))
    forward = one_bar[indexes]
    require(np.isfinite(forward).all(), "Invalid one-bar validation returns")
    best = None
    require(sd.THRESHOLD_GRID == [.50, .55, .60, .65], "Unexpected thresholds")
    for a, b in product(sd.THRESHOLD_GRID, repeat=2):
        selected = (pa > a) & (pb > b) & gate
        trades = nonoverlap(indexes[selected], pay, exits)
        sharpe, _, count = sd._oos_dual(pa, pb, a, b, labels, forward, gate)
        require(count == trades["validation_signals"], "Mismatched one-bar and trade signal sets")
        value = sharpe if objective == "one_bar_sharpe" else trades["validation_return"]
        if best is None or value > best["objective_value"]:
            best = dict(threshold_a=a, threshold_b=b, objective_value=value,
                        one_bar_sharpe=sharpe, **trades)
    return dict(validation_days=len(indexes), folds=len(wfo["slides"]), purge=HORIZON, **best)


def fit_labels(sd, train, frame, symbol, pay):
    native_wfo = {}
    run = sd._run_wfo

    def retain(*args, **kwargs):
        folds = run(*args, **kwargs)
        native_wfo.update(folds)
        return folds

    with patch.object(sd, "_run_wfo", retain):
        reference, original, thresholds = capture(sd, "sniper", symbol, train)
    eligible = frame.iloc[:len(pay)].copy()
    labels = pd.Series((pay > 0).astype(int), index=eligible.index)
    # Model fits consume these binary labels. Performance returns for each
    # objective are computed independently by grid() from the same predictions.
    net_wfo = run(eligible, labels, eligible.bull_score, TRAIN, VALIDATE, HORIZON)
    x, y = eligible[sd.ML_COLS].to_numpy(float)[-TRAIN:], labels.to_numpy(float)[-TRAIN:]
    a_scaler = sd.StandardScaler()
    a_model = sd._make_model(sd._spw(y))
    a_model.fit(a_scaler.fit_transform(x), y)
    net = [(a_model, a_scaler), (net_wfo["model_b"], net_wfo["scaler_b"])]
    require(np.array_equal(_positions(native_wfo, len(pay)), _positions(net_wfo, len(pay))) and
            np.array_equal(native_wfo["oos_grade"], net_wfo["oos_grade"]),
            "Different validation dates or native grade")
    return {"native_target": (native_wfo, original), "net_positive": (net_wfo, net)}, reference, thresholds


def predict(train, test, symbol):
    from fit_v2244 import modules

    sd = modules["sniper"]
    n, warm = len(train), sd.WARMUP_BARS
    require(warm == 210 and n >= warm + 2*HORIZON + TRAIN + VALIDATE, "Incomplete training window")
    frame = sd._build_ml_features(train.copy(), symbol=symbol).iloc[warm:]
    require(np.isfinite(frame[sd.ML_COLS].to_numpy(float)).all(), "Invalid training features")
    pay, exits = payoffs(frame[["Open", "High", "Low", "Close"]], frame.atr_norm * frame.Close)
    one_bar = frame.Close.pct_change(fill_method=None).shift(-1).to_numpy()
    fits, native, thresholds = fit_labels(sd, train, frame, symbol, pay)
    require(np.array_equal(one_bar[_positions(fits["native_target"][0], len(pay))],
                           fits["native_target"][0]["oos_returns"]), "Native return definition changed")
    audits = {}
    for name, (label, objective) in ARMS.items():
        wfo, _ = fits[label]
        audit = grid(sd, wfo, one_bar, pay, exits, objective)
        audits[name] = dict(audit, label=label, objective=objective, feature_variant="baseline",
                            label_end=train.Date.iloc[-HORIZON-1].date().isoformat(),
                            fit_end=train.Date.iloc[-1].date().isoformat())
        if label == "net_positive":
            audits[name]["fee_bps"] = 5
    require((audits["baseline"]["threshold_a"], audits["baseline"]["threshold_b"]) == thresholds,
            "Native cutoff mismatch")

    full = pd.concat([train, test], ignore_index=True)
    calendar = pd.DatetimeIndex(full.Date)
    require(calendar.is_monotonic_increasing and calendar.is_unique, "Invalid forecast chronology")
    features = sd._build_ml_features(full, symbol=symbol)
    cols = [*sd.ML_COLS, "Close"]
    require(features.iloc[warm:n][cols].equals(frame[cols]), "Evaluation revised training features")
    midpoint = n + len(test)//2
    if midpoint > n:
        prefix = sd._build_ml_features(full.iloc[:midpoint].copy(), symbol=symbol)
        require(features.iloc[warm:midpoint][cols].equals(prefix.iloc[warm:][cols]),
                "Future data revised evaluation prefix")
    tail = features.iloc[n-1:]
    x = tail[sd.ML_COLS].to_numpy(float)
    atr = (tail.atr_norm * tail.Close).to_numpy(float)
    gate = tail.bull_score.to_numpy() >= 5.
    require(np.isfinite(x).all() and np.isfinite(atr).all() and (atr > 0).all(), "Invalid test features")
    probabilities = {
        label: [model.predict_proba(scaler.transform(x))[:, 1].astype(float) for model, scaler in models]
        for label, (_, models) in fits.items()
    }
    rows = {}
    for name, (label, _) in ARMS.items():
        a, b = probabilities[label]
        config = audits[name]
        flag = (a > config["threshold_a"]) & (b > config["threshold_b"]) & gate
        if name == "baseline":
            require(int(flag[0]) == native["last_signal"] and round(float(a[0]), 4) == native["last_prob_a"]
                    and round(float(b[0]), 4) == native["last_prob_b"], "Native prediction mismatch")
        rows[name] = dict(a=a[1:], b=b[1:], flag=flag[1:].astype(int),
                          gate=gate[1:].astype(int), atr=atr[1:])
    return rows, audits


def fit_one(task):
    root, year, symbol, reference = task
    training, evaluation = history(year), dates(year)
    frame = bars(root, symbol, training.append(evaluation))
    train = frame.iloc[:len(training)]
    test = frame.iloc[len(training):].reset_index(drop=True)
    missing = int(train.Close.isna().sum())
    eligible = missing == 0
    n = int(test.Close.notna().cumprod().sum()) if eligible else 0
    record = dict(symbol=symbol, year=year, train_bad=missing, train_days=len(training),
                  fit_start=training[0].date().isoformat(), fit_end=training[-1].date().isoformat(),
                  valid_prefix=n, eligible=eligible)
    require(all(reference[key] == val for key, val in record.items()), f"Frozen cohort mismatch for {symbol}")
    panel = test.copy() if eligible else pd.DataFrame({"Date": evaluation})
    panel["symbol"], panel["eligible"] = symbol, eligible
    if eligible:
        daily, audit = predict(train.copy(), test.iloc[:n].copy(), symbol)
        for arm in ARMS:
            record[arm] = audit[arm]
            for field, values in daily[arm].items():
                require(values.shape == (n,), f"Invalid forecast count for {symbol}")
                panel[f"{arm}_{field}"] = pd.Series(values)
        for arm in ("baseline", "execution"):
            require(all(audit[arm][key] == value for key, value in reference[arm].items()),
                    f"Archived {arm} calibration audit changed for {symbol}")
    return panel, record


def fit(root, reference, output, year, workers):
    for name, digest in HASHES.items():
        require(sha256((root / name).read_bytes()).hexdigest() == digest, "Archive hash " + name)
    picks = selection(pd.read_parquet(root / "membership_intervals.parquet"), year)
    expected = picks.ticker.tolist()
    old = json.loads((reference / "audit.json").read_text())
    require([r["symbol"] for r in old] == expected and
            pd.read_csv(reference / "draw.csv").ticker.tolist() == expected, "Wrong frozen sample")
    output.mkdir(parents=True, exist_ok=False)
    spy = bars(root, "SPY", dates(year))
    old_spy = pd.read_csv(reference / "SPY.csv", parse_dates=["Date"], float_precision="round_trip")
    require(spy.equals(old_spy), "Frozen benchmark bars changed")
    spy.to_csv(output / "SPY.csv", index=False)
    picks.to_csv(output / "draw.csv", index=False)
    old_panel = pd.read_parquet(reference / "panel.parquet")
    with ProcessPoolExecutor(workers, initializer=setup,
                             mp_context=multiprocessing.get_context("spawn")) as pool:
        panels, audits = [], []
        tasks = [(root, year, record["symbol"], record) for record in old]
        for i, (tape, record) in enumerate(pool.map(fit_one, tasks), 1):
            # Native and execution arms may differ only in audit keys added for
            # this experiment. The old forecast and fill tapes must match exactly.
            arm_columns = [f"{arm}_{field}" for arm in ("baseline", "execution")
                           for field in ("a", "b", "flag", "gate", "atr")]
            fields = ["Open", "High", "Low", "Close", "Volume", *arm_columns]
            actual = tape.reindex(columns=fields).to_numpy(float)
            prior = old_panel.loc[old_panel.symbol.eq(record["symbol"]), fields].to_numpy(float)
            require(np.array_equal(actual, prior, equal_nan=True), f"Prior tape drift: {record['symbol']}")
            panels.append(tape)
            audits.append(record)
            if i % 10 == 0:
                print(year, i, flush=True)
    pd.concat(panels, ignore_index=True).to_parquet(output / "panel.parquet", index=False)
    (output / "audit.json").write_text(json.dumps(audits, allow_nan=False, indent=2)+"\n", encoding="utf-8")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    for parameter in ("root", "reference", "output"):
        parser.add_argument(parameter, type=Path)
    parser.add_argument("--year", type=int, default=2026, choices=[2025, 2026])
    parser.add_argument("--workers", type=int, default=5)
    fit(**vars(parser.parse_args()))
