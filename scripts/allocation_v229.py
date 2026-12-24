"""Run the fixed v22.9 historical allocation comparison on the pinned archive."""
import argparse
import csv
from hashlib import sha256
from itertools import product
import json
from math import isfinite, sqrt
from pathlib import Path
from statistics import mean, stdev

import exchange_calendars as xc
import pandas as pd


ARCHIVE_SHA256 = "d078a56d7b1c36ebe5119023adc65dbce778eabf29304529607d8be417e6b395"
SYMBOLS = ("SPY", "AAPL", "MSFT", "NVDA")
WINDOWS = {2025: ("2025-01-01", "2025-12-31"), 2026: ("2026-01-01", "2026-11-30")}
ALLOCATIONS = ("core_satellites", "fixed_weights", "dynamic_cash", "risk_budget", "combined", "benchmark")
ADDITIONS = ("monthly", "quarterly", "pullback", "trend", "benchmark", "cash_control")
POLICY_LABELS = {
    "allocation": dict(zip(ALLOCATIONS, ("ליבה ולוויינים", "משקל קבוע", "מזומן משתנה", "תקציב סיכון", "משולב", "ייחוס SPY"))),
    "additions": dict(zip(ADDITIONS, ("חודשי", "רבעוני", "ירידה ביחס לממוצע", "מעל הממוצע", "ייחוס SPY", "שמירה במזומן"))),
}
STRESSES = {"ordinary": (1, 750.0), "deposit_delayed": (6, 750.0), "payment_doubled": (1, 1500.0)}
FEES_BP = (5, 10)
TOLERANCE = 1e-8


def hash_file(path):
    hashed = sha256()
    with path.open("rb") as handle:
        for chunk in iter(lambda: handle.read(1048576), b""):
            hashed.update(chunk)
    return hashed.hexdigest()


def read_prices(path):
    if hash_file(path) != ARCHIVE_SHA256:
        raise ValueError("Price archive SHA-256 differs from the preregistration")
    cal = xc.get_calendar("XNYS")
    first = cal.date_to_session(WINDOWS[2025][0], direction="next")
    start = cal.session_offset(first, -200)
    end = WINDOWS[2026][1]
    calendar = cal.sessions_in_range(start, end)
    raw = pd.read_parquet(path, columns=["date", "ticker", "open", "close", "adj_close"], filters=[
        ("ticker", "in", list(SYMBOLS)), ("date", ">=", start), ("date", "<=", pd.Timestamp(end)),
    ])
    return normalize(raw, calendar)


def normalize(raw, calendar):
    if raw.duplicated(["date", "ticker"]).any() or set(raw["ticker"]) != set(SYMBOLS):
        raise ValueError("Price observations are duplicated or a listing is missing")
    if not all(isfinite(v) and v > 0 for v in raw[["open", "close", "adj_close"]].to_numpy().flat):
        raise ValueError("Nonpositive or invalid price observation")
    if set(raw["date"]) != set(calendar):
        raise ValueError("Missing or non-session bars")
    quotes = raw.copy()
    quotes["adjusted_open"] = quotes["open"] * quotes["adj_close"] / quotes["close"]
    opens = quotes.pivot(index="date", columns="ticker", values="adjusted_open").reindex(calendar)[list(SYMBOLS)]
    closes = quotes.pivot(index="date", columns="ticker", values="adj_close").reindex(calendar)[list(SYMBOLS)]
    if not all(isfinite(v) and v > 0 for frame in (opens, closes) for v in frame.to_numpy().flat):
        raise ValueError("Missing or invalid aligned adjusted bars")
    return opens, closes


def schedule(days, stress):
    deposit_day, payment = STRESSES[stress]
    by_month = {}
    for today in days:
        by_month.setdefault(today.month, []).append(today)
    first = {sessions[0] for sessions in by_month.values()}
    deposits = {sessions[deposit_day - 1] for sessions in by_month.values() if len(sessions) >= deposit_day}
    payments = {sessions[0]: payment for month, sessions in by_month.items() if month in (6, 11)}
    return first, deposits, payments


def signals(closes):
    previous = closes.shift(1)
    return dict(prior_date=pd.Series(closes.index, index=closes.index).shift(1),
                previous=previous, mean200=closes["SPY"].rolling(200).mean().shift(1),
                mean20=closes["MSFT"].rolling(20).mean().shift(1),
                vol60=closes.pct_change().rolling(60).std(ddof=1).shift(1))


