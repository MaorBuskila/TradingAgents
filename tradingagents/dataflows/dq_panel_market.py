"""Read-only US stock panel. A second URL at the same vendor never adds a vote."""
from collections import Counter
from datetime import datetime, timezone
from decimal import Decimal, InvalidOperation
from hashlib import sha256
from itertools import combinations
import re
from urllib.parse import parse_qs, urlsplit

from parsel import Selector
import requests

from . import dq_market as base
from .price_quality import FIELDS, TOLERANCE, parse_row, validate_bar

SYMBOLS = tuple(("NVDA AAPL MSFT AMZN GOOGL META TSLA AVGO AMD INTC QCOM MU AMAT LRCX ADI TXN "
                 "CSCO ORCL CRM IBM ADBE NFLX COST WMT HD NKE MCD SBUX KO PEP PG JNJ PFE MRK "
                 "ABBV LLY UNH JPM BAC GS V MA XOM CVX CAT GE BA DIS CRH CTSH").split())
NASDAQ = frozenset(("NVDA AAPL MSFT AMZN GOOGL META TSLA AVGO AMD INTC QCOM MU AMAT LRCX ADI TXN "
                    "CSCO ADBE NFLX COST WMT SBUX PEP CTSH").split())
SLUGS = {**base.SLUGS, 'WMT': 'wal-mart-stores', 'MA': 'mastercard-cl-a', 'XOM': 'exxon-mobil',
         'CVX': 'chevron', 'CAT': 'caterpillar', 'GE': 'general-electric', 'BA': 'boeing-co',
         'DIS': 'disney', 'CRH': 'crh', 'CTSH': 'cognizant-technology-solutio'}
SA, YF, CX = "Stock Analysis", "Yahoo Finance", "ChartExchange"
ERRORS = (ValueError, KeyError, TypeError, IndexError, OverflowError, InvalidOperation,
          AttributeError, requests.RequestException, ZeroDivisionError)


def sources(symbol):
    if symbol not in SYMBOLS:
        raise ValueError("Ticker outside the frozen panel")
    urls = dict(base._sources(symbol))
    yield YF, urls[YF]
    yield SA, urls[SA]
    yield SA, urls[SA].replace("range=5Y", "range=2Y")
    venue = "nasdaq" if symbol in NASDAQ else "nyse"
    yield CX, f"https://chartexchange.com/symbol/{venue}-{symbol.lower()}/historical/"
    if symbol in SLUGS:
        yield "Investing.com", f"https://www.investing.com/equities/{SLUGS[symbol]}-historical-data"


def _chart(response, symbol, url, wanted):
    page = Selector(response.text)
    label = " ".join(page.xpath("//title/text()|//h1//text()").getall())
    canonical = page.xpath('string(//link[@rel="canonical"]/@href)').get()
    if canonical != url or not re.search(r"\b" + re.escape(symbol) + r"\b", label):
        raise ValueError("Page identity mismatch")
    for row in page.xpath("//tr[td]"):
        fields = [c.xpath("string(.)").get().strip() for c in row.xpath("./td")]
        if fields[0] in wanted:
            try:
                data = parse_row(CX, [" | ".join(fields)], fields[0])
                yield fields[0], tuple(data[k] for k in (*FIELDS, "volume")) + (None,)
            except ERRORS:
                yield fields[0], (None,) * 6


def _investing(response, symbol, url, dates):
    page = Selector(response.text)
    labels = {s.strip().upper() for s in page.xpath("//span/text()").getall()}
    if not {"USD", "NASDAQ" if symbol in NASDAQ else "NYSE"} <= labels:
        raise ValueError("Unconfirmed venue or currency")
    if symbol == "CRH":
        title = " ".join(page.xpath("//title/text()|//h1//text()|//meta/@content").getall())
        if re.search(r"\b(?:ADR|ADS|depositary receipts?)\b", title, re.I):
            raise ValueError("Conflicting CRH listing description")
    for d in dates:
        try:
            yield from base._read("Investing.com", response, symbol, d, url)
        except ERRORS:
            continue


def crosscheck(primary, comparisons):
    """One comparison per session. Record the whole corroborating row and its provenance."""
    if not primary:
        return dict(status="blocked", checked=0, conflicts=0, missing=370, sources={}, records=[])
    records, counts = [], Counter()
    seen = set()
    for row in primary:
        validate_bar(row)
        day = row["date"]
        if day in seen:
            raise ValueError("Duplicate primary date")
        seen.add(day)
        entry = dict(date=day, primary_close=row["close"], status="missing")
        for name in (YF, CX, "Investing.com"):
            peer = comparisons.get(name, {}).get(day)
            if peer is None:
                continue
            validate_bar(peer)
            if peer["date"] != day:
                raise ValueError("Different prior dates")
            gap = abs(Decimal(str(row["close"])) - Decimal(str(peer["close"])))
            entry.update(source=name, row=peer, difference=float(gap),
                         status="matched" if gap <= TOLERANCE else "conflict")
            counts[name] += 1
            break
        records.append(entry)
    conflicts = sum(r["status"] == "conflict" for r in records)
    checked = sum(counts.values())
    return dict(status="conflict" if conflicts else "verified" if checked == 370 else "partial",
                checked=checked, conflicts=conflicts, missing=370-checked, sources=dict(counts), records=records)


def instrument(symbol):
    if symbol not in SYMBOLS:
        raise ValueError("Ticker outside the frozen panel")
    return dict(symbol=symbol, venue="XNAS" if symbol in NASDAQ else "XNYS",
                security_kind="ordinary_share" if symbol == "CRH" else "common_stock", currency="USD")


