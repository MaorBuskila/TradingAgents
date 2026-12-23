"""Optional point-in-time view of Maor memory. No default log or provider access."""
from collections import Counter
from datetime import datetime
import hashlib
import json
import math
import re

from tradingagents.agents.utils.memory import TradingMemoryLog
from tradingagents.agents.utils.rating import parse_rating
from tradingagents.dataflows.research_run import NY, iso


def _require(condition, message):
    if not condition:
        raise ValueError(message)


def _date(day):
    _require(isinstance(day, str) and iso(day) == day, "Expected YYYY-MM-DD")
    return day


def _timestamp(text):
    _require(isinstance(text, str), "Timestamp required")
    stamp = datetime.fromisoformat(text)
    _require(stamp.tzinfo is not None, "Missing timezone")
    return stamp


def _calendar():
    import exchange_calendars as calendars
    return calendars.get_calendar("XNYS")


def _sessions(start, end):
    days = _calendar().sessions_in_range(_date(start), _date(end))
    return list(days.strftime("%Y-%m-%d"))


def outcome(rows, target, ticker):
    """Maor close-to-close returns for a US stock and SPY, ending before target."""
    _require(isinstance(ticker, str) and ticker.strip() and ticker not in ("day", "SPY"),
             "Invalid ticker")
    _require(isinstance(rows, list) and all(isinstance(r, dict) and
             {"day", ticker, "SPY"} <= r.keys() for r in rows), "Missing matched closes")
    days = [_date(r["day"]) for r in rows]
    _require(len(days) == 6 and days == sorted(set(days)) and days[-1] < _date(target),
             "Need exactly five elapsed sessions strictly before this run")
    _require(_calendar().is_session(target), "Invalid decision session")
    _require(_sessions(days[0], days[-1]) == days, "Missing or extra session")
    returns = {}
    for symbol in (ticker, "SPY"):
        series = [r[symbol] for r in rows]
        _require(all(type(v) in (float, int) and math.isfinite(v) and v > 0 for v in series),
                 "Invalid adjusted close")
        returns[symbol] = series[-1] / series[0] - 1
    diff = returns[ticker] - returns["SPY"]
    _require(all(math.isfinite(v) for v in (*returns.values(), diff)), "Invalid return")
    return dict(start=days[0], end=days[-1], returns=returns, alpha=diff, sessions=5)


def entry_digest(entry):
    raw = json.dumps(entry, ensure_ascii=False, sort_keys=True, separators=(",", ":"))
    return hashlib.sha256(raw.encode()).hexdigest()


def eligible(entry, receipt, as_of, allow_simulated):
    """Require explicit metadata bound to this parsed decision and reflection."""
    try:
        observed = _timestamp(receipt["available_at"])
        start, end = _date(entry["date"]), _date(receipt["end"])
        if (entry["pending"] or entry["holding"] != "5d" or not entry["reflection"].strip()
                or not start < end < as_of or observed.astimezone(NY).date().isoformat() >= as_of
                or receipt["benchmark"] != "SPY" or receipt["basis"] != "adjusted_close"
                or receipt["entry_sha256"] != entry_digest(entry)
                or type(receipt["simulated"]) is not bool
                or (receipt["simulated"] and not allow_simulated)
                or parse_rating(entry["decision"]) != entry["rating"] or entry["rating"] == "Wait"):
            return False
        days = _sessions(start, end)
        return (len(days) == 6 and days[0] == start and days[-1] == end
                and observed >= _calendar().session_close(end)
                and all(re.fullmatch(r"[+-]\d+\.\d%", entry[k]) for k in ("raw", "alpha")))
    except (KeyError, ValueError, TypeError, AttributeError, OverflowError):
        return False


class _ResolvedView(TradingMemoryLog):
    """Reuse the native ordering, cross-ticker redaction and context limits."""

    def __init__(self, entries):
        super().__init__()
        self.entries = entries

    def load_entries(self):
        return self.entries


def context_as_of(log, receipts, ticker, as_of, *, allow_simulated=False, n_same=5, n_cross=3):
    """Read only outcomes available strictly before the decision's New York date.

    Receipts are keyed by (ticker, decision_date). Missing, incompatible and
    duplicate observations stay out of the prompt. The source log is untouched.
    """
    _require(_calendar().is_session(_date(as_of)), "Invalid decision session")
    entries = log.load_entries()
    counts = Counter((e["ticker"], e["date"]) for e in entries)
    kept = []
    for entry in entries:
        key = entry["ticker"], entry["date"]
        if counts[key] == 1 and eligible(entry, receipts.get(key), as_of, allow_simulated):
            kept.append(entry)
    kept.sort(key=lambda e: (e["date"], e["ticker"]))
    text = _ResolvedView(kept).get_past_context(ticker, n_same=n_same, n_cross=n_cross)
    return re.sub(r"\[E(\d+)\]", r"[prior-E\1]", text)


def validate_usage(receipt, request, opened_at, closed_at):
    """Check a host-provided usage record. This cannot authenticate the host."""
    _require(all(request[k] == receipt.get(k) for k in ("id", "role", "run")),
             "Usage identity mismatch")
    start, end = (_timestamp(receipt[k]) for k in ("started_at", "completed_at"))
    _require(opened_at <= start <= end <= closed_at, "Usage timestamps outside handoff")
    for name in ("input_tokens", "output_tokens"):
        count = receipt.get(name)
        _require(count is None or (type(count) is int and count >= 0), "Invalid token count")
    cost = receipt.get("cost_usd")
    _require(cost is None or (type(cost) in (int, float) and math.isfinite(cost) and cost >= 0),
             "Invalid cost")
    for name in ("provider", "model"):
        _require(isinstance(receipt.get(name), str) and receipt[name].strip(), "Missing host metadata")
    return dict(provider=receipt["provider"], model=receipt["model"],
                input_tokens=receipt.get("input_tokens"), output_tokens=receipt.get("output_tokens"),
                cost=cost, provider_seconds=(end-start).total_seconds(), usage_source="host_reported")
