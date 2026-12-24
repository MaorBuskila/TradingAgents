"""Read-only US daily market receipts. Each provider contributes whole bars."""
from datetime import datetime, timezone
from decimal import InvalidOperation
from math import isfinite
import re
from zoneinfo import ZoneInfo

import requests
from parsel import Selector

from .price_quality import parse_row, validate_bar

NY = ZoneInfo("America/New_York")
SLUGS = {"NVDA": "nvidia-corp", "AAPL": "apple-computer-inc", "MSFT": "microsoft-corp"}


def instant(value):
    when = datetime.fromisoformat(str(value).replace("Z", "+00:00"))
    if when.tzinfo is None:
        raise ValueError("Time zone required")
    return when.astimezone(timezone.utc)


def sessions(as_of, count=371):
    import exchange_calendars as xc
    cal = xc.get_calendar("XNYS")
    cutoff = instant(as_of)
    day = cal.date_to_session(cutoff.astimezone(NY).date(), direction="previous")
    if cal.session_close(day) > cutoff:
        day = cal.previous_session(day)
    dates = cal.sessions_window(day, -count).strftime("%Y-%m-%d").tolist()
    if len(dates) != count:
        raise ValueError("Incomplete exchange calendar")
    return dates, cal.session_close(day).isoformat()


def _get(url):
    r = requests.get(url, timeout=(5, 14), allow_redirects=False,
                     headers={"User-Agent": "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36"})
    if r.status_code != 200:
        raise ValueError(f"HTTP {r.status_code}")
    if len(r.content) > 12_000_000:
        raise ValueError("Oversize response")
    return r


def _sources(symbol):
    yield "Stock Analysis", f"https://api.stockanalysis.com/api/symbol/s/{symbol}/history?range=5Y"
    yield "Nasdaq", f"https://api.nasdaq.com/api/quote/{symbol}/historical?assetclass=stocks&limit=20"
    yield "Yahoo Finance", ("https://query1.finance.yahoo.com/v8/finance/chart/"
                            f"{symbol}?range=2y&interval=1d&events=div%2Csplits")
    if symbol in SLUGS:
        yield "ChartExchange", f"https://chartexchange.com/symbol/nasdaq-{symbol.lower()}/historical/"
        yield "Investing.com", f"https://www.investing.com/equities/{SLUGS[symbol]}-historical-data"


def _read(name, response, symbol, day, url):
    if name == "Stock Analysis":
        # The endpoint is symbol-specific and does not echo the ticker.
        for row in response.json()["data"]:
            yield row["t"], (row["o"], row["h"], row["l"], row["c"], row["v"], row.get("a"))
    elif name == "Yahoo Finance":
        result, = response.json()["chart"]["result"]
        meta = result["meta"]
        if (meta["symbol"], meta["currency"], meta["exchangeTimezoneName"]) != (symbol, "USD", str(NY)):
            raise ValueError("Wrong instrument, currency or exchange time zone")
        quote = result["indicators"]["quote"][0]
        stamps = result["timestamp"]
        fields = ("open", "high", "low", "close", "volume")
        if any(len(quote[k]) != len(stamps) for k in fields):
            raise ValueError("Misaligned Yahoo OHLCV")
        adjusted = result["indicators"].get("adjclose")
        adj = adjusted[0].get("adjclose") if adjusted else None
        if not isinstance(adj, list) or len(adj) != len(stamps):
            adj = [None] * len(stamps)
        for i, stamp in enumerate(stamps):
            date = datetime.fromtimestamp(stamp, NY).date().isoformat()
            yield date, tuple(quote[k][i] for k in fields) + (adj[i],)
    elif name == "Nasdaq":
        data = response.json()["data"]
        if data["symbol"].upper() != symbol:
            raise ValueError("Wrong ticker")
        for r in data["tradesTable"]["rows"]:
            date = datetime.strptime(r["date"], "%m/%d/%Y").date().isoformat()
            yield date, tuple(str(r[k]).replace("$", "").replace(",", "")
                              for k in ("open", "high", "low", "close", "volume")) + (None,)
    else:
        doc = Selector(response.text)
        canonical = doc.xpath('string(//link[@rel="canonical"]/@href)').get()
        label = " ".join(doc.xpath("//title/text()|//h1//text()").getall())
        if canonical != url or not re.search(r"\b" + re.escape(symbol) + r"\b", label):
            raise ValueError("Page identity mismatch")
        lines = (" | ".join(cell.xpath("string(.)").get() for cell in tr.xpath("./td"))
                 for tr in doc.xpath("//tr[td]"))
        row = parse_row(name, lines, day)
        yield day, tuple(row[k] for k in ("open", "high", "low", "close", "volume")) + (None,)


