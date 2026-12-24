"""Offline Israeli research imports. No retrieval, interpolation or trading.

BOI: use representative USD/EUR SDMX daily series and corroborate the latest
values against both BOI HotData formats. These are three views of one publisher.
All observations have conservative availability at the supplied capture time,
never retrospectively at midnight on the observation date.

XTAE: a separate optional input contract for a licensed stock data owner.
No US listing can substitute for an Israeli listing. The supplied, dated market
calendar enumerates only open sessions (including shortened closes), in local
time or explicit offset, and the listing master determines the expected unit.
See CALENDAR, LISTINGS and QUOTES for CSV headers. Inclusive listing dates.
"""
import argparse
import csv
from datetime import date, datetime, timezone
from decimal import Decimal
from hashlib import sha256
import io
import json
import os
from pathlib import Path
import re
from tempfile import NamedTemporaryFile
import xml.etree.ElementTree as ET
from zoneinfo import ZoneInfo

IL = ZoneInfo("Asia/Jerusalem")
FX = ("USD", "EUR")
CALENDAR = "exchange,day,close_at"
LISTINGS = "exchange,security_id,symbol,unit,valid_from,valid_through"
QUOTES = "exchange,security_id,symbol,day,currency,unit,basis,session,open,high,low,close,volume,published_at"
SDMX = ("SERIES_CODE,FREQ,BASE_CURRENCY,COUNTER_CURRENCY,UNIT_MEASURE,DATA_TYPE,"
        "DATA_SOURCE,TIME_COLLECT,CONF_STATUS,PUB_WEBSITE,UNIT_MULT,COMMENTS,"
        "TIME_PERIOD,OBS_VALUE,RELEASE_STATUS")


def _at(stamp):
    value = datetime.fromisoformat(stamp.replace("Z", "+00:00"))
    if value.utcoffset() is None:
        raise ValueError("Timestamp requires an explicit UTC offset")
    return value.astimezone(timezone.utc)


def _day(raw):
    value = date.fromisoformat(raw)
    if value.isoformat() != raw:
        raise ValueError("Expected YYYY-MM-DD")
    return value


def _positive(value):
    if not re.fullmatch(r"[0-9]{1,16}(?:[.][0-9]{1,10})?", str(value)):
        raise ValueError("Expected positive decimal")
    number = Decimal(str(value))
    if not number.is_finite() or number <= 0:
        raise ValueError("Invalid rate, unit or price")
    return number


def _rows(data, schema):
    reader = csv.DictReader(io.StringIO(data.decode("utf-8-sig")), strict=True)
    if sorted(reader.fieldnames or []) != sorted(schema.split(",")):
        raise ValueError("Unexpected CSV columns")
    rows = list(reader)
    if not rows or any(None in row or None in row.values() for row in rows):
        raise ValueError("Empty or malformed CSV")
    return rows


def _receipt(mode, capture, files):
    return {"source": mode, "available_from": capture.isoformat(),
            "sha256": {name: sha256(data).hexdigest() for name, data in files.items()},
            "trading_approved": False}


def _rates(values):
    rates = {}
    for key, price, unit, updated in values:
        if not re.fullmatch("[A-Z]{3}", key) or key in rates:
            raise ValueError("Invalid or duplicate currency")
        rates[key] = (_positive(price), _positive(unit), updated)
    return rates


def fx(history: bytes, current_json: bytes, current_xml: bytes, collected_at: str):
    capture = _at(collected_at)
    data = _receipt("BOI", capture, {"sdmx": history, "json": current_json, "xml": current_xml})
    js = json.loads(current_json, parse_float=Decimal)["exchangeRates"]
    json_rates = _rates((r["key"], r["currentExchangeRate"], r["unit"], r["lastUpdate"]) for r in js)
    # Only the small fixed public feed is accepted. No DTD processing.
    if len(current_xml) > 256000 or "<!" in current_xml.decode("utf-8-sig"):
        raise ValueError("Not a BOI current rates document")
    xml = ET.fromstring(current_xml)
    xml_rates = _rates(tuple(r.findtext("{*}" + k) for k in
                             ("Key", "CurrentExchangeRate", "Unit", "LastUpdate"))
                       for r in xml.findall("./{*}ExchangeRates/{*}ExchangeRateResponseDTO"))
    by_currency = {c: {} for c in FX}
    fixed = dict(FREQ="D", COUNTER_CURRENCY="ILS", UNIT_MEASURE="ILS", DATA_TYPE="OF00",
                 DATA_SOURCE="BOI_MRKT", TIME_COLLECT="V", CONF_STATUS="F", PUB_WEBSITE="Y",
                 UNIT_MULT="0", RELEASE_STATUS="YP")
    for row in _rows(history, SDMX):
        base, day = row["BASE_CURRENCY"], row["TIME_PERIOD"]
        if (base not in FX or row["SERIES_CODE"] != f"RER_{base}_ILS" or
                any(row[k] != v for k, v in fixed.items()) or
                _day(day) > capture.astimezone(IL).date() or day in by_currency[base]):
            raise ValueError("Unexpected SDMX series, unit, date or duplicate")
        by_currency[base][day] = str(_positive(row["OBS_VALUE"]))
    summary = {}
    for code, series in by_currency.items():
        if not series or code not in json_rates or json_rates[code] != xml_rates.get(code):
            raise ValueError("Missing or conflicting currency observations")
        latest = max(series)
        price, unit, updated = json_rates[code]
        if (unit != 1 or price != Decimal(series[latest]) or _at(updated) > capture or
                _at(updated).astimezone(IL).date() != _day(latest)):
            raise ValueError("Cannot corroborate latest SDMX date, unit, value or publication")
        summary[code] = dict(count=len(series), first=min(series), last=latest, last_update=updated,
                             unit=1, latest_corroborated=True)
    return {**data, "summary": summary, "ils_per_unit": by_currency,
            "json_xml_matches": sum(xml_rates.get(k) == v for k, v in json_rates.items()),
            "json_xml_total": len(json_rates.keys() | xml_rates.keys())}