def collect(symbol, as_of, *, fetch=base._get, clock=lambda: datetime.now(timezone.utc)):
    dates, close = base.sessions(as_of)
    day, wanted = dates[-1], set(dates)
    identity = instrument(symbol)
    attempts, quotes, series, comparisons, range_receipts = [], {}, {}, {}, []
    terms = None
    for name, url in sources(symbol):
        note = dict(source=name, url=url, status="unavailable")
        attempts.append(note)
        try:
            r = fetch(url)
            stamp = base.instant(clock())
            if stamp < base.instant(close):
                raise ValueError("Pre-close receipt")
            note.update(fetched_at=stamp.isoformat(), sha256=sha256(r.content).hexdigest())
            rows, seen = {}, set()
            if name == CX:
                entries = _chart(r, symbol, url, wanted)
            elif name == "Investing.com":
                need_prior = not any(dates[-2] in rows for rows in comparisons.values())
                entries = _investing(r, symbol, url, dates[-2:] if need_prior else [day])
            else:
                entries = base._read(name, r, symbol, day, url)
            for d, values in entries:
                if d not in wanted:
                    continue
                if d in seen:
                    raise ValueError("Duplicate session")
                seen.add(d)
                try:
                    rows[d] = base._bar(d, values)
                except ERRORS:
                    note.setdefault("invalid", []).append(d)
            note["sessions"] = len(rows)
            receipt = dict(identity, source=name, family=name, url=url,
                           fetched_at=note["fetched_at"], sha256=note["sha256"], basis="raw",
                           session="regular", range=parse_qs(urlsplit(url).query).get("range", [None])[0],
                           adjusted_basis="vendor_adjusted_close" if name in (YF, SA) else None,
                           rows=[rows[date] for date in dates if date in rows])
            range_receipts.append(receipt)
            if name in (YF, CX, "Investing.com"):
                comparisons[name] = rows
            if name in (YF, SA) and name not in series:
                if all(d in rows for d in dates[:-1]):
                    series[name] = [rows[d] for d in dates[:-1]]
                else:
                    note["history_issue"] = "Incomplete historical series"
            if name == YF:
                result = r.json()["chart"]["result"][0]
                try:
                    terms = base.events(result, wanted)
                except ERRORS:
                    note["events_issue"] = "Invalid event data"
                last = datetime.fromtimestamp(result["meta"]["regularMarketTime"], timezone.utc)
                note["last_regular_trade_at"] = last.isoformat()
                if not base.instant(close) <= last <= stamp:
                    receipt["rows"] = [row for row in receipt["rows"] if row["date"] != day]
                    receipt["limitation"] = "Target session removed: stale or future market timestamp"
                    raise ValueError("Stale or future market time")
            if day not in rows:
                raise ValueError("Missing or invalid target bar")
            note.update(quote=rows[day], status="accepted")
            quotes.setdefault(name, []).append(note)
        except ERRORS as exc:
            note["reason"] = str(exc)[:100] if type(exc) is ValueError else type(exc).__name__

    bars = []
    for name, receipts in quotes.items():
        choice = receipts[0]
        if any(any(abs(Decimal(str(left["quote"][k])) - Decimal(str(right["quote"][k]))) > TOLERANCE
                   for k in FIELDS) for left, right in combinations(receipts, 2)):
            for item in receipts:
                item.update(status="unavailable", reason="Inconsistent rows at one publisher")
            continue
        for item in receipts[1:]:
            item.update(status="unavailable", reason="Duplicate publisher, validation only")
        bars.append(dict(choice["quote"], source=name, family=name, symbol=symbol, currency="USD",
                         basis="raw", session="regular", fetched_at=choice["fetched_at"]))
    return dict(symbol=symbol, day=day, as_of=base.instant(as_of).isoformat(), close_at=close,
                captured_at=base.instant(clock()).isoformat(), bars=bars, series=series, attempts=attempts,
                events=terms, history_crosscheck=crosscheck(series.get(SA), comparisons),
                range_receipts=range_receipts)


def verify_crosscheck(market):
    """Replay trusted normalized receipts. The archive digest protects the receipts themselves."""
    dates, close = base.sessions(market["as_of"])
    if market["day"] != dates[-1] or base.instant(close) != base.instant(market["close_at"]):
        raise ValueError("Wrong session")
    if base.instant(market["captured_at"]) < base.instant(market["as_of"]):
        raise ValueError("Impossible market capture")
    primary = market["series"].get(SA, [])
    if primary and [row["date"] for row in primary] != dates[:-1]:
        raise ValueError("Wrong primary history")
    expected = list(sources(market["symbol"]))
    if [(a["source"], a["url"]) for a in market["attempts"]] != expected:
        raise ValueError("Wrong source, venue or symbol")
    available = set()
    for item in market["attempts"]:
        if "fetched_at" not in item:
            continue
        stamp = base.instant(item["fetched_at"])
        if not base.instant(close) <= stamp <= base.instant(market["captured_at"]):
            raise ValueError("Invalid receipt time")
        if not re.fullmatch(r"[0-9a-f]{64}", item["sha256"]):
            raise ValueError("Invalid receipt digest")
        if item.get("sessions", 0) > 0:
            available.add(item["source"])
    if primary and SA not in available:
        raise ValueError("Missing primary receipt")
    comparisons = {}
    saved = market["history_crosscheck"]
    for entry in saved["records"]:
        if entry["status"] == "missing":
            continue
        name, day = entry["source"], entry["date"]
        if name not in (YF, CX, "Investing.com") or name not in available:
            raise ValueError("Unsupported comparison source")
        if day in comparisons.setdefault(name, {}):
            raise ValueError("Repeated comparison")
        comparisons[name][day] = entry["row"]
    derived = crosscheck(primary, comparisons)
    if derived != saved:
        raise ValueError("Stored comparison differs from recomputed result")
    return derived
