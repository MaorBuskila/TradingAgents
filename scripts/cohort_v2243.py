"""Reconstruct the predeclared annual sample without inspecting future prices."""
from hashlib import sha256
from pathlib import Path
import re

import exchange_calendars as xc
import pandas as pd

FIXED = """AAPL ABT ADBE AMAT AXP BA BAC CAT CL COP CSCO CVX GS HD HON IBM INTC JNJ JPM KO
LOW MCD MRK MSFT NEE NKE NVDA ORCL PEP PFE PG PLD QCOM SO TXN UNH UPS USB WMT XOM""".split()
CAL = xc.get_calendar("XNYS", start="1999-01-01", end="2025-12-31")


def key(symbol, year):
    clean = re.sub(r"-\d{6}$", "", symbol)
    return sha256(f"maor-2245/{year}/{clean}".encode()).hexdigest(), symbol


def draw(intervals, year, count=100):
    origin = CAL.date_to_session(f"{year-1}-12-31", direction="previous")
    members = intervals.loc[(intervals.start <= origin) &
                            (intervals.end.isna() | (intervals.end > origin))].copy()
    if not members.ticker.is_unique:
        raise ValueError("Overlapping membership")
    if year == 2025:
        members = members[~members.ticker.isin(FIXED)]
    if len(members) < count:
        raise ValueError("Insufficient members")
    members["rank_key"] = [key(s, year)[0] for s in members.ticker]
    return members.sort_values(["rank_key", "ticker"]).head(count).assign(year=year, origin=origin)


def sample(path):
    df = pd.read_parquet(Path(path) / "membership_intervals.parquet")
    return pd.concat([draw(df, year) for year in range(2008, 2026)], ignore_index=True)
