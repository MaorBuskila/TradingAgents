"""Validate copied valuation snapshots and compare expressly synthetic cash policies offline."""
import argparse
from collections import defaultdict
from datetime import date, datetime
from decimal import Decimal, InvalidOperation
from math import sqrt
import json
from pathlib import Path
from statistics import mean, stdev


ZERO, ONE = Decimal(0), Decimal(1)
CENT = Decimal("0.01")
MARKET_KINDS = {"stock", "etf"}


def amount(value, *, minimum=None):
    if isinstance(value, bool) or not isinstance(value, (int, float, Decimal, str)):
        raise ValueError("Monetary amount is missing or invalid")
    try:
        parsed = Decimal(str(value))
    except InvalidOperation as exc:
        raise ValueError("Invalid numeric amount") from exc
    if not parsed.is_finite() or (minimum is not None and parsed < minimum):
        raise ValueError("Invalid numeric amount")
    return parsed


def timestamp(value):
    stamp = datetime.fromisoformat(value.replace("Z", "+00:00"))
    if stamp.utcoffset() is None:
        raise ValueError("Timestamp must include a time zone")
    return stamp


def same_total(a, b):
    return abs(a - b) <= CENT


def index(rows, key):
    result = {}
    for row in rows:
        value = key(row)
        if not value or value in result:
            raise ValueError("Missing or repeated record identity")
        result[value] = row
    return result


class Fx:
    def __init__(self, rows, reporting):
        if reporting == "ILA" or not reporting:
            raise ValueError("Use a full reporting currency")
        self.reporting = reporting
        self.rates = index(rows, lambda r: (r["day"], r["currency"]))
        for (day, currency), row in self.rates.items():
            date.fromisoformat(day)
            if currency in ("ILA", reporting) or row["reporting"] != reporting or not row["source"]:
                raise ValueError("Invalid FX source or pair")
            if amount(row["rate"]) <= 0:
                raise ValueError("Nonpositive FX rate")

    def convert(self, value, currency, day):
        if currency == "ILA":
            value, currency = value / 100, "ILS"
        if currency == self.reporting:
            return value
        row = self.rates.get((day, currency))
        if row is None:
            raise ValueError(f"Missing {currency} to {self.reporting} rate on {day}")
        return value * amount(row["rate"])


def valuation(snapshot, fx):
    at = timestamp(snapshot["at"])
    confirmed = timestamp(snapshot["confirmed_at"])
    if confirmed < at or not snapshot["confirmation_version"] or not snapshot["source"]:
        raise ValueError("Snapshot needs dated confirmation, source and version")
    day = at.date().isoformat()
    accounts = index(snapshot["accounts"], lambda account: account["id"])
    assets = index(snapshot["positions"], lambda row: row["id"])
    positions, excluded, missing = [], [], []
    native_totals, reported_totals = defaultdict(Decimal), defaultdict(Decimal)
    for ident, row in assets.items():
        scope = row["scope"]
        if scope in ("watchlist", "simulation"):
            excluded.append(ident)
            continue
        kind = row["kind"]
        if scope != "asset" or kind not in MARKET_KINDS | {"cash", "managed", "bond"} or not row["source"]:
            raise ValueError("Invalid asset scope, kind or source")
        if row.get("liquid_on") is not None:
            date.fromisoformat(row["liquid_on"])
        acct = accounts[row["account"]]
        currency = row["currency"]
        if currency != acct["currency"] or currency == "ILA" or not acct["source"]:
            raise ValueError("Reported position must use full account currency and a sourced account")
        value = amount(row["value"], minimum=ZERO)
        quantity, price = row.get("quantity"), row.get("price")
        if kind in MARKET_KINDS:
            if not row.get("symbol") or not row.get("exchange"):
                raise ValueError("Market holdings require symbol and exchange")
            if quantity is None or price is None:
                missing.append(ident)
            else:
                quantity, price = amount(quantity, minimum=ZERO), amount(price, minimum=ZERO)
                price_unit = row.get("price_unit", currency)
                if price_unit not in (currency, "ILA") or (price_unit == "ILA" and currency != "ILS"):
                    raise ValueError("Price and valuation currency mismatch")
                native = quantity * price / (100 if price_unit == "ILA" else 1)
                if not same_total(native, value):
                    raise ValueError(f"Quantity and price do not reconcile for {ident}")
        cost = row.get("cost")
        reporting_cost = None
        if cost is not None:
            if not cost["source"] or cost["currency"] == "ILA" or date.fromisoformat(cost["day"]) > at.date():
                raise ValueError("Invalid original cost basis")
            reporting_cost = fx.convert(amount(cost["amount"], minimum=ZERO), cost["currency"], cost["day"])
        report_value = fx.convert(value, currency, day)
        native_totals[row["account"]] += value
        reported_totals[row["account"]] += report_value
        positions.append(dict(**row, reporting_value=report_value, reporting_cost=reporting_cost,
                              cost_basis_status="verified" if reporting_cost is not None else "missing"))
    for ident, account in accounts.items():
        if account["currency"] == "ILA" or not account["source"]:
            raise ValueError("Invalid account")
        total = account.get("control_total")
        if total is None or not same_total(native_totals[ident], amount(total, minimum=ZERO)):
            raise ValueError(f"Unreconciled control total for {ident}")
    verified = not missing
    total = sum(reported_totals.values(), ZERO) if verified else None
    return dict(at=snapshot["at"], confirmed_at=snapshot["confirmed_at"], source=snapshot["source"],
                confirmation_version=snapshot["confirmation_version"], verified=verified, positions=positions,
                missing_quantities_or_prices=missing, excluded=excluded, accounts=dict(reported_totals), total=total)


