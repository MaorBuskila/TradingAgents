"""Describe historical listing and price coverage in the frozen PIT archive."""
import argparse
from datetime import datetime, timezone
from hashlib import sha256
import json
from pathlib import Path

from fit_v2244 import HASHES
from compare_v21 import require
from panel_v226 import dates as calibration_dates

import exchange_calendars as xc
import numpy as np
import pandas as pd
import pyarrow.parquet as pq

START, END = "1995-01-03", "2026-11-30"
PRICES = ["open", "high", "low", "close", "adj_close", "volume"]
SECTOR_HASHES = {
    "2024-12-31": ("a4d79622abaec0ccae95fc078e30338ad0d7aa6e0a070c5fc94302301957635e",
                   "e65beb76fbc3777490c8ab9a2bfc0763673699089a5bb98683ecebb826d38096"),
    "2025-12-31": ("493d7648fb12515727942f66137d84f1e34e63e8043aa14e0d7c042a7a599873",
                   "31e904a5f8c20398ddebeab0a456692413db6ffd25eb1ba2d1be57db5e0af892"),
}
DAY_COUNTS = ["expected", "valid", "usable_closes", "invalid", "close_only", "invalid_close",
              "other_invalid_ohlv", "missing", "splits", "cash_distributions",
              "before_first_archive_row", "between_archive_rows", "after_last_archive_row",
              "no_listing_archive_rows"]


def membership(frame):
    required = ["ticker", "start", "end"]
    require(all(col in frame for col in required), "Missing membership columns")
    frame = frame[required].copy()
    require(len(frame) > 0 and frame["ticker"].map(
            lambda ticker: isinstance(ticker, str) and ticker.strip() == ticker and bool(ticker)).all(),
            "Invalid listing identifier")
    for col in ("start", "end"):
        frame[col] = pd.to_datetime(frame[col], errors="raise")
        require(frame[col].dt.tz is None and
                (frame[col].dropna() == frame[col].dropna().dt.normalize()).all(),
                "Membership dates must be normalized")
    require(frame.start.notna().all() and (frame.end.isna() | (frame.end > frame.start)).all(),
            "Invalid membership interval")
    require(not frame.duplicated(required).any(), "Repeated membership interval")
    frame.sort_values(["ticker", "start"], inplace=True)
    prior_end = frame.end.fillna(pd.Timestamp.max).groupby(frame.ticker).shift()
    require((prior_end.isna() | (prior_end <= frame.start)).all(), "Overlapping membership interval")
    return frame


def active_days(members, dates):
    index = pd.DatetimeIndex(dates)
    cohort = members.loc[(members.start <= index[-1]) &
                         (members.end.isna() | (members.end > index[0]))]
    groups = []
    for row in cohort.itertuples(index=False):
        active = index[index.searchsorted(row.start):index.searchsorted(row.end) if pd.notna(row.end) else len(index)]
        if len(active):
            groups.append(pd.DataFrame({"date": active, "ticker": row.ticker}))
    expected = (pd.concat(groups, ignore_index=True) if groups else
                pd.DataFrame({"date": pd.Series(dtype="datetime64[ns]"), "ticker": pd.Series(dtype=str)}))
    require(not expected.duplicated(["date", "ticker"]).any(), "Duplicate listing session")
    return expected


def valid_bar(frame):
    values = frame[PRICES]
    return (np.isfinite(values).all(axis=1) & values.gt(0).all(axis=1) &
            frame.low.le(frame[["open", "close"]].min(axis=1)) &
            frame.high.ge(frame[["open", "close"]].max(axis=1)))


def usable_closes(frame):
    closes = frame[["close", "adj_close"]]
    return np.isfinite(closes).all(axis=1) & closes.gt(0).all(axis=1)


def spy_regimes(raw, dates):
    require(raw.date.is_unique, "Duplicate SPY archive session")
    frame = raw.set_index("date").reindex(dates)
    close = frame.adj_close.where(usable_closes(frame))
    # Decision-day state uses only the preceding completed session. Rolling
    # counts include every exchange session, so a gap breaks the regime.
    prev = close.shift(1)
    middle = close.rolling(50, min_periods=50).mean().shift(1)
    long = close.rolling(200, min_periods=200).mean().shift(1)
    regime = pd.Series("unavailable", index=dates, name="spy_regime")
    ready = prev.notna() & middle.notna() & long.notna()
    regime.loc[ready] = "sideways"
    regime.loc[(prev > middle) & (middle > long)] = "up"
    regime.loc[(prev < middle) & (middle < long)] = "down"
    return regime


