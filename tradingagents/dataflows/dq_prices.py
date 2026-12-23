"""Offline checks for whole USD regular-session equity bars. No persistence."""
from decimal import Decimal
from functools import lru_cache
from itertools import combinations
from math import isfinite
from numbers import Real

import exchange_calendars as xc
import numpy as np
import pandas as pd

from .price_quality import FIELDS, TOLERANCE

MIN_PRIOR = 210
ACTION_TOL_BP = .05
ERRORS = (ValueError, KeyError, TypeError, IndexError, AttributeError, OverflowError)


def _require(ok, why):
    if not ok:
        raise ValueError(why)


def _positive(x):
    return isinstance(x, Real) and not isinstance(x, bool) and isfinite(x) and x > 0


def _stamp(x):
    t = pd.Timestamp(x)
    _require(t.tzinfo is not None and pd.notna(t), "timestamp_needs_timezone")
    return t.tz_convert("UTC")


@lru_cache(maxsize=8)
def _calendar(year):
    return xc.get_calendar("XNYS", start=f"{year-20}-01-01", end=f"{year+1}-02-01")


def _fresh(day, as_of, age):
    date = pd.Timestamp(day)
    _require(day == date.date().isoformat() and _positive(age), "invalid_target")
    calendar = _calendar(date.year)
    _require(calendar.is_session(date), "non_session")
    close = calendar.session_close(date)
    _require(close <= as_of < calendar.session_close(calendar.next_session(date)),
             "not_latest_closed_session")
    _require(as_of-close <= pd.Timedelta(hours=age), "stale_session")
    return close


def _quote(row, symbol, day, close, as_of, age):
    for key in ("source", "family"):
        _require(isinstance(row.get(key), str) and row[key].strip().lower() not in
                 ("", "unknown", "unverified", "n/a", "none"), "missing_"+key)
    _require(row.get("symbol") == symbol and row.get("date") == day, "wrong_instrument_or_day")
    _require(row.get("basis", "raw") == "raw" and row.get("session", "regular") == "regular"
             and row.get("currency", "USD") == "USD", "incompatible_basis")
    seen = _stamp(row.get("fetched_at"))
    _require(close <= seen <= as_of and as_of-seen <= pd.Timedelta(hours=age), "invalid_freshness")
    _require(all(_positive(row.get(f)) for f in FIELDS), "invalid_ohlc")
    o, h, low, c = (row[f] for f in FIELDS)
    _require(low <= min(o,c) <= max(o,c) <= h, "invalid_range")
    _require(row.get("volume") is None or _positive(row["volume"]), "invalid_volume")
    return row["source"].strip(), row["family"].strip().casefold()


def _strict(quotes):
    pairs, connected = [], set()
    for a,b in combinations(quotes,2):
        x, y = quotes[a], quotes[b]
        deltas = {f: abs(Decimal(str(x[f])) - Decimal(str(y[f]))) for f in FIELDS}
        bad = [f for f,d in deltas.items() if d > TOLERANCE]
        if not bad:
            connected.update((a,b))
        pairs.append(dict(sources=[a,b], differences={f: float(d) for f,d in deltas.items()},
                          conflicts=bad, volume_delta=(abs(x["volume"]-y["volume"])
                          if x.get("volume") and y.get("volume") else None)))
    # One agreeing clique plus isolated outliers. Bridges fail closed.
    agreed = bool(connected) and all(not p["conflicts"] or not set(p["sources"]) <= connected
                                     for p in pairs)
    sources = [q for q in quotes if q in connected] if agreed else []
    return dict(verified=agreed if len(quotes) >= 2 else None, sources=sources,
                selected=sources[0] if sources else None, pairs=pairs,
                tolerance_usd=float(TOLERANCE),
                excluded=[q for q in quotes if agreed and q not in sources])