def cash_flows(rows, accounts, fx):
    external, internal = defaultdict(Decimal), defaultdict(list)
    for row in index(rows, lambda item: item["id"]).values():
        key, kind = timestamp(row["at"]), row["kind"]
        if not row["source"] or row["account"] not in accounts or row["currency"] != accounts[row["account"]]:
            raise ValueError("Cash-flow provenance or account currency mismatch")
        value = fx.convert(amount(row["amount"], minimum=ZERO), row["currency"], key.date().isoformat())
        if kind in ("deposit", "withdrawal"):
            external[key] += value if kind == "deposit" else -value
        elif kind in ("transfer_in", "transfer_out"):
            internal[row["transfer"]].append((key, row["account"], kind, value))
        else:
            raise ValueError("Unknown cash-flow type")
    for key, entries in internal.items():
        if (not key or len(entries) != 2 or entries[0][0] != entries[1][0] or entries[0][1] == entries[1][1]
                or {r[2] for r in entries} != {"transfer_in", "transfer_out"}
                or not same_total(entries[0][3], entries[1][3])):
            raise ValueError(f"Unmatched internal transfer {key}")
    return dict(external), len(internal)


def performance(values, external, benchmark, reporting, periods_per_year):
    points = [timestamp(v["at"]) for v in values]
    if any(time not in points[1:] for time in external):
        raise ValueError("External flows require an ending valuation at the same instant")
    if any(v["total"] is None or v["total"] <= 0 for v in values):
        return dict(status="unverified_valuation", return_net_of_external_flows=None)
    if len(values) < 2:
        return dict(status="insufficient_valuations", return_net_of_external_flows=None)
    paired = index(benchmark["values"], lambda row: timestamp(row["at"]))
    if (list(paired) != points or benchmark["currency"] != reporting or benchmark["total_return"] is not True
            or not benchmark["source"]):
        raise ValueError("Benchmark must match portfolio dates, reporting currency and distributions")
    returns = []
    baseline = [amount(paired[point]["value"]) for point in points]
    if any(v <= 0 for v in baseline):
        raise ValueError("Invalid benchmark value")
    for previous, current, at in zip(values, values[1:], points[1:]):
        value = current["total"] - external.get(at, ZERO)
        if value <= 0:
            raise ValueError("Invalid portfolio value before ending external flow")
        returns.append(float(value / previous["total"] - ONE))
    wealth, peak, worst, trough, worst_peak, peak_index = 1.0, 1.0, 0.0, None, None, 0
    path = [1.0]
    for i, rate in enumerate(returns, 1):
        wealth *= 1 + rate
        path.append(wealth)
        if wealth >= peak:
            peak, peak_index = wealth, i
        elif wealth / peak - 1 < worst:
            worst, trough, worst_peak = wealth / peak - 1, i, peak_index
    recovery = (next((i for i in range(trough + 1, len(path)) if path[i] >= path[worst_peak]), None)
                if trough is not None else None)
    annual_factor = sqrt(periods_per_year) if type(periods_per_year) is int and periods_per_year > 0 else None
    excess = None
    if all(paired[point].get("risk_free_period") is not None for point in points[1:]):
        excess = [rate - float(amount(paired[point]["risk_free_period"])) for rate, point in zip(returns, points[1:])]
    adequate_risk = len(returns) >= 3 and annual_factor is not None
    risk = stdev(returns) if adequate_risk else None
    downside = sqrt(mean(min(0, r) ** 2 for r in excess)) if adequate_risk and excess is not None else None
    return dict(status="verified", intervals=len(returns), return_net_of_external_flows=wealth - 1,
                benchmark_return=baseline[-1] / baseline[0] - ONE, annualized_volatility=risk * annual_factor if risk is not None else None,
                sharpe=(mean(excess) * annual_factor / stdev(excess) if adequate_risk and excess is not None and stdev(excess) else None),
                sortino=mean(excess) * annual_factor / downside if downside else None, max_drawdown=worst,
                peak_at=values[worst_peak]["at"] if trough is not None else None,
                trough_at=values[trough]["at"] if trough is not None else None,
                recovery_at=values[recovery]["at"] if recovery is not None else None,
                unrecovered=trough is not None and recovery is None)


