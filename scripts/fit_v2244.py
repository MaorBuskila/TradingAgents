"""Generate isolated annual Maor model predictions from frozen local archives."""
import argparse
from concurrent.futures import ProcessPoolExecutor
from hashlib import sha256
import json
import logging
import multiprocessing
import os
from pathlib import Path
import tempfile
import warnings

for name in ("OMP_NUM_THREADS", "OPENBLAS_NUM_THREADS", "MKL_NUM_THREADS"):
    os.environ[name] = "1"

import numpy as np
import pandas as pd

from cohort_v2243 import CAL, FIXED, sample
from compare_v21 import isolate, require
from v21_holdout import capture, features

HASHES = {
    "membership_intervals.parquet": "c6397dfba383aa5eee97caaf6bed2f4a84d6f94224c1988915651086fbe8dd9a",
    "prices.parquet": "d078a56d7b1c36ebe5119023adc65dbce778eabf29304529607d8be417e6b395",
}


def setup():
    global tmp, modules
    warnings.simplefilter("ignore", FutureWarning)
    logging.disable(logging.WARNING)
    tmp = tempfile.TemporaryDirectory()
    isolate(tmp.name)
    from tradingagents.quant_ml.optimizers import rsi_dt_optimizer, sniper_dt_optimizer
    modules = {"sniper": sniper_dt_optimizer, "rsi": rsi_dt_optimizer}


def clean(raw):
    """Mask unusable data. No interpolation or backward filling."""
    p = raw[["open", "high", "low", "close", "volume", "adj_close"]].astype(float)
    require(p.index.is_unique and p.index.is_monotonic_increasing, "Invalid dates")
    ok = np.isfinite(p).all(axis=1) & (p > 0).all(axis=1)
    ok &= (p.high >= p[["open", "close"]].max(axis=1)) & (p.low <= p[["open", "close"]].min(axis=1))
    fields = ["open", "high", "low", "close"]
    ratio = p.adj_close / p.close
    p[fields] = p[fields].mul(ratio, axis=0)
    return p[fields + ["volume"]].where(ok).rename(columns=str.title)


