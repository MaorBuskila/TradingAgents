"""Replay frozen RSI DT entries with costs and a passive same-universe benchmark."""
import argparse
from dataclasses import dataclass
from hashlib import sha256
import json
from pathlib import Path

import exchange_calendars as xc
import numpy as np
import pandas as pd

CAPITAL = 100_000.0
COSTS = (0, 1, 5, 10, 25)
FIELDS = ["symbol", "date", "open", "high", "low", "close", "atr", "old", "new"]
COLUMNS = ["symbol", "strategy", "bps", "signal_date", "entry_date", "exit_date",
           "sessions", "entry", "exit", "atr", "shares", "reason", "cost", "net_pnl"]


def require(condition, message):
    if not condition:
        raise ValueError(message)


def read_panel(path, reference=False):
    """Accept only a rectangular panel of completed, ordered US trading sessions."""
    df = pd.read_csv(path, float_precision="round_trip", dtype={"symbol": str, "date": str})
    if reference:
        require(df.symbol.nunique() == 1, "Expected one benchmark instrument")
        df["atr"], df["old"], df["new"] = 1., 0, 0
    df = df[FIELDS].copy()
    require(len(df) and not df.isna().any().any(), "Empty or incomplete panel")
    require(df.symbol.str.fullmatch(r"[A-Z][A-Z0-9.-]*").all(), "Bad symbol")
    require(df.date.str.fullmatch(r"[0-9]{4}-[0-9]{2}-[0-9]{2}").all(), "Bad date")
    numbers = df[FIELDS[2:]].to_numpy(float)
    require(np.isfinite(numbers).all() and (numbers[:, :5] > 0).all(), "Invalid price or ATR")
    require(np.isin(numbers[:, 5:], [0, 1]).all(), "Signals must be binary")
    o, h, low, c = numbers[:, :4].T
    require(((low <= np.minimum(o, c)) & (h >= np.maximum(o, c))).all(), "Invalid OHLC")
    calendar = xc.get_calendar("XNYS", start=df.date.min()[:4]+"-01-01",
                              end=df.date.max()[:4]+"-12-31")
    days = calendar.sessions_in_range(df.date.min(), df.date.max()).strftime("%Y-%m-%d").tolist()
    require(len(days) >= 2, "Need two or more sessions")
    panels = {}
    for symbol, group in df.groupby("symbol"):
        require(group.date.tolist() == days, f"Missing, duplicate or unordered session in {symbol}")
        panels[symbol] = group[FIELDS[2:]].to_numpy(float)
    return days, panels


@dataclass
class PathResult:
    equity: np.ndarray
    invested: np.ndarray
    opening: np.ndarray
    ledger: list


def execute(symbol, days, bars, strategy, bps, capital, *, target_first=False):
    """One independently funded symbol. Signals are read only from a finished bar."""
    require(strategy in {"old", "new", "hold", "spy"}, "Unknown strategy")
    require(0 <= bps < 10_000 and capital > 0, "Invalid cost or starting capital")
    require(len(days) == len(bars) > 0, "Mismatched inputs")
    passive = strategy in {"hold", "spy"}
    flag = 5 if strategy == "old" else 6
    fee = bps / 10_000
    cash, shares = capital, 0.
    ledger = []
    equity, invested, opening = np.zeros((3, len(days)))
    for i, day in enumerate(days):
        op, high, low, close = bars[i, :4]
        buy = i == 0 if passive else i > 0 and bars[i-1, flag] == 1
        if not shares and buy:
            start, entry, basis = i, op, cash
            shares = basis / ((1 + fee) * entry)
            cash = 0.
            atr = 0. if passive else bars[i-1, 4]
            stop, target = entry - atr, entry + 2 * atr
        invested[i] = shares * op
        opening[i] = cash + invested[i]
        reason = None
        if shares and not passive:
            if op <= stop:
                price, reason = op, "gap_stop"
            elif op >= target:
                price, reason = op, "gap_target"
            elif low <= stop and high >= target:
                price, reason = (target, "both_target") if target_first else (stop, "both_stop")
            elif low <= stop:
                price, reason = stop, "stop"
            elif high >= target:
                price, reason = target, "target"
            elif i - start == 9:
                price, reason = close, "timeout"
        if shares and reason is None and i == len(days)-1:
            price, reason = close, "end"
        if reason is not None:
            cash = shares * price * (1 - fee)
            cost = shares * (entry + price) * fee
            ledger.append(dict(zip(COLUMNS, (
                symbol, strategy, bps, None if passive else days[start-1], days[start], day,
                i-start+1, entry, price, atr, shares, reason, cost, cash-basis
            ), strict=True)))
            shares = 0.
        equity[i] = cash + shares * close
    require(shares == 0 and np.all(equity > 0), "Position or cash accounting failure")
    require(np.isclose(cash, capital + sum(t["net_pnl"] for t in ledger), rtol=1e-11),
            "Unreconciled ledger")
    return PathResult(equity, invested, opening, ledger)


def statistics(equity, capital):
    values = np.r_[capital, equity]
    rets = values[1:] / values[:-1] - 1
    dd = 100 * (values / np.maximum.accumulate(values) - 1)
    vol = rets.std(ddof=1) if len(rets) > 1 else 0.
    ratio = equity[-1] / capital
    return dict(ending=equity[-1], return_pct=100*(ratio-1), cagr_pct=100*(ratio**(252/len(rets))-1),
                drawdown_pct=dd.min(), sharpe=np.sqrt(252)*rets.mean()/vol if vol else 0.,
                volatility_pct=100*np.sqrt(252)*vol), dd[1:]


