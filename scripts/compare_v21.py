"""Offline comparison of pinned v21 JS with isolated development Python signals."""
import argparse
from functools import lru_cache
from importlib.metadata import version
from collections import Counter
import csv
from datetime import date
import hashlib
import json
import logging
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
from unittest.mock import patch

import exchange_calendars as xc
import numpy as np
import pandas as pd

ROOT = Path(__file__).resolve().parents[1]
ENGINE_SHA = "aefe78b67fb167fdd3b9826cdb1e9bb7b885ea88daed66cdb4877a57a0ceb0bc"
FIELDS = {"action": "action", "bull": "bull_score", "bear": "bear_score",
          "gradeBull": "bull_grade", "gradeBear": "bear_grade", "volRegime": "vol_regime",
          "htfBias": "htf_bias", "lastRsi": "last_rsi", "minScore": "min_score",
          "fast": "ema_fast", "slow": "ema_slow", "trend": "ema_trend",
          "sl": "stop_loss", "tp1": "tp1", "tp2": "tp2", "tp3": "tp3"}
RSI = {"action": "action", "value": "current_rsi", "zone": "rsi_zone",
       "period": "period", "upper": "overbought", "lower": "oversold"}
# Invoke exactly the pinned compute() for each prefix. No I/O by the engine.
JS = """
import {readFileSync} from 'node:fs';
import {pathToFileURL} from 'node:url';
const {compute} = await import(pathToFileURL(process.argv[1]));
const {bars, ends} = JSON.parse(readFileSync(0,'utf8'));
console.log(JSON.stringify(ends.map(n => compute(bars.slice(0,n)))));
"""


def require(condition, reason):
    if not condition:
        raise ValueError(reason)


@lru_cache(maxsize=4)
def sessions(start_year, end_year):
    return xc.get_calendar("XNYS", start=f"{start_year}-01-01", end=f"{end_year}-12-31")


def frame(bars):
    require(len(bars) >= 80, "Need 80 bars")
    for b in bars:
        d = date.fromisoformat(b["date"])
        require(d.isoformat() == b["date"] and d.weekday() < 5, "Invalid session")
        o, h, low, c, v = (b[k] for k in ("open", "high", "low", "close", "volume"))
        require(all(type(x) in (int, float) and np.isfinite(x) and x > 0 for x in (o,h,low,c,v))
                and low <= min(o, c) <= max(o, c) <= h and int(v) == v, "Invalid OHLCV")
    df = pd.DataFrame(bars)[["date", "open", "high", "low", "close", "volume"]].rename(columns=str.title)
    df["Date"] = pd.to_datetime(df.Date)
    require(df.Date.is_unique and df.Date.is_monotonic_increasing, "Unordered or duplicate date")
    start, end = df.Date.iloc[0], df.Date.iloc[-1]
    expected = sessions(start.year, end.year).sessions_in_range(start, end)
    require(pd.DatetimeIndex(df.Date).equals(expected), "Missing or extra market session")
    return df


def reference(engine, df, ends):
    require(hashlib.sha256(engine.read_bytes()).hexdigest() == ENGINE_SHA, "Wrong v21 engine")
    require(all(80 <= n <= len(df) for n in ends), "Invalid prefix")
    records = df.rename(columns=str.lower).to_dict(orient="records")
    for b in records:
        b["date"] = b["date"].date().isoformat()
    payload = json.dumps(dict(bars=records, ends=ends), allow_nan=False)
    res = subprocess.run(["node", "--input-type=module", "-e", JS, str(engine.resolve())],
                         input=payload, text=True, capture_output=True, check=True, timeout=180)
    rows = json.loads(res.stdout)
    require(len(rows) == len(ends), "Incomplete JS reference")
    return rows


def differences(js, py, keys):
    return {k: [js[k], py[v]] for k, v in keys.items() if js[k] != py[v]}


