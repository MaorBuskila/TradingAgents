"""Read-only US daily market data for the v23 research pilot. No trading API.

The caller owns entitlement, sampling, timekeeping (an aware UTC instant at
request start), persistence and portfolio decisions. There are no default
symbols, substitute feeds, redirects, or user-configurable destinations.

https://docs.alpaca.markets/us/reference/stockbars
https://docs.alpaca.markets/us/docs/market-data-faq
https://massive.com/docs/rest/stocks/aggregates/daily-market-summary
https://massive.com/knowledge-base/article/how-can-i-get-the-daily-prices-for-all-stocks-using-massives-market-data
https://massive.com/knowledge-base/article/on-the-free-basic-plan-when-can-i-pull-the-previous-trading-days-data
"""
import json
import math
import os
import re
import time
from datetime import date, datetime, timedelta, timezone
from http.client import HTTPException
from urllib.error import HTTPError
from urllib.parse import urlencode
from urllib.request import HTTPRedirectHandler, Request, build_opener
from zoneinfo import ZoneInfo

NY = ZoneInfo("America/New_York")
UTC = timezone.utc
ALPACA = "https://data.alpaca.markets/v2/stocks/bars"
MASSIVE = "https://api.massive.com/v2/aggs/grouped/locale/us/market/stocks/"
# https://www.nyse.com/markets/hours-calendars (freeze the pilot years)
HOLIDAYS = frozenset("""
2026-01-01 2026-01-19 2026-02-16 2026-04-03 2026-05-25 2026-06-19
2026-07-03 2026-09-07 2026-11-26 2026-12-25 2027-01-01 2027-01-18
2027-02-15 2027-03-26 2027-05-31 2027-06-18 2027-07-05 2027-09-06
2027-11-25 2027-12-24
""".split())
EARLY = {"2026-11-27", "2026-12-24", "2027-11-26"}
MAX_BYTES = 12 * 1024 * 1024


class _NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, *args, **kwargs):
        return None


def _unique(pairs):
    obj = dict(pairs)
    if len(obj) != len(pairs):
        raise ValueError("duplicate JSON key")
    return obj


def _get(url, headers):
    req = Request(url, headers=headers)
    with build_opener(_NoRedirect()).open(req, timeout=12) as response:
        if response.status != 200:
            raise ValueError("unexpected response")
        body = response.read(MAX_BYTES + 1)
        if len(body) > MAX_BYTES:
            raise ValueError("response too large")
    return json.loads(body, object_pairs_hook=_unique)


def _headers(provider):
    if provider == "alpaca":
        headers = {"APCA-API-KEY-ID": os.getenv("APCA_API_KEY_ID", ""),
                   "APCA-API-SECRET-KEY": os.getenv("APCA_API_SECRET_KEY", "")}
    else:
        headers = {"Authorization": os.getenv("MASSIVE_API_KEY", "")}
    if not all(re.fullmatch(r"[!-~]{1,512}", value) for value in headers.values()):
        return None
    if provider == "massive":
        headers["Authorization"] = "Bearer " + headers["Authorization"]
    return headers


def _bar(source, symbol, raw, start, now):
    if source == "alpaca":
        stamp = datetime.fromisoformat(raw["t"])
        if stamp.utcoffset() is None or stamp != start:
            raise ValueError("invalid daily SIP timestamp")
        volume_scope = "sip_daily"
    else:
        # Grouped daily t now falls on the next *UTC* day in winter.
        if type(raw["t"]) is not int:
            raise ValueError("missing millisecond timestamp")
        stamp = datetime.fromtimestamp(raw["t"] / 1000, NY)
        if stamp.date() != start.date() or stamp > now:
            raise ValueError("wrong grouped day")
        volume_scope = ("massive_23h" if start.date() >= date(2026, 12, 7)
                        else "massive_daily")
    values = [raw[k] for k in ("o", "h", "l", "c", "v")]
    if not all(type(x) in (int, float) and math.isfinite(x) and x > 0 for x in values):
        raise ValueError("invalid numeric field")
    o, h, low, c, volume = values
    if not low <= min(o, c) <= max(o, c) <= h:
        raise ValueError("invalid OHLC")
    return dict(symbol=symbol, date=start.date().isoformat(), source=source,
                open=o, high=h, low=low, close=c, volume=volume, basis="raw",
                session="regular", currency="USD", volume_scope=volume_scope,
                timestamp=stamp.astimezone(UTC).isoformat(),
                fetched_at=now.astimezone(UTC).isoformat())