def _screen(history, symbol, day):
    frame = pd.DataFrame(history).copy()
    frame.columns = [str(c).lower() for c in frame]
    _require(frame.columns.is_unique and {"date",*FIELDS} <= set(frame), "invalid_history")
    for key, value in (("symbol",symbol), ("currency","USD"), ("session","regular"), ("basis","raw")):
        _require(key not in frame or frame[key].eq(value).all(), "mixed_"+key)
    _require(len(frame) >= MIN_PRIOR, "short_history")
    dates = pd.DatetimeIndex(frame.date)
    expected = _calendar(pd.Timestamp(day).year).sessions_in_range(dates[0],day)[:-1]
    _require(dates.equals(expected), "noncontiguous_history")
    if "volume" not in frame:
        frame["volume"] = np.nan
    for f in FIELDS:
        _require(frame[f].map(_positive).all(), "invalid_history_"+f)
    _require(frame.volume.dropna().map(_positive).all(), "invalid_history_volume")
    _require((frame.low <= frame[["open","close"]].min(axis=1)).all() and
             (frame.high >= frame[["open","close"]].max(axis=1)).all(), "history_range")
    frame["date"] = dates
    return frame[["date", *FIELDS, "volume"]].reset_index(drop=True)


def _exit(q, position):
    if position is None:
        return None,None
    stop, target = position["stop"], position["target"]
    _require(_positive(stop) and _positive(target) and target > stop
             and position.get("side","long") == "long", "bad_long_position")
    if q["open"] <= stop:
        return "gap_stop", q["open"]
    if q["open"] >= target:
        return "gap_target", q["open"]
    if q["low"] <= stop:
        return ("both_stop" if q["high"] >= target else "stop"), stop
    if q["high"] >= target:
        return "target", target
    return "held", None


def _scenario(prior, quote, levels, position):
    from tradingagents.quant_ml.signals.rsi_signal import _calc_rsi, _classify_signal
    from tradingagents.quant_ml.signals.sniper_features import build_sniper_feature_frame
    from tradingagents.quant_ml.indicators.vol_regime import _wilder_atr, compute_vol_regime
    from tradingagents.quant_ml.risk.structure_sl import compute_stop
    from tradingagents.quant_ml.risk.tp_ladder import compute_tps

    frame = prior.reindex(range(len(prior)+1))
    frame.loc[len(prior)] = [pd.Timestamp(quote["date"]), *(quote[f] for f in FIELDS),
                             quote.get("volume") or np.nan]
    frame.columns = frame.columns.str.title()
    c = float(quote["close"])
    rsi = float(_calc_rsi(frame.Close,14).iloc[-1])
    atr = float(_wilder_atr(frame,14).iloc[-1])
    _require(isfinite(rsi) and _positive(atr), "undefined_indicator")
    fast = frame.Close.ewm(span=12,adjust=False).mean()
    slow = frame.Close.ewm(span=26,adjust=False).mean()
    hist = fast-slow-(fast-slow).ewm(span=9,adjust=False).mean()
    action, fill = _exit(quote,position)
    references = {"prior20_high": float(prior.high.tail(20).max()),
                  "prior20_low": float(prior.low.tail(20).min())}
    for name, level in levels.items():
        _require(isinstance(name,str) and name and name not in references and
                 _positive(level), "bad_price_level")
        references[name] = level
    states = {k: dict(touched=bool(quote["low"] <= v <= quote["high"]),
                      above=bool(c > v), below=bool(c < v), opened_above=bool(quote["open"] > v),
                      opened_below=bool(quote["open"] < v)) for k,v in references.items()}
    sma = {str(n): float(frame.Close.tail(n).mean()) for n in (20,50,100,200)}
    result = dict(close=c, rsi14=rsi, rsi_action=_classify_signal(rsi,70,30), atr14=atr,
                  macd_hist=float(hist.iloc[-1]), macd_side=int(np.sign(hist.iloc[-1])),
                  sma=sma, above_sma={k: c>v for k,v in sma.items()}, levels=states,
                  regime=str(compute_vol_regime(frame.tail(120)).iloc[-1]),
                  exit=action, fill=fill, sniper=None, bull_score=None, bear_score=None)
    if frame.Volume.isna().any():
        return result
    features = build_sniper_feature_frame(frame)
    row = features.iloc[-1]
    bull, bear = float(row.bull_score), float(row.bear_score)
    trade = ("BUY" if row.cross_up and bull >= 5 else
             "SELL" if row.cross_dn and bear >= 5 else "HOLD")
    result.update(sniper=trade, bull_score=bull, bear_score=bear, bull_gate=bull >= 5,
                  bear_gate=bear >= 5, volume_burst=bool(row.volume_burst),
                  above_vwap=bool(c>row.vwap))
    if trade != "HOLD":
        side = "long" if trade == "BUY" else "short"
        stop = compute_stop(side, c, features.dropna(subset=["bull_score","ema_f","rsi","vwap"]))
        result["orders"] = [round(x,4) for x in (stop, *compute_tps(side,c,stop))]
    return result