def allocation(policy, when, inputs):
    ratios = dict.fromkeys(SYMBOLS, 0.25)
    fraction = 0.10
    if policy == "core_satellites":
        ratios = {sym: 0.70 if sym == "SPY" else 0.10 for sym in SYMBOLS}
    elif policy == "benchmark":
        ratios = {sym: 1.0 if sym == "SPY" else 0.0 for sym in SYMBOLS}
    if policy in ("dynamic_cash", "combined"):
        price, average = inputs["previous"].at[when, "SPY"], inputs["mean200"].at[when]
        if not isfinite(price) or not isfinite(average):
            raise ValueError("Prior SPY long moving average unavailable")
        fraction = 0.10 if price > average else 0.25
    if policy in ("risk_budget", "combined"):
        volatility = inputs["vol60"].loc[when]
        if any(not isfinite(value) or value <= 0 for value in volatility):
            raise ValueError("Prior sample volatility unavailable or zero")
        inverse = 1 / volatility
        ratios = {sym: float(inverse[sym] / inverse.sum()) for sym in SYMBOLS}
        if policy == "combined":
            ratios = {sym: (weight + 0.25) / 2 for sym, weight in ratios.items()}
    return {sym: weight * (1 - fraction) for sym, weight in ratios.items()}, fraction


def transact(shares, symbol, gross, price, fee, sleeve):
    if abs(gross) <= TOLERANCE:
        return None
    qty = gross / price
    shares[symbol] += qty
    return dict(symbol=symbol, side="buy" if gross > 0 else "sell", sleeve=sleeve, shares=qty,
                adjusted_open=price, gross=abs(gross), fee=fee * abs(gross))


def rebalance(shares, cash, prices, weights, fee):
    current = {sym: shares[sym] * prices[sym] for sym in SYMBOLS}
    wealth = cash + sum(current.values())
    floor, ceiling = 0.0, wealth
    # Net equity is self-financing after fees on both sales and purchases.
    for _ in range(60):
        candidate = (floor + ceiling) / 2
        fees = fee * sum(abs(weights[sym] * candidate - current[sym]) for sym in SYMBOLS)
        if candidate + fees > wealth:
            ceiling = candidate
        else:
            floor = candidate
    changes = {sym: weights[sym] * floor - current[sym] for sym in SYMBOLS}
    trades = []
    for sym in sorted(SYMBOLS, key=changes.get):
        trade = transact(shares, sym, changes[sym], prices[sym], fee, "allocation")
        if trade:
            trades.append(trade)
            cash -= changes[sym] + trade["fee"]
    if cash < -TOLERANCE:
        raise ValueError("Cash negative after transaction costs")
    return cash, trades, cash / (cash + sum(shares[sym] * prices[sym] for sym in SYMBOLS))


def can_add(policy, when, inputs):
    if policy in ("monthly", "benchmark"):
        return True
    if policy == "quarterly":
        return when.month in (1, 4, 7, 10)
    if policy == "cash_control":
        return False
    close, average = inputs["previous"].at[when, "MSFT"], inputs["mean20"].at[when]
    if not isfinite(close) or not isfinite(average):
        raise ValueError("Prior MSFT short moving average unavailable")
    return close < average if policy == "pullback" else close > average


def risk(returns):
    wealth = peak = 1.0
    worst, peak_day, trough, peak_before_trough = 0.0, 0, None, None
    path = [wealth]
    for step, rate in enumerate(returns, 1):
        wealth *= 1 + rate
        path.append(wealth)
        if wealth >= peak:
            peak, peak_day = wealth, step
        elif wealth / peak - 1 < worst:
            worst, trough, peak_before_trough = wealth / peak - 1, step, peak_day
    recovery = next((i for i in range(trough + 1, len(path)) if path[i] >= path[peak_before_trough]), None) if trough else None
    standard = stdev(returns) if len(returns) >= 2 else None
    downside = sqrt(mean(min(0, rate) ** 2 for rate in returns)) if returns else None
    return dict(net_twr=wealth - 1, max_drawdown=worst, drawdown_status="none" if trough is None else
                "unresolved" if recovery is None else "recovered",
                trough_to_recovery_sessions=recovery-trough if recovery is not None else None,
                volatility_annualized=standard * sqrt(252) if standard is not None else None,
                sharpe=mean(returns) * sqrt(252) / standard if standard else None,
                sortino=mean(returns) * sqrt(252) / downside if downside else None)