def bounds(path):
    summaries = []
    for batch in pq.ParquetFile(path).iter_batches(batch_size=250_000, columns=["ticker", "date"]):
        data = batch.to_pandas()
        require(data.ticker.notna().all() and data.date.notna().all() and
                (data.date == data.date.dt.normalize()).all(), "Invalid archive listing date or identity")
        summaries.append(data.groupby("ticker").date.agg(first="min", last="max"))
    first_last = pd.concat(summaries).groupby(level=0).agg(first=("first", "min"), last=("last", "max"))
    return first_last


def classify(expected, archive, first_last):
    keyed = ["date", "ticker"]
    require(not archive.duplicated(keyed).any(), "Repeated price archive listing session")
    joined = expected.merge(archive, how="left", on=keyed, validate="one_to_one", indicator=True)
    joined = joined.join(first_last, on="ticker")
    observed = joined._merge.eq("both")
    valid = observed & valid_bar(joined)
    close_usable = observed & usable_closes(joined)
    ohlv_missing = joined[["open", "high", "low", "volume"]].isna().any(axis=1)
    missing = ~observed
    joined["expected"] = 1
    joined["valid"] = valid
    joined["usable_closes"] = close_usable
    joined["invalid"] = observed & ~valid
    joined["close_only"] = close_usable & ohlv_missing
    joined["invalid_close"] = observed & ~close_usable
    joined["other_invalid_ohlv"] = close_usable & ~valid & ~ohlv_missing
    joined["missing"] = missing
    joined["splits"] = observed & joined.stock_splits.notna() & joined.stock_splits.gt(0) & joined.stock_splits.ne(1)
    joined["cash_distributions"] = observed & joined.dividends.gt(0)
    joined["before_first_archive_row"] = missing & joined.date.lt(joined["first"])
    joined["after_last_archive_row"] = missing & joined.date.gt(joined["last"])
    joined["no_listing_archive_rows"] = missing & joined["first"].isna()
    joined["between_archive_rows"] = missing & joined.date.between(joined["first"], joined["last"])
    require((joined[list(DAY_COUNTS[-4:])].sum(axis=1) == missing.astype(int)).all(),
            "Missing price classification is not exhaustive")
    require((joined[["close_only", "invalid_close", "other_invalid_ohlv"]].sum(axis=1) ==
             joined.invalid.astype(int)).all(), "Invalid bar classification is not exhaustive")
    return joined


def sector_snapshot(path, year):
    date = f"{year-1}-12-31"
    csv_path, meta_path = path / f"{date}.csv", path / f"{date}.json"
    hashes = tuple(sha256(p.read_bytes()).hexdigest() for p in (csv_path, meta_path))
    require(hashes == SECTOR_HASHES[date], "Sector source digest mismatch")
    doc = json.loads(meta_path.read_text(encoding="utf-8"))[0]
    source_date = datetime.fromisoformat(doc["commit"]["committer"]["date"].replace("Z", "+00:00"))
    cutoff = datetime.fromisoformat(date + "T21:00:00+00:00")
    require(source_date.tzinfo and source_date.astimezone(timezone.utc) <= cutoff,
            "Sector snapshot postdates prior year-end")
    data = pd.read_csv(csv_path, usecols=["Symbol", "GICS Sector"], dtype={"Symbol": str, "GICS Sector": str})
    require(data.Symbol.notna().all() and data.Symbol.is_unique, "Invalid sector identifiers")
    return data.set_index("Symbol")["GICS Sector"], dict(csv_sha256=hashes[0], metadata_sha256=hashes[1],
            commit=doc["sha"], source_as_of=source_date.isoformat(), reference_cutoff=cutoff.isoformat(),
            source_url=doc["html_url"], calendar_age_days=(cutoff.date()-source_date.date()).days)


