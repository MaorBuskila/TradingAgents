"""Score the frozen four-arm diagnostic with unchanged portfolio conventions."""
import argparse
import importlib.util
import json
from pathlib import Path

from calibration_v229 import ARMS
from compare_v21 import require
from panel_v226 import dates, history
from replay_v226 import read_tape
from replay_v2245 import CAPITAL, COSTS, comparator, interval, metrics, portfolio

import numpy as np
import pandas as pd


def verify_forecast(values, n, threshold_a, threshold_b):
    require(values.ndim == 2 and values.shape[1] == 5 and 0 <= n <= len(values),
            "Invalid forecast shape or prefix")
    a, b, grade, atr, flag = values[:n].T
    require(np.isfinite(values[:n]).all() and np.isnan(values[n:]).all() and
            ((a >= 0) & (a <= 1) & (b >= 0) & (b <= 1) & (atr > 0)).all() and
            np.isin(grade, [0, 1]).all() and
            (flag == ((a > threshold_a) & (b > threshold_b) & (grade == 1))).all(),
            "Forecast missing or invalid")


def validate(folder, original, root, year):
    day, rate, rate_dates, spy, old = read_tape(original, root, year)
    old_audit = json.loads((original / "audit.json").read_text(encoding="utf-8"))
    audit = json.loads((folder / "audit.json").read_text(encoding="utf-8"))
    original_panel = pd.read_parquet(original / "panel.parquet")
    panel = pd.read_parquet(folder / "panel.parquet")
    require((folder / "draw.csv").read_bytes() == (original / "draw.csv").read_bytes() and
            (folder / "SPY.csv").read_bytes() == (original / "SPY.csv").read_bytes(), "Frozen draw changed")
    require(len(audit) == len(old_audit) == 100 and len(panel) == len(original_panel),
            "Incorrect number of slots or session rows")
    require(panel[["Date", "symbol", "eligible", "Open", "High", "Low", "Close", "Volume"]].equals(
        original_panel[["Date", "symbol", "eligible", "Open", "High", "Low", "Close", "Volume"]]),
        "Archived market bars changed")
    for arm in ("baseline", "execution"):
        cols = [f"{arm}_{f}" for f in ("a", "b", "gate", "atr", "flag")]
        require(panel[cols].equals(original_panel[cols]), f"Archived {arm} forecast changed")
    ledgers = {arm: {} for arm in ARMS}
    checked = 0
    end = history(year)[-21].date().isoformat()
    for prior, record in zip(old_audit, audit):
        symbol, n = record["symbol"], record["valid_prefix"]
        require(all(record[k] == v for k, v in prior.items() if k not in
                    ("baseline", "macd", "weekly", "features", "execution", "combined")),
                f"Archived slot changed: {symbol}")
        frame = panel.loc[panel.symbol.eq(symbol)]
        require(pd.DatetimeIndex(frame.Date).equals(dates(year)), "Missing forecast date")
        if not record["eligible"]:
            forecast_columns = [f"{arm}_{field}" for arm in ARMS
                                for field in ("a", "b", "gate", "atr", "flag")]
            require(n == 0 and frame[forecast_columns].isna().all().all() and
                    not set(record).intersection(ARMS), "Cash slot contains a forecast")
            continue
        prices = frame[["Open", "High", "Low", "Close"]].to_numpy(float)
        for arm, (label, objective) in ARMS.items():
            config = record[arm]
            require(config["label"] == label and config["objective"] == objective and
                    config["feature_variant"] == "baseline" and config["label_end"] == end and
                    config["purge"] == 20 and config["validation_days"] == config["folds"] * 60 and
                    (label != "net_positive" or config["fee_bps"] == 5), "Invalid validation protocol")
            ta, tb = config["threshold_a"], config["threshold_b"]
            require({ta, tb} <= {.50, .55, .60, .65} and
                    np.isfinite([config["one_bar_sharpe"], config["objective_value"],
                                 config["validation_return"]]).all() and
                    0 <= config["validation_wins"] <= config["validation_trades"] <=
                    config["validation_signals"] <= config["validation_days"],
                    "Invalid cutoff or validation statistics")
            cols = [f"{arm}_{f}" for f in ("a", "b", "gate", "atr", "flag")]
            values = frame[cols].to_numpy(float)
            verify_forecast(values, n, ta, tb)
            if arm in ("baseline", "execution"):
                require(all(config[key] == val for key, val in prior[arm].items()),
                        "Frozen validation results changed")
            else:
                matching = "execution" if arm == "labels" else "baseline"
                other = [f"{matching}_{f}" for f in ("a", "b", "gate", "atr")]
                require(np.array_equal(values[:, :4], frame[other].to_numpy(float), equal_nan=True),
                        "Identical labels produced different inputs")
            checked += n
            event = old["baseline"][symbol][1]
            ledgers[arm][symbol] = ({"sniper": np.c_[prices, values[:, [3, 4]]]}, event)
    ledgers["hold"] = old["hold"]
    return day, rate, rate_dates, spy, ledgers, checked


def load_independent(path):
    if path is None:
        return None
    spec = importlib.util.spec_from_file_location("v226_reference_accounting", path)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def verify_prior(path, rows, curves):
    past = pd.read_csv(path / "metrics.csv", float_precision="round_trip")
    now = pd.DataFrame(rows)
    names = ("baseline", "baseline_control", "execution", "execution_control", "hold", "spy", "cash")
    for name in names:
        keys = ["bps", "scenario"]
        a = now.loc[now.strategy.eq(name)].sort_values(keys).reset_index(drop=True)
        b = past.loc[past.strategy.eq(name)].sort_values(keys).reset_index(drop=True)
        pd.testing.assert_frame_equal(a, b, check_dtype=False, atol=1e-9, rtol=0.)
    old = pd.read_csv(path / "equity.csv", float_precision="round_trip")
    for name in (*names, "baseline_weight", "execution_weight"):
        np.testing.assert_allclose(curves[name], old[name], rtol=0., atol=1e-7)


