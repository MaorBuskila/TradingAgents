"""Offline v22.8 sensitivity of the latest session to dividend conventions."""
from itertools import product
from math import isfinite

import numpy as np

from . import dq_prices
from .data_quality import _actions
from .price_quality import FIELDS, TOLERANCE

# Above this budget do not sample a subset and infer robustness.
MAX_AMBIGUOUS = 6
METHODS = ("close_plus_cash", "ex_divisor")
CONTINUOUS = {"close", "atr14", "macd_hist", "rsi14", "sma"}


def _require(condition, reason):
    if not condition:
        raise ValueError(reason)


def _cases(market, checks, primary):
    prior = market["series"][primary]
    actual, report = _actions(market, prior, primary)
    _require(actual == checks, "stale_or_mismatched_checks")
    _require(primary == "Stock Analysis", "independent_adjustment_evidence_required")
    _require(report["status"] in ("partial", "verified"), "unresolved_adjustment")
    cases = []
    for check in actual:
        if check["status"] == "verified":
            continue
        date = check["date"]
        terms = market["events"][date]
        errors = check["candidates_bp"]
        _require(check["issues"] == ["ambiguous_convention"] and
                 terms["kind"] == "cash_dividend" and terms.get("cash_fraction", 1) == 1 and
                 set(errors) == set(METHODS) and
                 all(abs(v) <= dq_prices.ACTION_TOL_BP for v in errors.values()),
                 "unsupported_ambiguity")
        cases.append(dict(date=date, cash=terms["cash"], residuals_bp=errors))
    _require(len(report["issues"]) == len(cases), "incomplete_adjustment_coverage")
    _require(len(cases) <= MAX_AMBIGUOUS, "exhaustive_search_budget_exceeded")
    return cases


def _paths(market, primary, cases):
    prior = market["series"][primary]
    bars = market["bars"]
    selected, = [q for q in bars if q["source"] == primary]
    rows = [*prior, selected]
    index = {r["date"]: i for i, r in enumerate(rows)}
    _require(len(rows) == len(index), "duplicate_adjustment_day")
    _require(all(dq_prices._positive(r["adj_close"]) and dq_prices._positive(r["close"])
                 for r in rows), "invalid_adjustment_series")
    # Anchor every variant to today's prices. Each dividend changes only the
    # bars strictly before ex-date. Preserve all other vendor adjustments.
    scales = np.array([r["adj_close"] / r["close"] for r in rows])
    base = scales[:-1] / scales[-1]
    yield base
    substitutions = []
    for case in cases:
        i = index[case["date"]]
        _require(i > 0, "missing_pre_event_price")
        p, q = rows[i-1]["close"], rows[i]["close"]
        observed = rows[i]["adj_close"] / rows[i-1]["adj_close"]
        cash = case["cash"]
        returns = ((q + cash) / p, q / (p - cash))
        substitutions.append((i, [observed / value for value in returns]))
        case["difference_bp"] = abs(returns[0] - returns[1]) * 1e4
    for choices in product(range(2), repeat=len(cases)):
        factors = base.copy()
        for (i, candidates), choice in zip(substitutions, choices):
            factors[:i] *= candidates[choice]
        yield factors


def _sensitivity(market, cases, primary, levels, position):
    history = market["series"][primary]
    symbol, day = market["symbol"], market["day"]
    frame = dq_prices._screen(history, symbol, day)
    bars = market["bars"]
    _require(len({b["source"].strip().casefold() for b in bars}) == len(bars),
             "repeated_publisher")
    for bar in bars:
        _require(bar["symbol"] == symbol and bar["date"] == day
                 and bar.get("currency", "USD") == "USD" and bar.get("session", "regular") == "regular"
                 and bar.get("basis", "raw") == "raw", "incompatible_target")
        _require(all(dq_prices._positive(bar[k]) for k in (*FIELDS, "volume")) and
                 bar["low"] <= min(bar["open"], bar["close"]) <=
                 max(bar["open"], bar["close"]) <= bar["high"], "invalid_target")
    fields = list(FIELDS)
    raw = frame[fields].to_numpy(float)
    paths = np.array(list(_paths(market, primary, cases)))
    _require(np.isfinite(paths).all() and (paths > 0).all(), "nonfinite_adjustment")
    spread = np.ptp(paths, axis=0) * raw.max(axis=1)
    # Return spread for a holder from any prior session through today's close.
    latest = next(b for b in bars if b["source"] == primary)
    return_range = np.ptp(latest["close"] / (paths * frame.close.to_numpy()), axis=0)
    changed = set()
    if spread.max() > float(TOLERANCE):
        changed.add("cumulative_ohlc_spread")
    bounds = dict(max_ohlc_usd=float(spread.max()),
                  max_return_spread_bp=float(return_range.max()*1e4),
                  max_spread_day=history[int(spread.argmax())]["date"])
    metrics = ("rsi14", "macd_hist", "atr14")
    for key in metrics:
        bounds[key + "_spread"] = 0.
    references = {}
    for quote in bars:
        states = []
        for factors in paths:
            adjusted = frame.copy()
            adjusted[fields] = raw * factors[:, None]
            scenario = dq_prices._scenario(adjusted, quote, levels, position)
            _require(scenario["sniper"] is not None and all(isfinite(scenario[k]) for k in metrics)
                     and all(isfinite(scenario[k]) for k in ("bull_score", "bear_score")),
                     "incomplete_technical_coverage")
            states.append(scenario)
        baseline = states[0]
        references[quote["source"]] = {k: baseline[k] for k in
                                        ("rsi_action", "macd_side", "sniper", "regime", "exit")}
        for alt in states[1:]:
            changed.update(k for k in (set(baseline) | set(alt)) - CONTINUOUS
                           if baseline.get(k) != alt.get(k))
        for k in metrics:
            delta = float(np.ptp([s[k] for s in states]))
            bounds[k + "_spread"] = max(bounds[k + "_spread"], delta)
    if 1.5 * bounds["atr14_spread"] > float(TOLERANCE):
        changed.add("atr_distance")
    return dict(scenarios=len(paths), publishers=len(bars), evaluations=len(paths)*len(bars),
                bounds=bounds, changed=sorted(changed), reference=references)


def assess_adjustments(market, checks, primary, *, levels=None, position=None):
    """Classify corporate actions alone. The other quality gates remain mandatory."""
    out = dict(status="blocked", issues=[], cases=[], ambiguous_count=0, scenarios=0,
               evaluations=0, changed=[], bounds={}, trade_authorized=False)
    try:
        _require(market.get("events") is not None and primary, "missing_action_evidence")
        cases = _cases(market, checks, primary)
        out.update(ambiguous_count=len(cases), cases=cases)
        if not cases:
            out.update(status="verified")
            return out
        out.update(_sensitivity(market, cases, primary, levels or {}, position))
        if out["changed"]:
            out["issues"].append("material_adjustment_sensitivity")
        else:
            out.update(status="warning", issues=["ambiguous_convention_stable_at_close"])
    except dq_prices.ERRORS + (ArithmeticError,) as exc:
        out["issues"].append(str(exc))
    return out