def technical(engine, item, df):
    from tradingagents.quant_ml.signals import rsi_signal as rs, sniper_signal as sn
    symbol = item["symbol"]
    ends = list(range(80, len(df)+1))
    refs = reference(engine, df, ends)
    out, gaps = [], []
    # Compute sensitivity to alternative warm-ups independently from the parity score.
    full = rs._calc_rsi(df.Close, 14)
    for n, ref in zip(ends, refs):
        day = df.Date.iloc[n-1]
        iso = day.date().isoformat()
        prefix = df.iloc[:n].copy()
        anchor = day - pd.Timedelta(days=120)
        matched = prefix[prefix.Date >= anchor].reset_index(drop=True)
        with patch.object(rs, "_load_recent_prices", return_value=matched), \
             patch.object(sn, "_load_price", return_value=prefix):
            r = rs.compute_rsi_signal(symbol, iso)
            s = sn.compute_sniper_signal(symbol, iso)
        require(not (r["error"] or s["error"] or r["using_cached"]), "Invalid Python result")
        require(s["ema_oos_sharpe"] is None and s["threshold_a"] is None, "Cache pollution")
        errors = {kind: diff for kind, diff in
                  (("rsi", differences(ref["rsi"], r, RSI)),
                   ("sniper", differences(ref["sniper"], s, FIELDS))) if diff}
        if errors:
            gaps.append(dict(date=iso, errors=errors))
        # If the loader is run on the morning after the NY close, midnight
        # bars at the exact -120d cutoff can fall outside the timestamp window.
        next_window = prefix[prefix.Date > anchor + pd.Timedelta(days=1)]
        morning = float(rs._calc_rsi(next_window.Close, 14).iloc[-1])
        out.append(dict(group=item["group"], symbol=symbol, date=iso, n=n, rsi_rows=len(matched),
                        close=float(prefix.Close.iloc[-1]), js_rsi=ref["rsi"]["value"],
                        py_rsi=r["current_rsi"], js_rsi_action=ref["rsi"]["action"],
                        py_rsi_action=r["action"], js_sniper=ref["sniper"]["action"],
                        py_sniper=s["action"], js_bull=ref["sniper"]["bull"],
                        py_bull=s["bull_score"], js_bear=ref["sniper"]["bear"],
                        py_bear=s["bear_score"], full_rsi=round(float(full.iloc[n-1]), 2),
                        full_action=rs._classify_signal(float(full.iloc[n-1]), 70, 30),
                        morning_rsi=round(morning, 2), morning_action=rs._classify_signal(morning, 70, 30),
                        different_fields=sum(len(v) for v in errors.values())))
    if "stored" in item:
        last = out[-1]
        saved = item["stored"]
        require(saved["close"] == last["close"] and
                saved["rsi"] == [last["js_rsi_action"], last["js_rsi"]] and
                saved["sniper"] == [last["js_sniper"], last["js_bull"], last["js_bear"]],
                "v21 stored output does not match replay")
    return dict(group=item["group"], symbol=symbol, days=len(out), first=out[0]["date"], last=out[-1],
                stored_checked="stored" in item, fields=len(out)*(len(FIELDS)+len(RSI)), differences=gaps,
                rsi_counts=dict(Counter(x["js_rsi_action"] for x in out)),
                sniper_counts=dict(Counter(x["js_sniper"] for x in out)),
                sensitivity={opt:dict(values=sum(x[opt+"_rsi"] != x["js_rsi"] for x in out),
                                      actions=sum(x[opt+"_action"] != x["js_rsi_action"] for x in out))
                             for opt in ("full", "morning")}), out


def isolate(tmp):
    # Several legacy cache modules initialize their DBs at import time.
    # Copy Python only, before any import, even if the caller has existing caches.
    require(not any(k.split('.')[0] == "tradingagents" for k in sys.modules), "Run in a fresh process")
    path = Path(tmp) / "tradingagents"
    for f in (ROOT / "tradingagents").rglob("*.py"):
        dest = path / f.relative_to(ROOT / "tradingagents")
        dest.parent.mkdir(parents=True, exist_ok=True)
        shutil.copyfile(f, dest)
    Path(tmp, "pyproject.toml").touch()
    sys.path.insert(0, tmp)
    from tradingagents.dataflows import rsi_cache, macd_cache, ema_cache, sniper_cache, rsi_dt_cache
    for mod in (rsi_cache, macd_cache, ema_cache, sniper_cache, rsi_dt_cache):
        require(mod._DB_PATH.resolve().is_relative_to(tmp), "Cache path escaped sandbox")


def run(args):
    raw = args.series.read_bytes()
    inputs = json.loads(raw)
    packages = ("pandas", "numpy", "scikit-learn", "exchange-calendars")
    optimizers = ROOT / "tradingagents" / "quant_ml" / "optimizers"
    fingerprints = {f.name: hashlib.sha256(f.read_bytes()).hexdigest()
                    for f in sorted(optimizers.glob("*_dt_optimizer.py"))}
    report = dict(version="22.4", reference_sha256=ENGINE_SHA, optimizer_sha256=fingerprints,
                  packages={k: version(k) for k in packages},
                  series_sha256=hashlib.sha256(raw).hexdigest(), recent=[], long=[])
    data = {"recent": [], "long": []}
    seen = set()
    for item in inputs:
        key = item["group"], item["symbol"]
        require(key not in seen, "Duplicate sample")
        seen.add(key)
        mode = item["profile"]
        require(mode in data, "Unknown profile")
        if args.profile not in ("all", mode):
            continue
        df = frame(item["bars"])
        print(mode, *key, len(df), flush=True)
        if mode == "long":
            import xgboost
            report["packages"]["xgboost"] = xgboost.__version__
            from v21_holdout import compare
            summary, rows = compare(args.engine, item, df)
        else:
            summary, rows = technical(args.engine, item, df)
        report[mode].append(summary)
        data[mode].extend(rows)
    require(any(data.values()), "No cases")
    args.output.mkdir(parents=True, exist_ok=False)
    for name, rows in data.items():
        if rows:
            with (args.output / (name + ".csv")).open("x", newline="") as f:
                writer = csv.DictWriter(f, fieldnames=list(rows[0]))
                writer.writeheader()
                writer.writerows(rows)
    (args.output / "report.json").write_text(json.dumps(report, indent=2, allow_nan=False)+"\n")
    return 2 if any(s["differences"] for s in report["recent"]) else 0


if __name__ == "__main__":
    sys.modules["compare_v21"] = sys.modules[__name__]
    cli = argparse.ArgumentParser(description=__doc__)
    for arg in ("engine", "series", "output"):
        cli.add_argument("--"+arg, type=Path, required=True)
    cli.add_argument("--profile", choices=["recent", "long", "all"], default="all")
    logging.getLogger("tradingagents.quant_ml.signals.rsi_signal").setLevel(logging.ERROR)
    with tempfile.TemporaryDirectory(prefix="v21-compare-") as tmp:
        isolate(tmp)
        sys.exit(run(cli.parse_args()))