def evaluate(root, original, original_results, tape, output, year, independent=None):
    days, rates, rate_dates, spy, arms, checked = validate(tape, original, root, year)
    holdings = arms["baseline"]
    selected = {}
    for symbol, (data, event) in holdings.items():
        prices = data["sniper"][:, :4]
        inputs = {}
        for arm in ARMS:
            forecast = arms[arm][symbol][0]["sniper"][:, 4:]
            atr, flags = forecast[np.isfinite(forecast[:, 1])].T
            inputs[arm] = atr, flags.astype(bool)
        settlement = (days.index(event[0]), days.index(event[1]), event[2]) if event else None
        selected[symbol] = prices, inputs, settlement
    curves = dict(date=days, rf=rates, rate_date=rate_dates)
    totals, trades, sleeves, boots, effects = [], [], [], [], []
    checks = dict(nav_paths=0, max_daily_usd=0., independently_checked_terminal_values=0)
    other = load_independent(independent)
    pairs = [(arm, arm + "_control") for arm in ARMS]
    pairs += [("labels", "baseline"), ("ranking", "baseline"),
              ("execution", "baseline"), ("execution", "labels"), ("execution", "ranking")]
    for bps, scenario in [(cost, "main") for cost in COSTS] + [(5, "zero_cash"), (5, "zero_exit")]:
        central = bps == 5 and scenario == "main"
        rf = np.zeros_like(rates) if scenario == "zero_cash" else rates
        fee = bps / 10_000
        summary, wealth = {}, {}

        def keep(name, nav, **fields):
            values = dict(strategy=name, bps=bps, scenario=scenario, **metrics(nav, rf), **fields)
            totals.append(values)
            summary[name], wealth[name] = values, nav
            if central:
                curves[name] = nav

        full, paid, carry = comparator(spy, np.ones(len(days)), rf, fee)
        keep("spy", full, cost=paid, interest=carry, planned_pct=100.)
        idle = CAPITAL * np.cumprod(1. + rf)
        keep("cash", idle, cost=0., interest=idle[-1] - CAPITAL, planned_pct=0.)
        for name, panels in arms.items():
            ledger, accounts = ([], []) if central else (None, None)
            tag = "hold" if name == "hold" else "sniper"
            nav, weight, info = portfolio([(days, 100, panels)], tag, rf, bps, scenario, ledger, accounts)
            keep(name, nav, **info)
            if central:
                if name != "hold":
                    curves[name + "_weight"] = weight
                trades.extend(dict(row, strategy=name) for row in ledger)
                sleeves.extend(dict(row, strategy=name) for row in accounts)
            if name != "hold":
                ctl, cost, accrual = comparator(spy, weight, rf, fee)
                keep(name + "_control", ctl, cost=cost, interest=accrual, planned_pct=100*weight.mean())
            if other and scenario != "zero_exit":
                expected, exposure, checksums = other.portfolio(name, selected, rf, fee)
                np.testing.assert_allclose(nav, expected, rtol=0., atol=1e-7)
                checks["max_daily_usd"] = max(checks["max_daily_usd"], float(max(abs(nav - expected))))
                for k, v in checksums.items():
                    np.testing.assert_allclose(info[k], v, rtol=0., atol=1e-7)
                checks["nav_paths"] += 1
                checks["independently_checked_terminal_values"] += 1
                if name != "hold":
                    reference, ctl_checksums = other.control(exposure, spy, rf, fee)
                    np.testing.assert_allclose(ctl, reference, rtol=0., atol=1e-7)
                    for k, v in ctl_checksums.items():
                        np.testing.assert_allclose(summary[name + "_control"][k], v, rtol=0., atol=1e-7)
                    checks["nav_paths"] += 1
                    checks["independently_checked_terminal_values"] += 1
        if central:
            for a, b in pairs:
                for block in (5, 20, 60):
                    boots.append(dict(strategy=a, reference=b, **interval(wealth[a], wealth[b], block)))
        a, b, c, d = (summary[name]["return_pct"] for name in ARMS)
        effects.append(dict(bps=bps, scenario=scenario, labels_under_one_bar_pp=b-a,
                            labels_under_compound_pp=d-c, ranking_under_native_pp=c-a,
                            ranking_under_net_pp=d-b, interaction_pp=d-b-c+a))
    verify_prior(original_results, totals, curves)
    output.mkdir(parents=True, exist_ok=False)
    for name, data in (("metrics", totals), ("trades", trades), ("sleeves", sleeves), ("effects", effects),
                       ("bootstrap", boots), ("equity", curves)):
        pd.DataFrame(data).to_csv(output / (name + ".csv"), index=False)
    report = dict(year=year, days=len(days), slots=100, eligible=len(holdings), signals_checked=checked,
                  baseline_execution_exact=True, historical_diagnostic=True, prospective_qualification="pending",
                  third_party_archive_recheck=checks, trade_authorized=False,
                  central_metrics=[row for row in totals if row["bps"] == 5 and row["scenario"] == "main"],
                  central_effects=next(row for row in effects if row["bps"] == 5 and row["scenario"] == "main"))
    (output / "summary.json").write_text(json.dumps(report, indent=2, allow_nan=False)+"\n", encoding="utf-8")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    for path in ("root", "original", "original_results", "tape", "output"):
        parser.add_argument(path, type=Path)
    parser.add_argument("--year", default=2026, type=int, choices=[2025, 2026])
    parser.add_argument("--independent", type=Path)
    evaluate(**vars(parser.parse_args()))
