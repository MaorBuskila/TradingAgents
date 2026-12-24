"""Run the fixed v22.9 memory comparison with a private, two-wave handoff."""
import argparse
from concurrent.futures import ThreadPoolExecutor
from hashlib import sha256
import math
from pathlib import Path

import exchange_calendars as xc
import pandas as pd

from scripts.memory_ab_v226 import Recorder, SYMBOLS, manager, remember
from scripts.maor_memory_v225 import outcome, publish, read, require


DAYS = ("2025-03-31", "2025-09-30")
SOURCES = ["Research archive (Yahoo-derived adjusted close)", "Stock Analysis"]
ORIGINAL_CONTROLS = {"AAPL": "one", "MSFT": "two", "NVDA": "one"}
TOLERANCE_BP = 5


def other(worker):
    return {"one": "two", "two": "one"}[worker]


def assignment(day, symbol, arm):
    require(day in DAYS and arm in ("control", "memory"), "Unknown study assignment")
    worker = ORIGINAL_CONTROLS[symbol]
    return other(worker) if (day == DAYS[1]) != (arm == "memory") else worker


def sessions(day, *, scoring=False):
    cal = xc.get_calendar("XNYS")
    if scoring:
        final = cal.session_offset(day, 5)
        first = day
    else:
        first = cal.session_offset(day, -30)
        final = day
    return list(cal.sessions_in_range(first, final).strftime("%Y-%m-%d"))


def compare(primary, secondary, dates, symbol):
    """Compare only the exact scheduled dates for the stock and its benchmark."""
    rows = []
    for series in (primary, secondary):
        names = (symbol, "SPY")
        observations = [dict(day=day, **{name: series[name][day] for name in names}) for day in dates]
        for row in observations:
            require(all(type(row[name]) in (float, int) and math.isfinite(row[name]) and row[name] > 0
                        for name in names), "Invalid or missing adjusted close")
        rows.append(observations)
    a, b = (pd.DataFrame(obs).set_index("day") for obs in rows)
    rebased = (a / a.iloc[0]) / (b / b.iloc[0]) - 1
    daily = (a.pct_change() - b.pct_change()).iloc[1:]
    gaps = dict(rebased_bp=float(rebased.abs().max().max() * 10000), daily_bp=float(daily.abs().max().max() * 10000))
    require(all(math.isfinite(v) and v <= TOLERANCE_BP for v in gaps.values()),
            f"Price discrepancy ({gaps['rebased_bp']:.3f} bp rebased, {gaps['daily_bp']:.3f} bp daily)")
    return rows, gaps


def file_hash(path):
    digest = sha256()
    with path.open("rb") as handle:
        for chunk in iter(lambda: handle.read(1048576), b""):
            digest.update(chunk)
    return digest.hexdigest()


def receipts(parquet, stockanalysis):
    names = (*SYMBOLS, "SPY")
    hashes = {name: file_hash(stockanalysis / f"{name}.json") for name in names}
    manifest = {}
    for line in (stockanalysis / "sources.txt").read_text(encoding="utf-8").splitlines():
        url, observed_at, sha, filename = line.split()
        symbol = Path(filename).stem
        route = "e" if symbol == "SPY" else "s"
        require(symbol in names and symbol not in manifest and filename == f"{symbol}.json"
                and url == f"https://api.stockanalysis.com/api/symbol/{route}/{symbol}/history?range=5Y"
                and hashes[symbol] == sha and pd.Timestamp(observed_at).tzinfo is not None,
                "Stock Analysis receipt mismatch")
        manifest[symbol] = dict(url=url, observed_at=observed_at, sha256=sha)
    require(set(manifest) == set(names), "Incomplete Stock Analysis receipts")
    return dict(research_archive_sha256=file_hash(parquet), stock_analysis=manifest)


def quotes(parquet, stockanalysis, dates):
    """Read the selected dates only. The manager handoff never requests outcome dates."""
    names = (*SYMBOLS, "SPY")
    data = pd.read_parquet(parquet, columns=["ticker", "adj_close", "date"], filters=[
        ("ticker", "in", list(names)), ("date", "in", [pd.Timestamp(day) for day in dates]),
    ])
    data["day"] = data["date"].dt.strftime("%Y-%m-%d")
    primary, secondary = {}, {}
    for name in names:
        subset = data[data["ticker"] == name]
        counts = subset.groupby("day").size()
        primary[name] = dict(zip(subset["day"], subset["adj_close"]))
        for duplicate in counts[counts > 1].index:
            primary[name][duplicate] = None
        packet = read(stockanalysis / f"{name}.json")
        require(packet["status"] == 200 and isinstance(packet["data"], list), "Invalid Stock Analysis response")
        secondary[name] = {}
        for row in packet["data"]:
            if row.get("t") not in dates:
                continue
            day = row["t"]
            secondary[name][day] = row.get("a") if day not in secondary[name] else None
    return primary, secondary


def prepare(parquet, stockanalysis):
    cases, excluded = {}, {}
    for day in DAYS:
        dates = sessions(day)
        data = quotes(parquet, stockanalysis, dates)
        for symbol in SYMBOLS:
            try:
                rows, gaps = compare(*data, dates, symbol)
                cases[day, symbol] = dict(as_of=day, sources=SOURCES, primary=rows[0], secondary=rows[1], price_gaps=gaps)
            except (KeyError, ValueError) as exc:
                excluded[f"{day}/{symbol}"] = str(exc)
    return cases, excluded


