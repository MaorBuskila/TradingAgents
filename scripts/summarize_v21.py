"""Reduce v22.4 replay files to a local, non-executable comparison report."""
import argparse
from collections import Counter
import csv
import json
from pathlib import Path


def unique(rows, groups):
    selected = {}
    for row in rows:
        if row["group"] in groups:
            key = (row["symbol"], row["date"], row.get("model"))
            if key in selected:
                raise ValueError(f"Overlapping primary series for {key}")
            selected[key] = row
    if not selected:
        raise ValueError("No primary rows")
    return selected


def outcomes(rows):
    return dict(n=len(rows), **Counter(r["result"] for r in rows))


def stats(rows):
    v21 = [r for r in rows if r["v21"] == "BUY"]
    dt = [r for r in rows if r["long"] == "1"]
    return dict(days=len(rows), v21_buy=outcomes(v21), dt_long=outcomes(dt),
                same_buy_dates=sum(r["v21"] == "BUY" for r in dt),
                v21_sell_dt_long=sum(r["v21"] == "SELL" for r in dt))


def read_csv(folder, name, groups):
    with (folder / name).open(newline="") as f:
        return unique(csv.DictReader(f), groups)


def summarize(folder, variant=None):
    report = json.loads((folder / "report.json").read_text())
    recent = read_csv(folder, "recent.csv", {"site"}).values()
    groups = {"archive", "extended"}
    held = read_csv(folder, "long.csv", groups)
    sites = [x for x in report["recent"] if x["group"] == "site"]
    if len(recent) != sum(s["days"] for s in sites):
        raise ValueError("Incomplete technical rows")
    base = dict(scope="Research only. No execution or alerts.", reference_dt=None,
                series_sha256=report["series_sha256"], reference_sha256=report["reference_sha256"],
                symbols=sorted({r["symbol"] for r in recent}), stock_days=len(recent),
                fields=sum(s["fields"] for s in sites),
                field_differences=sum(int(r["different_fields"]) for r in recent),
                rsi_mismatches=sum(r["js_rsi_action"] != r["py_rsi_action"] for r in recent),
                sniper_mismatches=sum(r["js_sniper"] != r["py_sniper"] for r in recent),
                rsi_all_history_flips=sum(r["js_rsi_action"] != r["full_action"] for r in recent),
                rsi_next_morning_flips=sum(r["js_rsi_action"] != r["morning_action"] for r in recent))
    base["holdout"] = {}
    for name in ("rsi", "sniper"):
        rows = [r for r in held.values() if r["model"] == name]
        expected = sum(x[name]["holdout"]["all"]["count"] for x in report["long"] if x["group"] in groups)
        if not rows or len(rows) != expected:
            raise ValueError("Incomplete holdout")
        base["holdout"][name] = stats(rows)
    if variant:
        alt = json.loads((variant / "report.json").read_text())
        for attr in ("series_sha256", "reference_sha256", "packages"):
            if alt[attr] != report[attr]:
                raise ValueError("Non-comparable experiment")
        test = read_csv(variant, "long.csv", groups)
        if held.keys() != test.keys():
            raise ValueError("Mismatched holdout dates")
        for k, row in held.items():
            changed = {f for f in row if row[f] != test[k][f]}
            if changed and (k[2] != "rsi" or changed - {"threshold_a", "threshold_b", "long"}):
                raise ValueError(f"Unexpected difference for {k}")
        base["rsi_fold_experiment"] = dict(
            flag_changes=sum(held[k]["long"] != test[k]["long"] for k in held),
            holdout=stats([r for r in test.values() if r["model"] == "rsi"]))
    return base


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("baseline", type=Path)
    parser.add_argument("--variant", type=Path)
    args = parser.parse_args()
    print(json.dumps(summarize(args.baseline, args.variant), indent=2))