def _impact(quotes, history, symbol, day, levels, position):
    prior = _screen(history,symbol,day)
    tests = {s:_scenario(prior,q,levels,position) for s,q in quotes.items()}
    def spread(values):
        values = list(values)
        return max(values)-min(values)
    changed = set()
    for a,b in combinations(tests.values(),2):
        for k in set(a) | set(b):
            if k not in ("rsi14","atr14","sma","close","macd_hist") and a.get(k)!=b.get(k):
                changed.add(k)
    differences = {f:spread(q[f] for q in quotes.values()) for f in FIELDS}
    maximum = max(differences.values())
    fraction = max(differences[f]/min(q[f] for q in quotes.values()) for f in FIELDS)
    atr_range = spread(t["atr14"] for t in tests.values())
    if atr_range * 1.5 > float(TOLERANCE):
        changed.add("atr_distance")
    # Diagnostic limits can never admit bars that fail the strict gate.
    near = fraction <= .0005 and maximum <= .1*min(t["atr14"] for t in tests.values())
    complete = len(tests) >= 2 and all(t["sniper"] is not None for t in tests.values())
    return dict(available=complete, stable=complete and not changed, changed=sorted(changed),
                near=near, by_source=tests, max_ohlc_usd=maximum, max_ohlc_bp=fraction*10000,
                atr_range_usd=atr_range, prior_sessions=len(prior))


def assess(bars, history, *, symbol, day, as_of, levels=None, position=None, max_age_hours=36):
    """Evaluate source agreement and default technical states. No trading action."""
    out = dict(symbol=symbol, day=day, status="blocked", issues=[], actionable=False, gate="wait",
               strict=_strict({}), sources=[], impact=dict(available=False, stable=False,
               changed=[], by_source={}), rejected={})
    issues = out["issues"]
    try:
        _require(isinstance(symbol,str) and symbol.strip(), "bad_symbol")
        now = _stamp(as_of)
        close = _fresh(day,now,max_age_hours)
        quotes, family, labels = {}, {}, set()
        for i,row in enumerate(bars):
            try:
                name, group = _quote(row,symbol,day,close,now,max_age_hours)
                _require(name.casefold() not in labels, "repeated_source")
                labels.add(name.casefold())
                quotes[name], family[name] = row, group
            except ERRORS as exc:
                out["rejected"][str(i)] = str(exc)
        if out["rejected"]:
            issues.append("rejected_rows")
        _require(bool(quotes), "no_usable_bars")
        strict = _strict(quotes)
        out.update(strict=strict, sources=list(quotes), families=family)
        if strict["excluded"]:
            issues.append("strict_outlier")
        separate = len({family[s] for s in strict["sources"]}) >= 2
        if not strict["verified"]:
            issues.append("price_conflict" if len(quotes)>1 else "single_source")
        elif not separate:
            issues.append("single_source_family")
        impact = _impact(quotes,history,symbol,day,{} if levels is None else levels,position)
        out["impact"] = impact
        if not impact["available"]:
            issues.append("insufficient_impact_coverage")
        if impact["changed"]:
            issues.append("decision_sensitivity")
        if not impact["near"]:
            issues.append("large_price_spread")
        if strict["verified"] is False or impact["changed"] or not impact["near"]:
            out["status"] = "conflict"
            if (not strict["verified"] and not out["rejected"] and len(set(family.values()))>=2
                    and impact["stable"] and impact["near"]):
                out["gate"] = "diagnostic_only"
        elif out["rejected"] or not separate or not impact["available"]:
            out["status"] = "partial"
        else:
            out.update(status="verified",gate="pass",actionable=True)
    except ERRORS as exc:
        issues.append(str(exc))
    return out