def rate_as_of(packet, code, day, as_of):
    """Exact-date BOI lookup. No forward filling or retrospective availability."""
    _day(day)
    if (packet["source"] != "BOI" or _at(as_of) < _at(packet["available_from"]) or
            not packet["summary"].get(code, {}).get("latest_corroborated")):
        return None
    value = packet["ils_per_unit"][code].get(day)
    return Decimal(value) if value is not None else None


def _listing(row):
    security_id = row["security_id"]
    if (row["exchange"] != "XTAE" or not re.fullmatch("[0-9]{1,8}", security_id)
            or not int(security_id) or not re.fullmatch(r"[A-Z][A-Z0-9.-]{0,14}", row["symbol"])
            or row["unit"] not in ("ILA", "ILS")):
        raise ValueError("Unknown Israeli listing identity or price unit")
    return f"XTAE:{int(security_id)}"


def xtae(quotes: bytes, calendar: bytes, listings: bytes, collected_at: str, *, licensed=False):
    if licensed is not True:
        raise ValueError("Licensed stock import requires explicit owner confirmation")
    capture = _at(collected_at)
    data = _receipt("XTAE-import", capture, {"quotes": quotes, "calendar": calendar, "listings": listings})
    sessions = {}
    for session in _rows(calendar, CALENDAR):
        day = _day(session["day"])
        close = _at(session["close_at"])
        if (session["exchange"] != "XTAE" or day in sessions or
                close.astimezone(IL).date() != day or day.weekday() == 5 or
                (day >= date(2026, 1, 4) and day.weekday() == 6) or
                (day < date(2026, 1, 4) and day.weekday() == 4)):
            raise ValueError("Invalid XTAE session")
        sessions[day] = close
    master = {}
    for entry in _rows(listings, LISTINGS):
        key = _listing(entry)
        start, end = _day(entry["valid_from"]), _day(entry["valid_through"])
        periods = master.setdefault(key, [])
        if start > end or any(a <= end and start <= b for a, b, _ in periods):
            raise ValueError("Overlapping or reversed listing periods")
        periods.append((start, end, entry))
    bars = {}
    for quote in _rows(quotes, QUOTES):
        key = _listing(quote)
        day, publication = _day(quote["day"]), _at(quote["published_at"])
        valid = [r for a, b, r in master.get(key, []) if a <= day <= b]
        if (day not in sessions or not sessions[day] <= publication <= capture or
                len(valid) != 1 or valid[0]["symbol"] != quote["symbol"] or
                valid[0]["unit"] != quote["unit"] or quote["currency"] != "ILS" or
                quote["basis"] != "raw" or quote["session"] != "regular" or
                quote["day"] in bars.get(key, {})):
            raise ValueError("Unverified session, publication, identity, currency or duplicate")
        divisor = Decimal(100 if quote["unit"] == "ILA" else 1)
        prices = {k: _positive(quote[k]) / divisor for k in ("open", "high", "low", "close")}
        o, high, low, c = prices.values()
        if not (low <= min(o, c) <= max(o, c) <= high):
            raise ValueError("Invalid OHLC")
        bars.setdefault(key, {})[quote["day"]] = dict(
            symbol=quote["symbol"], original_unit=quote["unit"], currency="ILS", basis="raw",
            session="regular", close_at=sessions[day].isoformat(), published_at=publication.isoformat(),
            volume=str(_positive(quote["volume"])), **{k: str(v) for k, v in prices.items()})
    return {**data, "bars": bars, "listings": len(bars), "observations": sum(map(len, bars.values()))}


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    commands = parser.add_subparsers(dest="mode", required=True)
    for mode in ("fx", "xtae"):
        command = commands.add_parser(mode)
        command.add_argument("--collected-at", required=True)
        command.add_argument("--out", type=Path, required=True)
        fields = ("history", "current-json", "current-xml") if mode == "fx" else ("quotes", "calendar", "listings")
        for field in fields:
            command.add_argument("--" + field, type=Path, required=True)
        if mode == "xtae":
            command.add_argument("--licensed", action="store_true", required=True)
    args = parser.parse_args(argv)
    try:
        paths = (args.history, args.current_json, args.current_xml) if args.mode == "fx" else (
            args.quotes, args.calendar, args.listings)
        if args.out.is_symlink() or any(args.out.resolve() == p.resolve() for p in paths):
            parser.error("Use a separate output path")
        files = [p.read_bytes() for p in paths]
        if args.mode == "fx":
            packet = fx(*files, args.collected_at)
        else:
            packet = xtae(*files, args.collected_at, licensed=args.licensed)
        args.out.parent.mkdir(parents=True, exist_ok=True)
        with NamedTemporaryFile(dir=args.out.parent, delete=False, mode="w", encoding="utf-8") as f:
            tmp = Path(f.name)
            json.dump(packet, f, indent=2, sort_keys=True)
        try:
            os.replace(tmp, args.out)
        finally:
            tmp.unlink(missing_ok=True)
        print(json.dumps({k: v for k, v in packet.items() if k not in ("ils_per_unit", "bars")}))
    except (OSError, ValueError, TypeError, KeyError, csv.Error, ET.ParseError) as exc:
        parser.error(f"Import rejected ({type(exc).__name__}). Check source, units, listing and dates.")


if __name__ == "__main__":
    main()