def run_path(opens, closes, inputs, year, family, policy, stress, fee_bp):
    lower, upper = WINDOWS[year]
    days = closes.loc[lower:upper].index
    if not len(days):
        raise ValueError("No observations in evaluation window")
    first, deposits, payments = schedule(days, stress)
    fee = fee_bp / 10000
    cash = previous_wealth = 10000.0
    original_shares, new_paid, new_cash, original_cash = 0.0, 0.0, 0.0, 2000.0
    all_deposits, all_paid, all_fees, all_turnover, all_trades = 0.0, 0.0, 0.0, 0.0, 0
    positions = dict.fromkeys(SYMBOLS, 0.0)
    rows, returns = [], []
    base = dict(year=year, family=family, policy=policy, stress=stress, fee_bp=fee_bp)
    for step, when in enumerate(days):
        before = dict(positions)
        scheduled = when in first
        deposit = 500.0 if when in deposits else 0.0
        all_deposits += deposit
        cash += deposit
        new_cash += deposit
        due = payments.get(when, 0.0)
        opening_cash = cash
        deficit = max(0.0, due - cash)
        trades, target, actual, paid, closing_wealth, daily = [], None, None, 0.0, None, None
        if deficit <= TOLERANCE:
            paid = due
            cash -= paid
            all_paid += paid
            if family == "additions":
                from_original = min(original_cash, paid)
                original_cash -= from_original
                new_paid += paid - from_original
                new_cash -= paid - from_original
            open_now = {sym: float(opens.at[when, sym]) for sym in SYMBOLS}
            if family == "allocation" and scheduled:
                weights, target = allocation(policy, when, inputs)
                cash, trades, actual = rebalance(positions, cash, open_now, weights, fee)
            if family == "additions":
                if step == 0:
                    initial = transact(positions, "MSFT", 8000.0 / (1 + fee), open_now["MSFT"], fee, "opening_holding")
                    original_shares = initial["shares"]
                    trades.append(initial)
                    cash -= 8000.0
                if scheduled and can_add(policy, when, inputs):
                    remaining = sum(value for session, value in payments.items() if session > when)
                    spend = min(new_cash, max(0.0, cash - remaining))
                    if spend > TOLERANCE:
                        symbol = "SPY" if policy == "benchmark" else "MSFT"
                        trades.append(transact(positions, symbol, spend / (1 + fee), open_now[symbol], fee, "new_money"))
                        cash -= spend
                        new_cash -= spend
            if cash < -TOLERANCE:
                raise ValueError("Negative cash in a completed session")
            closing_wealth = cash + sum(positions[sym] * float(closes.at[when, sym]) for sym in SYMBOLS)
            denominator = previous_wealth + deposit - paid
            if denominator <= 0:
                raise ValueError("Unfunded external flow leaves no return denominator")
            daily = closing_wealth / denominator - 1
            returns.append(daily)
            previous_wealth = closing_wealth
        session_fees, session_turnover = sum(t["fee"] for t in trades), sum(t["gross"] for t in trades)
        all_fees += session_fees
        all_turnover += session_turnover
        all_trades += len(trades)
        prior = inputs["prior_date"].at[when]
        rows.append(dict(base, day=when.date().isoformat(), prior_signal_day=prior.date().isoformat(),
                         scheduled_trade=scheduled, deposit=deposit, payment_due=due, payment_paid=paid,
                         obligation_deficit=deficit, cash_before_payment=opening_cash, cash_at_close=cash if not deficit else None,
                         closing_wealth=closing_wealth, daily_time_weighted_return=daily, target_cash_ratio=target,
                         achieved_cash_ratio=actual, trades=trades, fees=session_fees, gross_turnover=session_turnover,
                         opening_shares=before, closing_shares=dict(positions),
                         opening_holding_shares=original_shares if family == "additions" else None,
                         contribution_cash=new_cash if family == "additions" else None,
                         initial_reserve_remaining=original_cash if family == "additions" else None))
        if deficit > TOLERANCE:
            break

    terminal = rows[-1]
    complete = terminal["closing_wealth"] is not None
    worth = terminal["closing_wealth"]
    result = dict(base, completed=complete, sessions=len(rows), terminal_value=worth, terminal_date=terminal["day"],
                  unpaid_obligation=None if complete else terminal["obligation_deficit"],
                  external_deposits=all_deposits, external_payments=all_paid,
                  net_dollar_gain=worth - 10000.0 - all_deposits + all_paid if complete else None,
                  fees=all_fees, trade_count=all_trades, gross_turnover=all_turnover,
                  original_holding=None, additional_capital=None,
                  **(risk(returns) if complete else dict.fromkeys(risk([]))))
    if complete and family == "additions":
        terminal_prices = closes.loc[pd.Timestamp(terminal["day"])]
        opening_worth = original_shares * float(terminal_prices["MSFT"])
        portfolio_new = (sum(positions[sym] * float(terminal_prices[sym]) for sym in SYMBOLS)
                         - opening_worth + new_cash)
        result["original_holding"] = dict(symbol="MSFT", capital_inclusive_of_fee=8000.0, shares=original_shares,
                                          terminal_value=opening_worth, net_return=opening_worth / 8000.0 - 1,
                                          remaining_reserve=original_cash)
        result["additional_capital"] = dict(deposited=all_deposits, paid_obligations=new_paid, uninvested_cash=new_cash,
                                            terminal_value=portfolio_new, net_dollar_gain=portfolio_new - all_deposits + new_paid)
    return result, rows


