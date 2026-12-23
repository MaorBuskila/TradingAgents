"""Check frozen Sniper tapes and score separate, single-year experiments."""
import argparse
from hashlib import sha256
import json
from pathlib import Path

import numpy as np
import pandas as pd

from backtest_v2242 import CAPITAL, COSTS
from compare_v21 import require
from fit_v2244 import HASHES
from maor_pit import cash_ledger
from panel_v226 import ARMS, YEARS, dates, history, selection
from replay_v2245 import (DEALS, DGS, comparator, interval, metrics, portfolio,
                          settlement_table)


def verify_signal(frame, arm, cfg, n, training):
    require(cfg["fit_end"] == str(training[-1].date()) and cfg["purge"] == 20 and
            cfg["label_end"] == str(training[-21].date()), "Calibration boundary")
    require(cfg["validation_days"] == cfg["folds"] * 60 > 0 and
            cfg["validation_days"] + 750 + 20 <= len(training)-210-20, "Incorrect folds")
    aligned = arm in ("execution", "combined")
    require(cfg["objective"] == ("net_compound" if aligned else "one_bar_sharpe") and
            cfg["label"] == ("net_positive" if aligned else "native_target") and
            (not aligned or cfg["fee_bps"] == 5), "Incorrect training rule")
    require(cfg["feature_variant"] == {"features": "both", "combined": "both",
            "execution": "baseline"}.get(arm, arm), "Incorrect features")
    ta, tb = cfg["threshold_a"], cfg["threshold_b"]
    require({ta, tb} <= {.5, .55, .6, .65}, "Incorrect grid")
    cols = [arm+"_"+k for k in ("a", "b", "gate", "flag", "atr")]
    values = frame[cols].to_numpy(float)
    require(np.isfinite(values[:n]).all() and np.isnan(values[n:]).all(), "Stale or absent forecast")
    a, b, gate, flag, atr = values[:n].T
    require(((a >= 0) & (a <= 1) & (b >= 0) & (b <= 1) & (atr > 0)).all()
            and np.isin(gate, [0, 1]).all(), "Invalid gate inputs")
    require(np.array_equal((a > ta) & (b > tb) & (gate == 1), flag), "Signal mismatch")
    return values[:, [4, 3]]


def read_tape(folder, root, year):
    days, training = dates(year), history(year)
    labels = days.strftime("%Y-%m-%d").tolist()
    members = root / "membership_intervals.parquet"
    require(sha256(members.read_bytes()).hexdigest() == HASHES[members.name], "Membership hash")
    expected = selection(pd.read_parquet(members), year).ticker.tolist()
    require(pd.read_csv(folder / "draw.csv").ticker.tolist() == expected, "Unexpected sample")
    records = json.loads((folder / "audit.json").read_text())
    require([r["symbol"] for r in records] == expected, "Incorrect audit order")
    info = {r["symbol"]: r for r in records}
    data = pd.read_parquet(folder / "panel.parquet")
    require(set(data.symbol) == set(expected) and len(data) == len(expected)*len(days), "Panel shape")
    spy = pd.read_csv(folder / "SPY.csv", float_precision="round_trip")
    bars = spy[["Open", "Close"]].to_numpy(float)
    require(spy.Date.tolist() == labels and np.isfinite(bars).all() and (bars > 0).all(), "Bad SPY")
    for name, expected_hash in (("DGS3MO.csv", DGS), ("settlements.csv", DEALS)):
        require(sha256((root/name).read_bytes()).hexdigest() == expected_hash, "Archive " + name)
    events = settlement_table(root / "settlements.csv")
    quote_dates, rates = zip(*cash_ledger(root / "DGS3MO.csv", labels))
    panels = {arm: {} for arm in (*ARMS, "hold")}
    for sym, frame in data.groupby("symbol"):
        r = info[sym]
        require(pd.DatetimeIndex(frame.Date).equals(days) and r["year"] == year and
                r["fit_start"] == str(training[0].date()) and r["fit_end"] == str(training[-1].date())
                and r["train_days"] == len(training) and r["train_bad"] >= 0 and
                r["eligible"] == (r["train_bad"] == 0) and frame.eligible.eq(r["eligible"]).all(),
                "Invalid as-of data")
        if not r["eligible"]:
            require(frame.drop(columns=["eligible", "symbol", "Date"]).isna().all().all()
                    and r["valid_prefix"] == 0, "Nonempty cash allocation")
            continue
        prices = frame[["Open", "High", "Low", "Close", "Volume"]].to_numpy(float)
        valid = np.isfinite(prices).all(axis=1)
        op, hi, lo, close, vol = prices[valid].T
        require(np.isnan(prices[~valid]).all() and (vol > 0).all() and (lo > 0).all() and
                (lo <= np.minimum(op, close)).all() and (hi >= np.maximum(op, close)).all(),
                "Invalid market data")
        n = int(np.cumprod(valid).sum())
        require(n == r["valid_prefix"], "Wrong signal cutoff")
        event = events.get(sym)
        if event and labels[0] <= event[1] <= labels[-1]:
            require(not valid[-1] and event[1] in labels and valid.any() and
                    labels[np.flatnonzero(valid)[-1]] == event[0], "Wrong settlement")
        else:
            event = None
        panels["hold"][sym] = ({"hold": np.c_[prices[:, :4], np.zeros((len(days), 2))]}, event)
        for arm in ARMS:
            signals = verify_signal(frame, arm, r[arm], n, training)
            require(np.array_equal(signals[:n, 0], frame.baseline_atr.iloc[:n]), "Inconsistent ATR")
            panels[arm][sym] = ({"sniper": np.c_[prices[:, :4], signals]}, event)
    return labels, np.asarray(rates), quote_dates, bars, panels