def exposure(positions, compositions, day):
    groups = {kind: defaultdict(Decimal) for kind in ("company", "company_direct", "company_indirect", "sector", "theme", "liquidity")}
    unknown, total, source_dates = ZERO, ZERO, {}
    for row in positions:
        value = row["reporting_value"]
        total += value
        available = row.get("liquid_on")
        liquidity = "available" if available and available <= day else "restricted" if available else "unknown"
        groups["liquidity"][liquidity] += value
        if row["kind"] == "cash":
            continue
        if row["kind"] == "stock":
            instrument = row["symbol"] + "@" + row["exchange"]
            classification = row.get("classification")
            current = classification and date.fromisoformat(classification["day"]) <= date.fromisoformat(day)
            components = [dict(classification if current else {}, company=instrument, weight=ONE)]
            if current:
                if not classification["source"]:
                    raise ValueError("Direct company classifications need a source")
                source_dates[row["id"]] = dict(day=classification["day"], source=classification["source"])
        else:
            choices = [r for r in compositions if r["position"] == row["id"] and r["day"] <= day]
            match = max(choices, key=lambda r: r["day"], default=None)
            components = match["components"] if match else []
            if match:
                source_dates[row["id"]] = dict(day=match["day"], source=match["source"])
        unique = index(components, lambda item: item["company"])
        covered = sum((amount(c["weight"], minimum=ZERO) for c in unique.values()), ZERO)
        if covered > ONE:
            raise ValueError("Wrapper components exceed the allocated value")
        unknown += value * (ONE - covered)
        for company, component in unique.items():
            stake = value * amount(component["weight"])
            groups["company"][company] += stake
            groups["company_direct" if row["kind"] == "stock" else "company_indirect"][company] += stake
            groups["sector"][component.get("sector") or "unknown"] += stake
            for theme in set(component.get("themes", [])):
                groups["theme"][theme] += stake
    return dict(denominator=total, unknown_lookthrough=unknown, dates=source_dates,
                coverage=ONE - unknown / total if total else None,
                **{key: dict(values) for key, values in groups.items()})


def target_at(policy, step, total):
    entries = [target for target in policy["targets"] if target["step"] <= step]
    if not entries:
        raise ValueError("Cash policy requires a target at the first step")
    item = max(entries, key=lambda target: target["step"])
    value = amount(item["value"], minimum=ZERO)
    if item["unit"] == "fraction" and value <= ONE:
        return value * total, value
    if item["unit"] == "currency":
        return value, ZERO
    raise ValueError("Cash target must be a money amount or a fraction between zero and one")