def reconcile_action(previous, current, *, kind, cash=0., ratio=1., child_close=None,
                     prior_basis="raw", child_prior=None, cash_fraction=1.):
    """Check adjusted returns against explicit action terms without repricing bars.

    A verified result confirms arithmetic for a supplied model only. A match
    to a nonstandard dividend fraction stays partial pending provider evidence.
    """
    out = dict(status="blocked", kind=kind, method=None, prior_basis=prior_basis,
               raw_change_pct=None, adjusted_change_pct=None, economic_return_pct=None,
               residual_bp=None, issues=[], tolerance_bp=ACTION_TOL_BP)
    try:
        _require(kind in ("none","cash_dividend","split","spinoff"), "unsupported_action")
        _require(prior_basis == "raw" or (kind == "split" and prior_basis == "split_normalized"),
                 "explicit_price_basis_required")
        p, q = previous["close"], current["close"]
        _require(all(_positive(v) for v in (p,q,ratio,cash_fraction)) and cash_fraction <= 1,
                 "invalid_action_terms")
        _require((_positive(cash) and cash<p) if kind=="cash_dividend" else cash==0,
                 "invalid_cash")
        _require(ratio != 1 if kind=="split" else (kind=="spinoff" or ratio==1), "invalid_ratio")
        _require(kind=="cash_dividend" or cash_fraction==1, "unexpected_cash_fraction")
        _require(kind=="spinoff" or (child_close is None and child_prior is None), "unexpected_child")
        if "symbol" in previous or "symbol" in current:
            _require(previous["symbol"] == current["symbol"], "different_symbols")
        if "date" in previous or "date" in current:
            dt = pd.Timestamp(current["date"])
            _require(_calendar(dt.year).previous_session(dt)==pd.Timestamp(previous["date"]),
                     "nonadjacent_sessions")
        if prior_basis=="split_normalized":
            p *= ratio
            out["issues"].append("pre_split_quote_reconstructed")
        out["raw_change_pct"] = 100*(q/p-1)
        models = {}
        if kind=="split":
            gross = q*ratio/p
            models["split"] = gross
        elif kind=="spinoff":
            if child_close is None:
                out.update(status="partial",issues=["missing_child_quote"])
                return out
            _require(_positive(child_close), "invalid_child")
            gross = (q+ratio*child_close)/p
            models["parent_plus_child"] = gross
            if child_prior is not None:
                _require(_positive(child_prior) and p>child_prior*ratio, "invalid_prior_child")
                models["prior_child_divisor"] = q/(p-child_prior*ratio)
        elif kind=="cash_dividend":
            gross = (q+cash)/p
            models["close_plus_cash"] = gross
            models["ex_divisor"] = q/(p-cash)
            if cash_fraction != 1:
                models["fractional_divisor"] = q/(p-cash*cash_fraction)
        else:
            gross = q/p
            models["price_only"] = gross
        out["economic_return_pct"] = 100*(gross-1)
        if any(r.get("adj_close") is None for r in (previous,current)):
            out.update(status="partial")
            out["issues"].append("missing_adjusted_close")
            return out
        _require(all(_positive(r["adj_close"]) for r in (previous,current)), "bad_adjusted_close")
        adjusted = current["adj_close"]/previous["adj_close"]
        errors = {name: (adjusted-r)*1.e4 for name,r in models.items()}
        method = min(errors,key=lambda k:abs(errors[k]))
        out.update(adjusted_change_pct=100*(adjusted-1), residual_bp=errors[method],
                   candidates_bp=errors, economic_gap_bp=(adjusted-gross)*1.e4)
        if abs(errors[method]) > ACTION_TOL_BP:
            out.update(status="conflict")
            out["issues"].append("no_match")
        else:
            out.update(status="verified",method=method)
            if method=="fractional_divisor":
                out.update(status="partial")
                out["issues"].append("inferred_dividend_fraction")
            if sum(abs(v)<=ACTION_TOL_BP for v in errors.values())>1:
                out.update(status="partial")
                out["issues"].append("ambiguous_convention")
    except ERRORS as exc:
        out["issues"].append(str(exc))
    return out