def predict(train, test, symbol, name):
    """Capture the unmodified optimizer before constructing evaluation features."""
    m = modules[name]
    result, models, thresholds = capture(m, name, symbol, train)
    horizon, width = (20, 60) if name == "sniper" else (10, 20)
    require(result["label_horizon"] == horizon and result["actual_fold_sizes"] == [width],
            "Unexpected calibration geometry")
    require(all(f["oos_start"] == f["is_end"] + horizon for f in result["slides"]),
            "Incorrect label purge")
    require(result["slides"][-1]["oos_end"] <= len(train) - 210 - horizon, "Calibration overflow")
    n = len(train)
    full = pd.concat([train, test], ignore_index=True)
    x, gate, atr = features(m, name, symbol, full)
    for size in (n, n + len(test)//2):
        for all_rows, prefix in zip((x, gate, atr), features(m, name, symbol, full.iloc[:size])):
            require(np.array_equal(all_rows[n-1:size], prefix[n-1:]), "Future feature revision")
    require(np.isfinite(x[n-1:]).all() and (atr[n-1:] > 0).all(), "Incomplete feature")
    a, b = [model.predict_proba(scaler.transform(x[n-1:]))[:, 1].astype(float)
            for model, scaler in models]
    flag = (a > thresholds[0]) & (b > thresholds[1]) & gate[n-1:]
    require(int(flag[0]) == result["last_signal"] and
            round(float(a[0]), 4) == result["last_prob_a"] and
            round(float(b[0]), 4) == result["last_prob_b"], "Prediction mismatch")
    audit = dict(folds=len(result["slides"]), purge=horizon, threshold_a=thresholds[0],
                 threshold_b=thresholds[1], label_end=str(train.Date.iloc[-horizon-1].date()))
    return dict(flag=flag[1:].astype(int), a=a[1:], b=b[1:],
                gate=gate[n:].astype(int), atr=atr[n:]), audit


def fit(task):
    group, year, symbol, root, archive, output = task
    output = output / group / f"{year}-{symbol}"
    summary = dict(group=group, year=year, symbol=symbol)
    days = CAL.sessions_in_range(f"{year}-01-01", f"{year}-12-31")
    cut = CAL.previous_session(days[0])
    history = CAL.sessions_in_range(cut - pd.DateOffset(years=8), cut)
    legacy = group == "fixed" and year <= 2024
    if legacy:
        data = pd.read_csv(archive / "market" / f"{symbol}.csv", parse_dates=["Date"],
                           float_precision="round_trip").set_index("Date")
        data.columns = [x.lower().replace(" ", "_") for x in data.columns]
        if year == 2008:
            history = history[1:]  # legacy archive starts on 2000-01-03
    else:
        data = pd.read_parquet(root / "prices.parquet", filters=[("ticker", "=", symbol)],
                               use_threads=False).set_index("date")
    prices = clean(data.reindex(history.append(days)))
    train = prices.loc[history].rename_axis("Date").reset_index()
    summary.update(train_days=len(train), train_bad=int(train.isna().any(axis=1).sum()),
                   fit_start=str(history[0].date()), fit_end=str(cut.date()))
    if summary["train_bad"]:
        summary.update(status="cash", reason="training OHLCV missing or invalid")
    else:
        panel = prices.loc[days].rename_axis("Date").reset_index()
        valid = panel.Close.notna().to_numpy()
        length = int(np.flatnonzero(~valid)[0]) if not valid.all() else len(panel)
        summary.update(status="fit", valid_prefix=length, valid_days=int(valid.sum()), sessions=len(days))
        # Stop issuing signals from the first invalid session. Later valid bars
        # remain available for pricing or settling an existing holding only.
        for name in (["sniper"] if legacy else ["sniper", "rsi"]):
            rows, audit = predict(train, panel.iloc[:length], symbol, name)
            for k, vals in rows.items():
                panel[name + "_" + k] = pd.Series(vals)
            summary[name] = audit
        panel.to_csv(str(output) + ".csv", index=False)
    Path(str(output) + ".json").write_text(json.dumps(summary, sort_keys=True) + "\n")
    return summary["status"]


def main():
    p = argparse.ArgumentParser(description=__doc__)
    for field in ("root", "archive", "output"):
        p.add_argument(field, type=Path)
    p.add_argument("--workers", type=int, default=5)
    p.add_argument("--phase", choices=["study", "holdout"], required=True)
    args = p.parse_args()
    for f, digest in HASHES.items():
        require(sha256((args.root / f).read_bytes()).hexdigest() == digest, "Wrong snapshot " + f)
    source = (args.archive / "inputs/validations.json").read_bytes()
    require(sha256(source).hexdigest() ==
            "58e34fe30b6859110905a49469b73430e9cb7c1839d8147a2104e8c1404e8f92",
            "Unverified legacy manifest")
    manifest = json.loads(source)
    for sym in FIXED:
        require(sha256((args.archive / "market" / (sym + ".csv")).read_bytes()).hexdigest()
                == manifest["market"][sym], "Unverified legacy input")
    years = [2025] if args.phase == "holdout" else range(2008, 2025)
    draw = sample(args.root)
    tasks = []
    for group in ("fixed", "historical"):
        (args.output / group).mkdir(exist_ok=True, parents=True)
        for y in years:
            for s in FIXED if group == "fixed" else draw.loc[draw.year == y, "ticker"]:
                tasks.append((group, y, s, args.root, args.archive, args.output))
    with ProcessPoolExecutor(args.workers, initializer=setup,
                             mp_context=multiprocessing.get_context("spawn")) as pool:
        futures = [pool.submit(fit, t) for t in tasks]
        failures = []
        for i, (t, future) in enumerate(zip(tasks, futures), 1):
            try:
                future.result()
            except Exception as exc:
                failures.append((t[:3], str(exc)))
                print("FAIL", failures[-1], flush=True)
            if i % 50 == 0:
                print(i, len(tasks), flush=True)
    require(not failures, f"{len(failures)} failures")


if __name__ == "__main__":
    main()