def summarize(paths, capital):
    nav = np.sum([p.equity for p in paths], axis=0)
    exposure = 100 * np.sum([p.invested for p in paths], axis=0) / np.sum(
        [p.opening for p in paths], axis=0)
    trades = [t for p in paths for t in p.ledger]
    s, dd = statistics(nav, capital)
    s.update(exposure_pct=exposure.mean(), trades=len(trades),
             cost=sum(t["cost"] for t in trades), wins=sum(t["net_pnl"] > 0 for t in trades),
             dual_touches=sum(t["reason"].startswith("both_") for t in trades))
    return s, nav, dd, exposure, trades


def planned_weights(paths, capital):
    # Eligibility at today's open is known at yesterday's close. Valuations use
    # yesterday's NAV, so neither opening gaps nor intraday exits affect sizing.
    prior = np.array([np.r_[capital / len(paths), p.equity[:-1]] for p in paths])
    scheduled = np.array([p.invested > 0 for p in paths])
    return np.clip((prior * scheduled).sum(axis=0) / prior.sum(axis=0), 0, 1)


def spy_control(bars, weights, bps):
    """Rebalance one SPY position to planned portfolio weights on each open."""
    require(len(weights) == len(bars) and np.all((weights >= 0) & (weights <= 1)),
            "Invalid opening weights")
    cash, units, total_cost = CAPITAL, 0., 0.
    fee = bps / 10_000
    nav = np.empty(len(weights))
    for i, w in enumerate(weights):
        op, close = bars[i, 0], bars[i, 3]
        held = units * op
        difference = w * (cash + held) - held
        # Solve held + order = weight * (opening wealth - abs(order) * fee).
        order = difference / (1 + np.sign(difference) * fee * w)
        cash -= order + abs(order) * fee
        units = (held + order) / op
        total_cost += abs(order) * fee
        require(cash > -1e-6 and units >= -1e-8, "Leveraged SPY control")
        nav[i] = cash + units * close
    liquidation = units * bars[-1, 3] * fee
    nav[-1] -= liquidation
    stats, _ = statistics(nav, CAPITAL)
    stats.update(exposure_pct=100*weights.mean(), cost=total_cost+liquidation)
    return stats, nav


def run(panel, output, benchmark=None):
    dates, stocks = read_panel(panel)
    groups = {"old": stocks, "new": stocks, "hold": stocks}
    if benchmark:
        bench_dates, groups["spy"] = read_panel(benchmark, reference=True)
        require(bench_dates == dates and set(groups["spy"]) == {"SPY"}, "Wrong SPY dates or ticker")
    require(not output.exists(), "Use a fresh output directory")
    years = np.array([int(day[:4]) for day in dates])
    totals, annual, names, fills, curves, bounds = [], [], [], [], [], []
    controls, control_curves = [], []
    for strategy, universe in groups.items():
        pocket = CAPITAL / len(universe)
        for bps in COSTS:
            paths = {s: execute(s, dates, rows, strategy, bps, pocket)
                     for s, rows in universe.items()}
            metrics, nav, dd, exposure, trades = summarize(list(paths.values()), CAPITAL)
            key = dict(strategy=strategy, bps=bps)
            if benchmark and strategy in {"old", "new"}:
                weights = planned_weights(list(paths.values()), CAPITAL)
                ctrl, values = spy_control(groups["spy"]["SPY"], weights, bps)
                controls.append(dict(**key, **ctrl))
                control_curves.append(pd.DataFrame(dict(**key, date=dates, equity=values,
                                                       planned_pct=100*weights)))
            totals.append(dict(**key, **metrics))
            fills.extend(trades)
            curves.append(pd.DataFrame(dict(**key, date=dates, equity=nav, drawdown_pct=dd,
                                            exposure_pct=exposure)))
            for year in np.unique(years):
                positions = np.flatnonzero(years == year)
                start = positions[0]
                base = nav[start-1] if start else CAPITAL
                result, _ = statistics(nav[positions], base)
                annual.append(dict(**key, year=year, exposure_pct=exposure[positions].mean(), **result))
            if bps == 5:
                for s, path in paths.items():
                    names.append(dict(**key, symbol=s, **summarize([path], pocket)[0]))
                if strategy in {"old", "new"}:
                    optimistic = [execute(s, dates, rows, strategy, bps, pocket, target_first=True)
                                  for s, rows in universe.items()]
                    bounds.append(dict(**key, **summarize(optimistic, CAPITAL)[0]))
    metrics = pd.DataFrame(totals)
    gross = metrics[metrics.bps == 0].set_index("strategy").return_pct
    metrics["drag_pp"] = metrics.strategy.map(gross) - metrics.return_pct
    output.mkdir(parents=True)
    tables = {"metrics": metrics, "equity": pd.concat(curves), "years": pd.DataFrame(annual),
              "trades": pd.DataFrame(fills, columns=COLUMNS), "symbols": pd.DataFrame(names),
              "target_first": pd.DataFrame(bounds)}
    if benchmark:
        tables.update(spy_controls=pd.DataFrame(controls), spy_daily=pd.concat(control_curves))
    for name, data in tables.items():
        data.to_csv(output / (name+".csv"), index=False, float_format="%.17g")
    manifest = dict(first=dates[0], last=dates[-1], sessions=len(dates), symbols=list(stocks),
                    capital=CAPITAL, one_way_bps=COSTS, panel_sha256=sha256(panel.read_bytes()).hexdigest(),
                    spy_sha256=sha256(benchmark.read_bytes()).hexdigest() if benchmark else None)
    (output/"manifest.json").write_text(json.dumps(manifest, indent=2)+"\n")
    return metrics


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("panel", type=Path)
    parser.add_argument("output", type=Path)
    parser.add_argument("--spy", type=Path)
    args = parser.parse_args()
    print(run(args.panel, args.output, args.spy).to_string(index=False))