def simulate(snapshot, policy, scenario, composition):
    if not snapshot["verified"] or scenario.get("synthetic") is not True:
        raise ValueError("Cash scenario requires a verified synthetic starting snapshot")
    day = snapshot["at"][:10]
    positions = [dict(row) for row in snapshot["positions"] if row["kind"] != "cash"]
    cash_positions = {row["id"]: row for row in snapshot["positions"] if row["kind"] == "cash"}
    mature = {ident for ident, row in cash_positions.items() if row.get("liquid_on") and row["liquid_on"] <= day}
    cash = sum((cash_positions[ident]["reporting_value"] for ident in mature), ZERO)
    locked_cash = snapshot["total"] - cash - sum((row["reporting_value"] for row in positions), ZERO)
    costs = scenario["costs"]
    flat, fee, tax = (amount(costs[key], minimum=ZERO) for key in ("flat_fee", "fee_fraction", "tax_fraction"))
    if fee >= ONE or tax > ONE:
        raise ValueError("Invalid transaction fee or tax")
    funding = index(scenario["funding"], lambda row: row["position"])
    for row in funding.values():
        if not (row.get("speculative_reason") or row.get("weakened_reason")):
            raise ValueError("Funding candidate missing its reason")
    candidates = sorted((row for row in positions if row["id"] in funding),
                        key=lambda row: (not bool(funding[row["id"]].get("speculative_reason")), row["id"]))
    if len(candidates) != len(funding):
        raise ValueError("Funding candidate is not a held noncash position")
    dates = scenario["dates"]
    if not dates or dates != sorted(set(dates)) or date.fromisoformat(dates[0]) <= date.fromisoformat(day):
        raise ValueError("Scenario dates must be ordered after the valuation")
    for when in dates:
        date.fromisoformat(when)
    targets = [target["step"] for target in policy["targets"]]
    if len(set(targets)) != len(targets) or any(type(step) is not int or step < 0 or step >= len(dates) for step in targets):
        raise ValueError("Conflicting or invalid target steps")
    known_positions = {row["id"] for row in positions}
    if (set(scenario["shocks"]) - set(dates)
            or any(set(shocks) - known_positions for shocks in scenario["shocks"].values())):
        raise ValueError("Shock date or holding outside the scenario")
    for planned in scenario["inflows"]:
        if any(type(planned[k]) is not int or planned[k] < 0 for k in ("step", "delay")):
            raise ValueError("Deposit step and delay must be nonnegative integers")
        amount(planned["value"], minimum=ZERO)
    moved, actions, history = ZERO, [], []
    for step, when in enumerate(dates):
        newly_mature = {ident for ident, row in cash_positions.items() if ident not in mature
                        and row.get("liquid_on") and row["liquid_on"] <= when}
        released = sum((cash_positions[ident]["reporting_value"] for ident in newly_mature), ZERO)
        mature.update(newly_mature)
        cash += released
        locked_cash -= released
        for planned in scenario["inflows"]:
            if planned["step"] + planned["delay"] == step:
                cash += amount(planned["value"], minimum=ZERO)
        for row in positions:
            shock = amount(scenario["shocks"].get(when, {}).get(row["id"], 0), minimum=-ONE)
            row["reporting_value"] *= ONE + shock
        total = cash + locked_cash + sum((row["reporting_value"] for row in positions), ZERO)
        for row in candidates:
            needed, fraction = target_at(policy, step, total)
            if cash >= needed:
                break
            value, basis = row["reporting_value"], row["reporting_cost"]
            if value <= ZERO or basis is None or not row.get("liquid_on") or row["liquid_on"] > when:
                continue
            tax_fraction = tax * max(ZERO, ONE - basis / value)
            friction = fee + tax_fraction
            net_rate = ONE - friction
            if net_rate <= ZERO or value * net_rate <= flat:
                continue
            sell = min(value, (needed - cash + flat * (ONE - fraction)) / (net_rate + fraction * friction))
            if sell * net_rate <= flat:
                continue
            fees, taxes = flat + fee * sell, tax_fraction * sell
            row["reporting_value"] -= sell
            row["reporting_cost"] -= basis * sell / value
            cash += sell - fees - taxes
            moved += fees + taxes
            total -= fees + taxes
            actions.append(dict(day=when, position=row["id"], gross=sell, fees=fees, taxes=taxes,
                                reasons=funding[row["id"]]))
        target, _ = target_at(policy, step, total)
        deficit = max(ZERO, target - cash)
        history.append(dict(day=when, cash=cash, total=total, target=target, deficit=deficit, released_cash=released))
    final_positions = positions + [cash_positions[ident] for ident in sorted(set(cash_positions) - mature)]
    final_positions.append(dict(kind="cash", id="available-cash", reporting_value=cash, liquid_on=dates[-1]))
    return dict(policy=policy["id"], scenario=scenario["id"], actions=actions, action_count=len(actions),
                fees_and_taxes=moved, first_met=next((row["day"] for row in history if row["deficit"] <= CENT), None),
                steps_with_deficit=sum(row["deficit"] > CENT for row in history), remaining_deficit=history[-1]["deficit"],
                history=history, exposure=exposure(final_positions, composition, dates[-1]))


