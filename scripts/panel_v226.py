"""Build isolated annual Sniper panels for the v22.6 protocol."""
from concurrent.futures import ProcessPoolExecutor
from hashlib import sha256
from pathlib import Path
import argparse
import json
import multiprocessing
import re

from fit_v2244 import HASHES, clean, setup
from cohort_v2243 import FIXED, draw
from compare_v21 import require
import exchange_calendars as xc
import numpy as np
import pandas as pd

CALENDAR = xc.get_calendar("XNYS", start="1999-01-01", end="2026-12-31")
YEARS = (2008, 2020, 2022, 2025, 2026)
ARMS = ("baseline", "macd", "weekly", "features", "execution", "combined")


def base(ticker):
    return re.sub(r"-\d{6}$", "", ticker)


def selection(members, year):
    require(year in YEARS, "Study year outside protocol")
    if year < 2026:
        return draw(members, year)
    origin = CALENDAR.previous_session(dates(year)[0])
    exclude = set(FIXED) | {"AMD", "IONQ", "RKLB", "LEU"}
    exclude.update(map(base, draw(members, 2025).ticker))
    valid = members[(members.start <= origin) &
                    (members.end.isna() | (members.end > origin)) &
                    (~members.ticker.map(base).isin(exclude))].copy()
    require(valid.ticker.is_unique and len(valid) >= 100, "Bad member archive")
    valid["rank_key"] = [sha256(f"maor-226/2026/{base(t)}".encode()).hexdigest()
                         for t in valid.ticker]
    return valid.sort_values(["rank_key", "ticker"]).head(100).assign(year=year, origin=origin)


def dates(year):
    end = "2026-11-30" if year == 2026 else f"{year}-12-31"
    return CALENDAR.sessions_in_range(f"{year}-01-01", end)


def history(year):
    cut = CALENDAR.previous_session(dates(year)[0])
    return CALENDAR.sessions_in_range(cut - pd.DateOffset(years=8), cut)


def bars(root, symbol, index):
    raw = pd.read_parquet(root / "prices.parquet", filters=[("ticker", "=", symbol)],
                          use_threads=False).set_index("date")
    require(raw.index.is_unique, "Duplicate source bars")
    return clean(raw.reindex(index)).rename_axis("Date").reset_index()


def fit_one(task):
    from sniper_optimizer_v226 import predict_variants

    root, year, symbol = task
    training, days = history(year), dates(year)
    frame = bars(root, symbol, training.append(days))
    train, test = frame.iloc[:len(training)], frame.iloc[len(training):].reset_index(drop=True)
    bad = int(train.Close.isna().sum())
    eligible = bad == 0
    n = int(test.Close.notna().cumprod().sum()) if eligible else 0
    record = dict(symbol=symbol, year=year, train_bad=bad, train_days=len(train),
                  fit_start=str(training[0].date()), fit_end=str(training[-1].date()),
                  valid_prefix=n, eligible=eligible)
    panel = test.copy() if eligible else pd.DataFrame({"Date": days})
    panel["symbol"] = symbol
    panel["eligible"] = eligible
    if eligible:
        results = predict_variants(train.copy(), test.iloc[:n].copy(), symbol)
        require(set(results) == set(ARMS), "Incomplete comparison")
        for arm in ARMS:
            rows, audit = results[arm]
            record[arm] = audit
            for key in ("flag", "gate", "atr", "a", "b"):
                vals = np.asarray(rows[key], dtype=float)
                require(vals.shape == (n,), "Prediction length")
                panel[f"{arm}_{key}"] = pd.Series(vals)
    return panel, record


def generate(root, output, years, workers):
    require(len(set(years)) == len(years) > 0 and set(years) <= set(YEARS), "Invalid studies")
    for file, expected in HASHES.items():
        require(sha256((root / file).read_bytes()).hexdigest() == expected, "Input hash " + file)
    members = pd.read_parquet(root / "membership_intervals.parquet")
    with ProcessPoolExecutor(workers, initializer=setup,
                             mp_context=multiprocessing.get_context("spawn")) as pool:
        for year in years:
            directory = output / str(year)
            directory.mkdir(parents=True)
            picks = selection(members, year)
            picks.to_csv(directory / "draw.csv", index=False)
            spy = bars(root, "SPY", dates(year))
            require(spy.Close.notna().all(), "Invalid SPY")
            spy.to_csv(directory / "SPY.csv", index=False)
            panels, records = [], []
            tasks = [(root, year, s) for s in picks.ticker]
            for i, (panel, item) in enumerate(pool.map(fit_one, tasks), 1):
                panels.append(panel)
                records.append(item)
                if i % 10 == 0:
                    print(year, i, flush=True)
            pd.concat(panels, ignore_index=True).to_parquet(directory / "panel.parquet", index=False)
            (directory / "audit.json").write_text(json.dumps(records, allow_nan=False, sort_keys=True,
                                                              indent=2) + "\n")


if __name__ == "__main__":
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument("root", type=Path)
    cli.add_argument("output", type=Path)
    cli.add_argument("--years", type=int, nargs="+", choices=YEARS, default=YEARS)
    cli.add_argument("--workers", type=int, default=5)
    generate(**vars(cli.parse_args()))
