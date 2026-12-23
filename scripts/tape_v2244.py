"""Validate frozen folds, signal gates, legacy comparability and input coverage."""
import argparse
from hashlib import sha256
import json
from pathlib import Path

import numpy as np
import pandas as pd

from cohort_v2243 import CAL, FIXED, sample
from compare_v21 import require
from fit_v2244 import clean, HASHES


def read_csv(path):
    return pd.read_csv(path, float_precision="round_trip", parse_dates=["Date"])


def checked_rows(directory, sym, y, group, legacy):
    f = directory / group / f"{y}-{sym}"
    record = json.loads(Path(str(f)+".json").read_text())
    days = CAL.sessions_in_range(f"{y}-01-01", f"{y}-12-31")
    require((record["group"], record["symbol"], record["year"]) == (group, sym, y),
            "Wrong panel identity")
    require(record["fit_end"] == str(CAL.previous_session(days[0]).date()), "Training cutoff")
    if record["status"] == "cash":
        require(group == "historical" and record["train_bad"] > 0, "Undocumented exclusion")
        d = pd.DataFrame({"Date": days, "eligible": False})
    else:
        require(record["status"] == "fit" and record["train_bad"] == 0, "Unknown status")
        d = read_csv(Path(str(f)+".csv"))
        require(pd.DatetimeIndex(d.Date).equals(days), "Missing evaluation session")
        d["eligible"] = True
        n = record["valid_prefix"]
        require(n == int(d.Close.notna().cumprod().sum()), "Invalid prefix")
        if group == "fixed" and y <= 2024:
            other = legacy.loc[(sym, slice(days[0], days[-1])), :]
            require(np.array_equal(other[["open", "high", "low", "close"]].values,
                                   d[["Open", "High", "Low", "Close"]].values),
                    "Price mismatch with v22.4.2")
            require(np.allclose(other.atr, d.sniper_atr, rtol=1e-12, atol=1e-12), "ATR mismatch")
            for key, col in (("flag", "new"), ("a", "prob_a"), ("b", "prob_b"),
                             ("gate", "above_ema200"), ("atr", "atr")):
                d["rsi_" + key] = other[col].to_numpy()
        for name in ("sniper", "rsi"):
            if name not in record:
                require(group == "fixed" and y <= 2024 and name == "rsi", "Missing fit")
                continue
            cfg = record[name]
            a, b, gate, flag, atr = (d[name+"_"+k].to_numpy() for k in ("a", "b", "gate", "flag", "atr"))
            require(all(np.isfinite(z[:n]).all() and np.isnan(z[n:]).all() for z in (a,b,gate,flag,atr)),
                    "Incomplete or stale signals")
            require(all(((z[:n] >= 0) & (z[:n] <= 1)).all() for z in (a,b)) and
                    np.isin(gate[:n], [0,1]).all() and (atr[:n] > 0).all(), "Invalid components")
            fire = (a[:n] > cfg["threshold_a"]) & (b[:n] > cfg["threshold_b"]) & (gate[:n] == 1)
            require(np.array_equal(fire, flag[:n]), "Signal does not follow its frozen gate")
            require(cfg["purge"] == (20 if name == "sniper" else 10) and
                    CAL.session_offset(record["fit_end"], -cfg["purge"]) == pd.Timestamp(cfg["label_end"]),
                    "Label crossed fit cutoff")
    d["symbol"] = sym
    return d, record


def build(root, archive, directory, output, holdout):
    for f, digest in HASHES.items():
        require(sha256((root / f).read_bytes()).hexdigest() == digest, "Incorrect archive")
    draw = sample(root)
    start, end = (2025,2025) if holdout else (2008,2024)
    dates = CAL.sessions_in_range(f"{start}-01-01", f"{end}-12-31")
    daily = archive / "inputs/daily.csv"
    require(sha256(daily.read_bytes()).hexdigest() ==
            "687c2f991ca904b00ea428e5f22554b9b4b60084540be994091b3e6d3776320d", "Wrong RSI tape")
    legacy = pd.read_csv(daily, parse_dates=["date"], float_precision="round_trip").set_index(["symbol", "date"]).sort_index()
    spy = pd.read_parquet(root / "prices.parquet", filters=[("ticker","=","SPY")]).set_index("date")
    spy = clean(spy.reindex(dates))
    require(not spy.isna().any().any(), "Missing SPY comparator")
    output.mkdir(parents=True)
    spy.to_csv(output/"SPY.csv",index_label="Date")
    draw[draw.year.between(start, end)].to_csv(output/"draw.csv",index=False)
    if not holdout:
        reference = archive / "inputs/spy.csv"
        require(sha256(reference.read_bytes()).hexdigest() ==
                "9bcabb1dda14ac33851402410eb223d405dd76ddbe90636c6492e0248edef188",
                "Wrong legacy benchmark")
        old = pd.read_csv(reference, parse_dates=["date"]).set_index("date")
        require(pd.DatetimeIndex(old.index).equals(dates), "SPY calendar mismatch")
        old.rename(columns=str.title).to_csv(output/"fixed-SPY.csv", index_label="Date")
    for group in ("fixed","historical"):
        frames, records = [], []
        for y in range(start,end+1):
            for sym in FIXED if group == "fixed" else draw.loc[draw.year == y,"ticker"]:
                d, audit = checked_rows(directory, sym, y, group, legacy)
                frames.append(d)
                records.append(audit)
        combined = pd.concat(frames, ignore_index=True)
        require(not combined.duplicated(["symbol","Date"]).any(), "Duplicate quote")
        combined.to_parquet(output / (group+".parquet"), index=False)
        pd.json_normalize(records).to_csv(output / (group+"-audit.csv"), index=False)
        print(group, len(records), len(combined), combined.eligible.sum(), flush=True)


if __name__ == "__main__":
    p = argparse.ArgumentParser(description=__doc__)
    for name in ("root", "archive", "directory", "output"):
        p.add_argument(name, type=Path)
    p.add_argument("--holdout", action="store_true")
    build(**vars(p.parse_args()))