def attribution(sectors, calibration, regime, output):
    overview = {}
    for year, folder in ((2025, "replay-2025"), (2026, "replay")):
        meta = json.loads((calibration / folder / "summary.json").read_text(encoding="utf-8"))
        sleeve = pd.read_csv(calibration / folder / "sleeves.csv")
        trade = pd.read_csv(calibration / folder / "trades.csv", parse_dates=["entry_day"])
        equity = pd.read_csv(calibration / folder / "equity.csv", parse_dates=["date"])
        sector, snapshot = sector_snapshot(sectors, year)
        arms = ["execution", "baseline"]
        sleeve = sleeve.loc[sleeve.strategy.isin(arms)].copy()
        require(not sleeve.duplicated(["symbol", "strategy"]).any(), "Repeated calibration sleeve")
        require(np.isfinite(sleeve[["initial", "final", "cost", "trades"]]).all().all(), "Invalid calibration sleeve")
        sleeve["net_usd"] = sleeve.final - sleeve.initial
        paired = sleeve.pivot(index="symbol", columns="strategy", values=["net_usd", "trades", "cost"])
        require(len(paired) == meta["eligible"] and paired.notna().all().all(), "Missing eligible paired slot")
        net = paired["net_usd"]
        paired["spread_usd", "execution_minus_baseline"] = net.execution - net.baseline
        spread = paired[("spread_usd", "execution_minus_baseline")]
        group = paired.index.map(sector).fillna("Unknown")
        aggregate = paired.groupby(group).sum()
        aggregate.columns = ["_".join(c) for c in aggregate.columns]
        for field, values in (("paired_slots", spread.notna()), ("execution_wins", spread > 1e-8),
                              ("baseline_wins", spread < -1e-8), ("ties", abs(spread) <= 1e-8)):
            aggregate[field] = values.groupby(group).sum().astype(int)
        aggregate.index.name = "sector"
        aggregate.to_csv(output / f"sector-{year}.csv")
        trade = trade.loc[trade.strategy.isin(arms)].copy()
        valid_days = calibration_dates(year)
        require(not trade.duplicated(["symbol", "strategy", "entry_day"]).any() and
                trade.entry_day.isin(valid_days).all(), "Unverified trade entry dates")
        trade["spy_regime"] = trade.entry_day.map(regime)
        require(trade.spy_regime.notna().all() and np.isfinite(trade[["cost", "net_pnl"]]).all().all(),
                "Invalid trade date or P&L")
        sleeve_totals = sleeve.set_index(["symbol", "strategy"])[["cost", "trades"]]
        trade_totals = trade.groupby(["symbol", "strategy"]).agg(cost=("cost", "sum"), trades=("cost", "size"))
        require(set(trade_totals.index) <= set(sleeve_totals.index), "Trade outside calibrated sleeves")
        pd.testing.assert_frame_equal(sleeve_totals, trade_totals.reindex(sleeve_totals.index, fill_value=0),
                                      check_dtype=False, rtol=0., atol=1e-8)
        stats = trade.groupby(["strategy", "spy_regime"]).agg(trades=("symbol", "size"), fees_usd=("cost", "sum"),
                                                               net_trade_usd=("net_pnl", "sum")).reset_index()
        stats.to_csv(output / f"regime-trades-{year}.csv", index=False)
        require(pd.DatetimeIndex(equity.date).equals(valid_days), "Invalid equity dates")
        returns = equity[arms].divide(equity[arms].shift(fill_value=100_000))-1
        returns["date"] = equity.date
        returns["spy_regime"] = returns.date.map(regime)
        require(returns.spy_regime.notna().all(), "Missing regime for equity date")
        returns["spread"] = returns.execution - returns.baseline
        returns["execution_win"] = returns.spread > 1e-12
        returns["baseline_win"] = returns.spread < -1e-12
        returns["tie"] = abs(returns.spread) <= 1e-12
        daily = returns.groupby("spy_regime").agg(
            sessions=("date", "size"), sum_daily_spread_pct=("spread", lambda s: 100*s.sum()),
            mean_daily_spread_pct=("spread", lambda s: 100*s.mean()), execution_wins=("execution_win", "sum"),
            baseline_wins=("baseline_win", "sum"), ties=("tie", "sum")).reset_index()
        daily.to_csv(output / f"regime-equity-{year}.csv", index=False)
        overview[year] = dict(sector_snapshot=snapshot, matched_slots=len(paired),
                              omitted_cash_slots=meta["slots"] - len(paired),
                              unknown_sector_slots=int((group == "Unknown").sum()),
                              sector_comparison=[dict(sector=index, **row) for index, row in aggregate.to_dict("index").items()],
                              regime_daily_spread=daily.to_dict("records"), regime_trade_stats=stats.to_dict("records"))
    return overview