def _bar(date, values):
    o, h, low, c, volume, adj = values
    if None in values[:5] or any(isinstance(x, bool) for x in values):
        raise ValueError("Missing OHLCV value")
    row = dict(date=date, open=float(o), high=float(h), low=float(low),
               close=float(c), volume=round(float(volume)))
    validate_bar(row)
    if adj is not None and 0 < float(adj) < 1e10:
        row["adj_close"] = float(adj)
    return row


def events(result, dates):
    if result.get("events") is None:
        return None
    terms = {}
    for label, bucket in result["events"].items():
        for event in bucket.values():
            day = datetime.fromtimestamp(event["date"], NY).date().isoformat()
            if day not in dates:
                continue
            if day in terms:
                terms[day] = {"kind": "multiple"}
            elif label == "dividends":
                terms[day] = dict(kind="cash_dividend", cash=float(event["amount"]))
            elif label == "splits":
                terms[day] = dict(kind="split", ratio=float(event["numerator"])/float(event["denominator"]),
                                  prior_basis="split_normalized")
            else:
                terms[day] = dict(kind="unsupported")
            if any(not isfinite(terms[day][k]) or terms[day][k] <= 0
                   for k in ("cash", "ratio") if k in terms[day]):
                raise ValueError("Invalid action quantity")
    return terms


def collect(symbol, as_of, *, fetch=_get, clock=lambda: datetime.now(timezone.utc)):
    """Try reserves on failure, gaps or discrepancies. Never replace a valid dissenting quote."""
    if not re.fullmatch("[A-Z]{1,6}", symbol):
        raise ValueError("Expected US ticker")
    dates, close = sessions(as_of)
    day, wanted = dates[-1], set(dates)
    attempts, bars, series, terms = [], [], {}, None
    for name, url in _sources(symbol):
        if len(bars) >= 3 and series:
            # Preserve visibility of every conflicting row, including a fourth/fifth witness.
            if all(max(b[k] for b in bars) - min(b[k] for b in bars) <= .015000001
                   for k in ("open", "high", "low", "close")):
                break
        note = dict(source=name, url=url, status="unavailable")
        attempts.append(note)
        try:
            response = fetch(url)
            stamp = instant(clock())
            if stamp < instant(close):
                raise ValueError("Pre-close receipt")
            rows = {}
            for d, values in _read(name, response, symbol, day, url):
                if d in wanted:
                    if d in rows:
                        raise ValueError("Duplicate session")
                    rows[d] = values
            # A missing target row does not disqualify a complete, earlier
            # sequence. Never splice a missing field into today's quote.
            note.update(sessions=len(rows), fetched_at=stamp.isoformat())
            if name in ("Stock Analysis", "Yahoo Finance"):
                try:
                    series[name] = [_bar(d, rows[d]) for d in dates[:-1]]
                except (KeyError, TypeError, ValueError, OverflowError):
                    note["history_issue"] = "Incomplete or invalid historical series"
            if name == "Yahoo Finance":
                try:
                    terms = events(response.json()["chart"]["result"][0], wanted)
                except (KeyError, ValueError, TypeError, AttributeError, ZeroDivisionError):
                    note["events_issue"] = "Invalid action metadata"
            if day not in rows:
                raise ValueError("Latest completed session missing")
            bar = _bar(day, rows[day])
            bars.append(dict(bar, source=name, family=name, symbol=symbol, currency="USD",
                             basis="raw", session="regular", fetched_at=stamp.isoformat()))
            note.update(status="accepted")
        except (requests.RequestException, KeyError, ValueError, AttributeError, IndexError,
                TypeError, InvalidOperation, OverflowError) as exc:
            note["reason"] = str(exc)[:100] if type(exc) is ValueError else type(exc).__name__
    return dict(symbol=symbol, day=day, as_of=instant(as_of).isoformat(), close_at=close,
                captured_at=instant(clock()).isoformat(), bars=bars, series=series, attempts=attempts, events=terms)
