"""Synthetic inputs only. No trade, publication or network calls."""
from decimal import Decimal
import json

import pytest

from scripts import v23_israel as il

NOW = "2026-12-24T12:43:21Z"
UPDATE = "2026-12-23T13:00:00Z"
RATES = dict(USD="3.1", EUR="3.5")
HISTORY = (il.SDMX + "\n" + "".join(
    f"RER_{c}_ILS,D,{c},ILS,ILS,OF00,BOI_MRKT,V,F,Y,0,,2026-12-23,{v},YP\n"
    for c, v in RATES.items())).encode()
CURRENT = json.dumps(dict(exchangeRates=[
    dict(key=c, unit=1, lastUpdate=UPDATE, currentExchangeRate=float(v)) for c, v in RATES.items()
])).encode()
XML = ("<Response><ExchangeRates>" + "".join(
    f"<ExchangeRateResponseDTO><Key>{c}</Key><Unit>1</Unit><CurrentExchangeRate>{v}</CurrentExchangeRate>"
    f"<LastUpdate>{UPDATE}</LastUpdate></ExchangeRateResponseDTO>" for c, v in RATES.items())
    + "</ExchangeRates></Response>").encode()


def test_rate_never_backfilled():
    pkt = il.fx(HISTORY, CURRENT, XML, NOW)
    assert pkt["json_xml_matches"] == 2 and pkt["summary"]["USD"]["count"] == 1
    assert il.rate_as_of(pkt, "USD", "2026-12-23", NOW) == Decimal("3.1")
    assert il.rate_as_of(pkt, "EUR", "2026-12-23", "2026-12-23T14:00:00Z") is None
    assert il.rate_as_of(pkt, "USD", "2026-12-24", NOW) is None
    assert il.rate_as_of(pkt, "JPY", "2026-12-23", NOW) is None
    assert pkt["trading_approved"] is False


@pytest.mark.parametrize("history,current,xml,at", [
    (HISTORY.replace(b",0,,", b",2,,"), CURRENT, XML, NOW),
    (HISTORY.replace(b"RER_USD", b"RER_GBP"), CURRENT, XML, NOW),
    (HISTORY.replace(b"3.1", b"NaN"), CURRENT, XML, NOW),
    (HISTORY.replace(b",3.1,", b",3.10001,"), CURRENT, XML, NOW),
    (HISTORY.replace(b"2026-12-23", b"2026-12-22"), CURRENT, XML, NOW),
    (HISTORY + HISTORY.splitlines(keepends=True)[1], CURRENT, XML, NOW),
    (HISTORY, CURRENT.replace(b'"unit": 1', b'"unit": 100'), XML, NOW),
    (HISTORY, CURRENT, XML.replace(b"3.1", b"3.2"), NOW),
    (HISTORY, CURRENT, b"<!DOCTYPE x>" + XML, NOW),
    (HISTORY, CURRENT, XML, "2026-12-23T12:00:00Z"),
    (HISTORY, CURRENT, XML, "2026-12-24T12:00:00"),
])
def test_bad_fx_rejected(history, current, xml, at):
    with pytest.raises(ValueError):
        il.fx(history, current, xml, at)


SESSIONS = (il.CALENDAR + "\nXTAE,2026-12-18,2026-12-18T13:50:00+02:00\n").encode()
MASTER = (il.LISTINGS + "\nXTAE,000321,DEMO,ILA,2026-01-01,2026-12-31\n").encode()
ROW = "XTAE,321,DEMO,2026-12-18,ILS,ILA,raw,regular,13600,14000,13000,13650,800,2026-12-18T12:00:00Z\n"
QUOTES = (il.QUOTES + "\n" + ROW).encode()


def test_price_converted_exactly_once():
    local = il.xtae(QUOTES, SESSIONS, MASTER, NOW, licensed=True)
    bar = local["bars"]["XTAE:321"]["2026-12-18"]
    assert bar["original_unit"] == "ILA" and bar["currency"] == "ILS"
    assert bar["close"] == "136.5" and bar["volume"] == "800"
    shekels = il.xtae(QUOTES.replace(b"ILA", b"ILS"), SESSIONS, MASTER.replace(b"ILA", b"ILS"),
                      NOW, licensed=True)
    assert shekels["bars"]["XTAE:321"]["2026-12-18"]["close"] == "13650"


@pytest.mark.parametrize("quotes,sessions,master,at", [
    (QUOTES.replace(b"XTAE", b"XNYS"), SESSIONS, MASTER, NOW),
    (QUOTES.replace(b"321", b"322"), SESSIONS, MASTER, NOW),
    (QUOTES.replace(b"DEMO", b"DEMO.US"), SESSIONS, MASTER, NOW),
    (QUOTES.replace(b"ILS", b"USD"), SESSIONS, MASTER, NOW),
    (QUOTES.replace(b"ILA", b"ILS"), SESSIONS, MASTER, NOW),
    (QUOTES.replace(b"regular", b"extended"), SESSIONS, MASTER, NOW),
    (QUOTES.replace(b"raw", b"adjusted"), SESSIONS, MASTER, NOW),
    (QUOTES.replace(b"14000", b"11000"), SESSIONS, MASTER, NOW),
    (QUOTES.replace(b"800", b"0"), SESSIONS, MASTER, NOW),
    (QUOTES.replace(b"12:00:00Z", b"11:49:59Z"), SESSIONS, MASTER, NOW),
    (QUOTES.replace(b"12:00:00Z", b"13:51:00"), SESSIONS, MASTER, NOW),
    (QUOTES, SESSIONS, MASTER, "2026-12-18T11:59:59Z"),
    (QUOTES, SESSIONS, MASTER.replace(b"12-31", b"12-17"), NOW),
    (QUOTES, SESSIONS, MASTER + MASTER.splitlines(keepends=True)[1], NOW),
    (QUOTES + ROW.encode(), SESSIONS, MASTER, NOW),
    (QUOTES.replace(b"12-18", b"12-17"), SESSIONS, MASTER, NOW),
    (QUOTES.replace(b"12-18", b"12-20"), SESSIONS.replace(b"12-18", b"12-20"), MASTER, NOW),
])
def test_reject_unverified_listing_day_or_price(quotes, sessions, master, at):
    with pytest.raises(ValueError):
        il.xtae(quotes, sessions, master, at, licensed=True)


def test_no_license_confirmation():
    with pytest.raises(ValueError):
        il.xtae(QUOTES, SESSIONS, MASTER, NOW)


def test_cli_local_files(tmp_path):
    args = ["xtae", "--licensed", "--collected-at", NOW]
    for name, data in (("quotes", QUOTES), ("calendar", SESSIONS), ("listings", MASTER)):
        path = tmp_path / f"{name}.csv"
        path.write_bytes(data)
        args.extend([f"--{name}", str(path)])
    out = tmp_path / "output.json"
    il.main([*args, "--out", str(out)])
    assert json.loads(out.read_bytes())["observations"] == 1
    with pytest.raises(SystemExit):
        il.main([*args, "--out", str(path)])
