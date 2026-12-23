"""Membership intervals and a lagged USD cash proxy for offline replay."""
from bisect import bisect_left
import csv
from dataclasses import dataclass
from datetime import date, datetime
from math import isfinite


def _day(value):
    if isinstance(value, datetime):
        return value.date()
    return value if isinstance(value, date) else date.fromisoformat(str(value))


@dataclass(frozen=True)
class Span:
    company: str
    start: date
    end: date | None


def load_membership(path):
    """Read fja05680 historical ticker intervals. Never coalesce reused tickers."""
    rows = {}
    with open(path, encoding="utf-8-sig", newline="") as src:
        for row in csv.DictReader(src):
            name = row["ticker"].strip()
            span = Span(row["company"].strip(), _day(row["start_date"]),
                        _day(row["end_date"]) if row["end_date"] else None)
            if not name or not span.company or (span.end and span.end <= span.start):
                raise ValueError("Invalid membership interval")
            rows.setdefault(name, []).append(span)
    if not rows:
        raise ValueError("Empty membership data")
    for ticker, spans in rows.items():
        spans.sort(key=lambda s: s.start)
        for left, right in zip(spans, spans[1:]):
            if left.end is None or left.end > right.start:
                raise ValueError(f"Overlapping intervals for {ticker}")
    return {ticker: tuple(spans) for ticker, spans in rows.items()}


def member_on(membership, ticker, day):
    """Exact label only. A rename map must be verified separately."""
    day = _day(day)
    return any(s.start <= day and (s.end is None or day < s.end)
               for s in membership.get(ticker, ()))


def cash_ledger(path, dates, *, max_age_days=7):
    """Yield observation date and daily ACT/365 return on prior closing cash.

    DGS3MO is a percent annualized investment-basis yield, not an investable
    return. Use the latest observation dated strictly before the start of each
    overnight accrual. This is a lag assumption, not an archived release time.
    Dates are validated against the exchange calendar by the caller.
    """
    days = [_day(day) for day in dates]
    if not days or any(a >= b for a, b in zip(days, days[1:])):
        raise ValueError("Expected ascending unique session dates")
    quotes, rates = [], []
    last = None
    with open(path, encoding="utf-8-sig", newline="") as src:
        for row in csv.DictReader(src):
            observed = _day(row["observation_date"])
            if last is not None and observed <= last:
                raise ValueError("Expected ascending unique observation dates")
            last = observed
            value = row["DGS3MO"].strip()
            if value in ("", "."):
                continue
            rate = float(value) / 100
            if not isfinite(rate) or not -1.0 < rate < 1.0:
                raise ValueError("Invalid annualized yield")
            quotes.append(observed)
            rates.append(rate)
    out = [(None, 0.0)]
    for start, end in zip(days, days[1:]):
        i = bisect_left(quotes, start) - 1
        if i < 0 or (start - quotes[i]).days > max_age_days:
            raise ValueError(f"No recent prior yield as of {start}")
        out.append((quotes[i], rates[i] * (end - start).days / 365))
    return out


def cash_returns(path, dates):
    """Decimal overnight cash returns aligned to sessions. Day zero starts flat."""
    return [ret for _, ret in cash_ledger(path, dates)]