def decision(results, bounds, year):
    def row(name, cost):
        matches = results[(results.bps == cost) & (results.scenario == "main") &
                          (results.strategy == name)]
        require(len(matches) == 1, "Missing or duplicate comparison")
        return matches.iloc[0]

    def check(other):
        a, b = row("combined", 5), row(other, 5)
        d5 = a.return_pct - b.return_pct
        d10 = row("combined", 10).return_pct - row(other, 10).return_pct
        ci = bounds[(bounds.strategy == "combined") & (bounds.reference == other)
                    & (bounds.block == 20)]
        require(len(ci) == 1 and ci.iloc[0]["count"] == 10000, "Missing paired interval")
        lo, hi = ci.iloc[0].low_pp, ci.iloc[0].high_pp
        require(np.isfinite([d5, d10, lo, hi, a.drawdown_pct, b.drawdown_pct]).all()
                and hi >= lo, "Invalid pair")
        checks = dict(positive_5bp=bool(d5 > 0), positive_10bp=bool(d10 > 0),
                      sharpe=bool(pd.notna(a.sharpe) and pd.notna(b.sharpe) and
                                  np.isfinite([a.sharpe, b.sharpe]).all() and a.sharpe > b.sharpe),
                      drawdown=bool(a.drawdown_pct >= b.drawdown_pct), lower_bound=bool(lo > 0))
        return dict(passes=all(checks.values()), checks=checks, spread_5bp_pp=float(d5),
                    spread_10bp_pp=float(d10), low_pp=float(lo), high_pp=float(hi))
    comparisons = {name: check(name) for name in ("baseline", "combined_control")}
    return dict(year=year, primary=year == 2026, candidate="combined", comparisons=comparisons,
                passes=year == 2026 and all(r["passes"] for r in comparisons.values()))


def evaluate(folder, root, output, year):
    days, rates, dates_used, spy, panels = read_tape(folder, root, year)
    totals, boots, trades, sleeves = [], [], [], []
    curves = {}
    for bps, scenario in [(c, "main") for c in COSTS]+[(5, "zero_cash"), (5, "zero_exit")]:
        central = bps == 5 and scenario == "main"
        rf = np.zeros_like(rates) if scenario == "zero_cash" else rates

        def keep(name, path, **fields):
            require(np.isfinite(path).all() and (path > 0).all(), "Invalid NAV")
            totals.append(dict(strategy=name, bps=bps, scenario=scenario, **metrics(path, rf), **fields))
            if central:
                curves[name] = path

        if central:
            curves.update(date=days, rf=rf, rate_date=dates_used)
        full, cost, interest = comparator(spy, np.ones(len(days)), rf, bps/10000)
        idle = CAPITAL*np.cumprod(1+rf)
        keep("spy", full, cost=cost, interest=interest, planned_pct=100.)
        keep("cash", idle, cost=0., interest=idle[-1]-CAPITAL, planned_pct=0.)
        for arm, positions in panels.items():
            ledger, accounts = ([], []) if central else (None, None)
            label = "hold" if arm == "hold" else "sniper"
            nav, w, info = portfolio([(days, 100, positions)], label, rf, bps, scenario, ledger, accounts)
            keep(arm, nav, **info)
            if central:
                trades.extend(dict(r, strategy=arm) for r in ledger)
                sleeves.extend(dict(r, strategy=arm) for r in accounts)
                curves[arm+"_weight"] = w
            if arm == "hold":
                continue
            ctl, paid, accrued = comparator(spy, w, rf, bps/10000)
            keep(arm+"_control", ctl, cost=paid, interest=accrued, planned_pct=100*w.mean())
            if central:
                for ref in ([arm+"_control", "baseline"] if arm != "baseline" else ["baseline_control"]):
                    for k in (20, 5, 60):
                        boots.append(dict(strategy=arm, reference=ref,
                                          **interval(nav, curves[ref], k)))
    result = decision(pd.DataFrame(totals), pd.DataFrame(boots), year)
    result.update(sessions=len(days), eligible=len(panels["baseline"]),
                  start=days[0], end=days[-1], signals_checked=sum(
                      r["valid_prefix"] for r in json.loads((folder/"audit.json").read_text()))*len(ARMS))
    output.mkdir(parents=True)
    for file, data in [("metrics", totals), ("trades", trades), ("sleeves", sleeves),
                       ("bootstrap", boots), ("equity", curves)]:
        pd.DataFrame(data).to_csv(output / (file+".csv"), index=False)
    (output / "decision.json").write_text(json.dumps(result, indent=2, allow_nan=False)+"\n")


if __name__ == "__main__":
    cli = argparse.ArgumentParser(description=__doc__)
    for field in ("root", "panels", "output"):
        cli.add_argument(field, type=Path)
    cli.add_argument("--years", nargs="+", type=int, choices=YEARS, default=YEARS)
    args = cli.parse_args()
    for yr in args.years:
        evaluate(args.panels / str(yr), args.root, args.output / str(yr), yr)
        print(yr, "checked", flush=True)