def run(pit, output, sectors=None, calibration=None):
    for name, digest in HASHES.items():
        with (pit / name).open("rb") as handle:
            require(sha256_file(handle) == digest, "PIT archive digest mismatch: " + name)
    require((sectors is None) == (calibration is None), "Sector and calibration folders must be supplied together")
    output.mkdir(mode=0o700, parents=True, exist_ok=False)
    calendar = xc.get_calendar("XNYS", start="1994-01-01", end="2026-12-31")
    dates = calendar.sessions_in_range(START, END)
    all_dates = calendar.sessions_in_range("1994-01-03", END)
    intervals = membership(pd.read_parquet(pit / "membership_intervals.parquet"))
    prices = pit / "prices.parquet"
    spy = pd.read_parquet(prices, filters=[("ticker", "=", "SPY")], columns=["date", *PRICES])
    regime = spy_regimes(spy, all_dates).loc[dates]
    first_last = bounds(prices)
    frames, yearly = [], []
    detail = output / "missing-listing-days.csv.gz"
    want = ["date", "ticker", *PRICES, "dividends", "stock_splits"]
    for year in sorted(set(dates.year)):
        days = dates[dates.year == year]
        expected = active_days(intervals, days)
        quotes = pd.read_parquet(prices, filters=[("date", ">=", days[0]), ("date", "<=", days[-1])],
                                 columns=want, use_threads=False)
        joined = classify(expected, quotes, first_last)
        counts = joined.groupby("date")[DAY_COUNTS].sum().reindex(days, fill_value=0)
        counts["distinct_expected_listings"] = joined.groupby("date").ticker.nunique().reindex(days, fill_value=0)
        counts["joins"] = intervals.groupby("start").ticker.size().reindex(days, fill_value=0)
        counts["exits"] = intervals.groupby("end").ticker.size().reindex(days, fill_value=0)
        counts["spy_regime"] = regime.loc[days]
        counts.index.name = "date"
        frames.append(counts)
        counts_year = counts.select_dtypes(include="number").sum().to_dict()
        counts_year["distinct_expected_listings"] = joined.ticker.nunique()
        counts_year["distinct_valid_listings"] = joined.loc[joined.valid, "ticker"].nunique()
        yearly.append(dict(year=int(year), sessions=len(days), **counts_year))
        cols = ["date", "ticker", "first", "last", "invalid", "missing", "close_only",
                "invalid_close", "other_invalid_ohlv", *DAY_COUNTS[-4:]]
        joined.loc[~joined.valid, cols].sort_values(["date", "ticker"]).to_csv(
            detail, mode="a", header=not detail.exists(), index=False, compression={"method": "gzip", "mtime": 0})
        print(year, len(joined), flush=True)
    daily = pd.concat(frames)
    daily.to_csv(output / "daily.csv")
    pd.DataFrame(yearly).to_csv(output / "yearly.csv", index=False)
    regimes = daily.groupby("spy_regime")[DAY_COUNTS].sum()
    regimes["sessions"] = daily.groupby("spy_regime").size()
    regimes.to_csv(output / "regimes.csv")
    totals = daily[DAY_COUNTS].sum().to_dict()
    by_sector = attribution(sectors, calibration, regime, output) if sectors else {}
    report = dict(start=START, end=END, sessions=len(dates), listings_with_archive_rows=len(first_last),
                  pinned_sha256=HASHES, totals=totals, sectors=by_sector,
                  coverage_ratio=totals["valid"]/totals["expected"], strategy_evaluated=False,
                  limitations=["Reconstructed membership with start inclusive and end exclusive.",
                               "Missing positions describe observed data gaps, not inferred listing causes.",
                               "Close-only rows have usable raw and adjusted closes with at least one missing OHLV field.",
                               "Historical sector labels are limited to the pinned prior-year snapshots.",
                               "Archives do not prove disclosure-time availability or actual settlement.",
                               "Attribution describes the historical calibration tape, not sector returns or prediction.",
                               "Regime groups are non-contiguous; daily spread is not compounded across grouped dates."],
                  dashboard_rows=[
                      ["ימי מסחר בארכיון", f"{len(dates):,}"],
                      ["רשומות מניה וסגירה צפויות", f"{totals['expected']:,}"],
                      ["רשומות נר מלאות", f"{totals['valid']:,}"],
                      ["רשומות עם מחיר סגירה שמיש", f"{totals['usable_closes']:,}"],
                      ["סגירה שמישה עם שדות נר חסרים", f"{totals['close_only']:,}"],
                      ["רשומות חסרות", f"{totals['missing']:,}"],
                      ["רשומות פסולות", f"{totals['invalid']:,}"],
                  ])
    (output / "summary.json").write_text(json.dumps(report, ensure_ascii=False, indent=2, allow_nan=False)+"\n",
                                         encoding="utf-8")


def sha256_file(handle):
    result = sha256()
    for block in iter(lambda: handle.read(1 << 20), b""):
        result.update(block)
    return result.hexdigest()


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("pit", type=Path)
    parser.add_argument("output", type=Path)
    parser.add_argument("--sectors", type=Path)
    parser.add_argument("--calibration", type=Path)
    run(**vars(parser.parse_args()))