def _page(source, data, wanted):
    """Never follow a provider-supplied absolute pagination URL."""
    if not isinstance(data, dict) or data.get("error") or data.get("next_url"):
        raise ValueError("unexpected response")
    if source == "massive":
        rows = data["results"]
        if (data["adjusted"] is not False or data["status"] not in ("OK", "DELAYED")
                or not isinstance(rows, list) or data.get("resultsCount", len(rows)) != len(rows)):
            raise ValueError("invalid grouped response")
        return [(r["T"], r) for r in rows if r["T"] in wanted], None
    rows = data["bars"]
    if not isinstance(rows, dict) or not rows.keys() <= wanted:
        raise ValueError("invalid SIP symbol")
    if any(not isinstance(group, list) for group in rows.values()):
        raise ValueError("invalid SIP bars")
    token = data.get("next_page_token")
    if token is not None and (not isinstance(token, str) or not 0 < len(token) <= 4096):
        raise ValueError("invalid page token")
    return [(s, bar) for s, group in rows.items() for bar in group], token


def fetch_day(provider: str, symbols: list[str], day: str, now: datetime) -> dict:
    """Fetch one NY session for up to 100 US listings. Never echo provider errors.

    A partial result means some symbols are absent. Any malformed requested bar
    or pagination failure invalidates the entire batch, including earlier pages.
    """
    requests = 0

    def result(status, reason, bars=None):
        return dict(provider=provider, day=day, status=status, reason=reason,
                    bars=bars or [], requests=requests)

    if provider not in ("alpaca", "massive"):
        return result("error", "invalid_provider")
    if (not isinstance(symbols, (list, tuple)) or not 1 <= len(symbols) <= 100
            or not all(isinstance(s, str) and re.fullmatch(r"[A-Z][A-Z0-9]{0,5}(?:[.-][A-Z])?", s)
                       for s in symbols) or len(set(symbols)) != len(symbols)):
        return result("error", "invalid_symbols")
    if not isinstance(now, datetime) or now.utcoffset() is None:
        return result("error", "invalid_clock")
    try:
        target = date.fromisoformat(day)
        if target.isoformat() != day:
            raise ValueError
    except (TypeError, ValueError):
        return result("error", "invalid_day")
    if target.year not in (2026, 2027):
        return result("blocked", "calendar_unavailable")
    if target.weekday() > 4 or day in HOLIDAYS:
        return result("blocked", "market_closed")
    start = datetime.combine(target, datetime.min.time(), NY)
    end = start.replace(hour=13 if day in EARLY else 16)
    release = end if provider == "alpaca" else start.replace(hour=20)
    if now < release + timedelta(minutes=15):
        return result("blocked", "too_early")
    headers = _headers(provider)
    if not headers:
        return result("blocked", "missing_credentials")
    if provider == "alpaca":
        endpoint = ALPACA
        params = dict(symbols=",".join(symbols), timeframe="1Day", feed="sip",
                      adjustment="raw", asof="-", start=start.isoformat(),
                      end=end.isoformat(), limit=10000, sort="asc")
    else:
        endpoint = MASSIVE + day
        params = dict(adjusted="false", include_otc="false")

    seen, collected, wanted = set(), {}, set(symbols)
    retries = 0
    while True:
        try:
            requests += 1
            data = _get(endpoint + "?" + urlencode(params), headers)
            items, token = _page(provider, data, wanted)
            for symbol, raw in items:
                if symbol in collected:
                    return result("error", "duplicate_bar")
                collected[symbol] = _bar(provider, symbol, raw, start, now)
            if not token:
                break
            if token in seen or len(seen) >= len(wanted):
                return result("error", "invalid_pagination")
            seen.add(token)
            params["page_token"] = token
            continue
        except HTTPError as exc:
            exc.close()
            if exc.code in (401, 403):
                return result("blocked", "access_denied")
            if exc.code == 429:
                return result("blocked", "rate_limited")
            if exc.code not in (408, 500, 502, 503, 504):
                return result("error", "http_error")
        except (KeyError, ValueError, TypeError, OverflowError, RecursionError):
            return result("error", "invalid_response")
        except (OSError, HTTPException):
            pass
        if retries == 2:
            return result("error", "transport_unavailable")
        time.sleep(2 ** retries)
        retries += 1
    bars = [collected[s] for s in symbols if s in collected]
    if wanted != collected.keys():
        return result("partial", "missing_symbols", bars)
    return result("ok", "", bars)