def execute(opens, closes):
    source_signals = signals(closes)
    paths, ledger = [], []
    families = {"allocation": ALLOCATIONS, "additions": ADDITIONS}
    for family, policies in families.items():
        for year, policy, stress, fee in product(WINDOWS, policies, STRESSES, FEES_BP):
            result, rows = run_path(opens, closes, source_signals, year, family, policy, stress, fee)
            paths.append(result)
            ledger.extend(rows)
    benchmarks = {(row["year"], row["family"], row["stress"], row["fee_bp"]): row for row in paths if row["policy"] == "benchmark"}
    for row in paths:
        benchmark = benchmarks[row["year"], row["family"], row["stress"], row["fee_bp"]]
        spread = row["net_twr"] - benchmark["net_twr"] if row["completed"] and benchmark["completed"] else None
        row["net_twr_benchmark_spread"] = spread
    finished = sum(row["completed"] for row in paths)
    dashboard = [["מסלולי הקצאה היסטוריים", str(len(paths))], ["מסלולים שהושלמו", str(finished)],
                 ["מסלולים שנעצרו בחוסר מזומן", str(len(paths)-finished)], ["חלונות היסטוריים נפרדים", "2025 · ינואר–נובמבר 2026"]]
    for row in paths:
        if row["stress"] != "ordinary" or row["fee_bp"] != 5:
            continue
        family = "הקצאה" if row["family"] == "allocation" else "כסף חדש"
        policy = POLICY_LABELS[row["family"]][row["policy"]]
        performance = (f"תשואה {row['net_twr']:+.2%} · ירידה {row['max_drawdown']:.2%}"
                       if row["completed"] else "נעצר בחוסר מזומן")
        dashboard.append([f"{row['year']} · {family} · {policy}", performance])
    return dict(price_archive_sha256=ARCHIVE_SHA256, completed=finished, infeasible=len(paths) - finished,
                paths=paths, ledger_rows=len(ledger), dashboard_rows=dashboard), ledger


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--prices", type=Path, required=True)
    parser.add_argument("--out", type=Path, required=True)
    args = parser.parse_args()
    summary, ledger = execute(*read_prices(args.prices))
    args.out.mkdir(mode=0o700, parents=True, exist_ok=False)
    with (args.out / "summary.json").open("x", encoding="utf-8") as handle:
        json.dump(summary, handle, indent=2, allow_nan=False)
        handle.write("\n")
    with (args.out / "ledger.csv").open("x", encoding="utf-8", newline="") as handle:
        writer = csv.DictWriter(handle, fieldnames=list(ledger[0]))
        writer.writeheader()
        for row in ledger:
            writer.writerow({key: json.dumps(value, allow_nan=False, separators=(",", ":"))
                             if isinstance(value, (dict, list)) else value for key, value in row.items()})
    print(f"{summary['completed']} of {len(summary['paths'])} fictional allocation paths completed.")


if __name__ == "__main__":
    main()