def measure(parquet, stockanalysis, folder, *, saved=None):
    source_receipts = receipts(parquet, stockanalysis)
    cases, excluded = prepare(parquet, stockanalysis)
    original = read(saved / "decisions.json") if saved is not None else None
    if original is not None:
        require(original["sources"] == source_receipts and original["excluded"] == excluded,
                "Replayed coverage differs")
        for (day, symbol), data in cases.items():
            require(read(saved / "predecision" / f"{day}-{symbol}.json") == data, "Replayed pre-decision evidence differs")
    folder.mkdir(mode=0o700, parents=True, exist_ok=False)
    inputs = folder / "predecision"
    inputs.mkdir(mode=0o700)
    for (day, symbol), data in cases.items():
        publish(inputs / f"{day}-{symbol}.json", data)
    publish(folder / "coverage.json", dict(sources=source_receipts, excluded=excluded,
                                           eligible=[f"{day}/{symbol}" for day, symbol in cases]))
    recorders = {day: Recorder(folder / "queue" / day, saved / "queue" / day if saved is not None else None)
                 for day in DAYS}
    lesson_root = folder / "private-lessons"
    for day in DAYS:
        (lesson_root / day).mkdir(mode=0o700, parents=True)

    def lesson(case):
        day, symbol = case
        return remember(lesson_root / day, cases[case], symbol, recorders[day])

    def decide(task):
        (day, symbol), arm = task
        text = lessons[day, symbol][0] if arm == "memory" else ""
        return manager(cases[day, symbol], symbol, text, assignment(day, symbol, arm), recorders[day])

    with ThreadPoolExecutor(max_workers=6) as pool:
        lessons = dict(zip(cases, pool.map(lesson, cases)))
        first = [(case, "control" if case[0] == DAYS[0] else "memory") for case in cases]
        second = [(case, "memory" if arm == "control" else "control") for case, arm in first]
        answered = dict(zip(first, pool.map(decide, first)))
        answered.update(zip(second, pool.map(decide, second)))

    pairs = {}
    for day, symbol in cases:
        case = (day, symbol)
        a, b = (answered[case, arm] for arm in ("control", "memory"))
        require(a["base_prompt_sha256"] == b["base_prompt_sha256"], "Paired prompts differ outside earlier lesson")
        pairs[f"{day}/{symbol}"] = dict(control=a, memory=b, changed=a["rating"] != b["rating"],
                                        price_gaps=cases[case]["price_gaps"], simulated_prior=lessons[case][1])
    result = dict(pairs=pairs, excluded=excluded, sources=source_receipts,
                  measurements=[dict(row, decision_day=day) for day in DAYS for row in recorders[day].rows])
    if original is not None:
        require(original["pairs"] == result["pairs"], "Replayed decision pairs differ")
        original_rows = {row["request"]: row for row in original["measurements"]}
        require(len(original_rows) == len(result["measurements"]) == 3 * len(pairs)
                and all(all(original_rows[row["request"]].get(k) == v for k, v in row.items())
                        for row in result["measurements"]), "Replayed native handoffs differ")
    publish(folder / "decisions.json", result)
    return result


def score(parquet, stockanalysis, folder):
    frozen = read(folder / "decisions.json")
    require(frozen["sources"] == receipts(parquet, stockanalysis), "Sources changed after recorded decisions")
    counts = {arm: dict(scored=0, directional_matches=0, hold=0, wait=0, zero=0, withheld=0)
              for arm in ("control", "memory")}
    outcomes = {}
    for key, pair in frozen["pairs"].items():
        day, symbol = key.split("/")
        try:
            dates = sessions(day, scoring=True)
            rows, gaps = compare(*quotes(parquet, stockanalysis, dates), dates, symbol)
            after = xc.get_calendar("XNYS").session_offset(dates[-1], 1).date().isoformat()
            result = outcome(rows[0], after, symbol)
            result["price_gaps"] = gaps
            result["secondary"] = outcome(rows[1], after, symbol)
        except (KeyError, ValueError) as exc:
            result = dict(withheld=str(exc), alpha=None)
        scores = {}
        for arm, summary in counts.items():
            rating, alpha = pair[arm]["rating"], result["alpha"]
            scores[arm] = None
            if rating in ("Wait", "Hold"):
                summary[rating.lower()] += 1
            elif alpha is None:
                summary["withheld"] += 1
            elif alpha == 0:
                summary["zero"] += 1
            else:
                require(rating in ("Overweight", "Buy", "Underweight", "Sell"), "Unexpected directional rating")
                hit = (alpha > 0) == (rating in ("Overweight", "Buy"))
                summary["scored"] += 1
                summary["directional_matches"] += int(hit)
                scores[arm] = hit
        outcomes[key] = dict(result, directional_match=scores)
    result = dict(planned_pairs=len(DAYS) * len(SYMBOLS), completed_pairs=len(frozen["pairs"]),
                  changed_pairs=sum(pair["changed"] for pair in frozen["pairs"].values()),
                  excluded=frozen["excluded"], outcomes=outcomes, counts=counts,
                  decision_receipt_sha256=file_hash(folder / "decisions.json"))
    publish(folder / "score.json", result)
    return result


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("phase", choices=("measure", "score"))
    parser.add_argument("--parquet", type=Path, required=True)
    parser.add_argument("--stockanalysis", type=Path, required=True)
    parser.add_argument("--out", type=Path, required=True)
    parser.add_argument("--replay", type=Path, help="Replay a private native handoff queue without model calls")
    args = parser.parse_args()
    if args.phase == "measure":
        result = measure(args.parquet, args.stockanalysis, args.out, saved=args.replay)
    else:
        if args.replay:
            parser.error("Use --replay with measure")
        result = score(args.parquet, args.stockanalysis, args.out)
    print(f"Pairs covered: {len(result['pairs']) if args.phase == 'measure' else result['completed_pairs']}")


if __name__ == "__main__":
    main()