def review(data):
    if data.get("synthetic") is not True:
        raise ValueError("This offline review accepts explicitly synthetic fixtures only")
    fx = Fx(data["fx"], data["reporting_currency"])
    values = [valuation(snapshot, fx) for snapshot in data["snapshots"]]
    if not values or [timestamp(v["at"]) for v in values] != sorted({timestamp(v["at"]) for v in values}):
        raise ValueError("Valuation timestamps must be unique and increasing")
    accounts = {a["id"]: a["currency"] for a in data["snapshots"][0]["accounts"]}
    if any({a["id"]: a["currency"] for a in s["accounts"]} != accounts for s in data["snapshots"]):
        raise ValueError("Account identity or native currency changed between snapshots")
    external, internal = cash_flows(data["flows"], accounts, fx)
    history = performance(values, external, data["benchmark"], fx.reporting, data.get("periods_per_year"))
    composition = data["composition"]
    index(composition, lambda row: (row["position"], date.fromisoformat(row["day"])))
    if any(not row["source"] for row in composition):
        raise ValueError("Look-through compositions require a source")
    latest = values[-1]
    cover = exposure(latest["positions"], composition, latest["at"][:10]) if latest["verified"] else None
    policies = index(data["policies"], lambda row: row["id"])
    scenarios = index(data["scenarios"], lambda row: row["id"])
    simulations = [simulate(latest, policy, scenario, composition) for policy in policies.values()
                   for scenario in scenarios.values()] if latest["verified"] else []
    dashboard = [["תמונות יתרה מאומתות", f"{sum(v['verified'] for v in values)}/{len(values)}"],
                 ["העברות פנימיות תואמות", str(internal)],
                 ["תרחישי מזומן מדומים", str(len(simulations))]]
    if history["return_net_of_external_flows"] is not None:
        dashboard.append(["תשואה מדומה בנטרול תזרים", f"{history['return_net_of_external_flows']:+.2%}"])
    return dict(synthetic=True, currency=fx.reporting, snapshots=values, benchmark=data["benchmark"]["id"],
                external_flows={k.isoformat(): v for k, v in external.items()}, matched_internal_transfers=internal,
                performance=history, exposure=cover, simulations=simulations, dashboard_rows=dashboard)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("input", type=Path)
    parser.add_argument("out", type=Path)
    args = parser.parse_args()
    result = review(json.loads(args.input.read_text(encoding="utf-8")))
    with args.out.open("x", encoding="utf-8") as handle:
        json.dump(result, handle, indent=2, allow_nan=False, default=float)
        handle.write("\n")
    print(f"Reviewed {len(result['snapshots'])} synthetic snapshots and {len(result['simulations'])} cash scenarios.")


if __name__ == "__main__":
    main()
