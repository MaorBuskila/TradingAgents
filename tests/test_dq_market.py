"""Offline US market collector tests. All vendor responses are synthetic."""

from datetime import datetime
from types import SimpleNamespace

import pytest
import requests

from tradingagents.dataflows import dq_market as m

SYMBOL = "NVDA"
DAY = "2025-07-03"
AS_OF = "2025-07-03T17:05:00Z"
CAPTURE = "2025-07-03T17:06:00Z"


def timestamp(date):
    return int(datetime.fromisoformat(date + "T10:00:00").replace(tzinfo=m.NY).timestamp())


def stock(dates):
    rows = [dict(t=d, o=100, h=104, l=99, c=103, v=1000, a=102.50) for d in reversed(dates)]
    return SimpleNamespace(json=lambda: {"data": rows})


def yahoo(dates, **meta):
    default = dict(symbol=SYMBOL, currency="USD", exchangeTimezoneName="America/New_York")
    fields = dict(open=100, high=104, low=99, close=103, volume=1000)
    bars = {k: [value]*len(dates) for k, value in fields.items()}
    result = dict(meta={**default, **meta}, timestamp=list(map(timestamp, dates)),
                  indicators=dict(quote=[bars], adjclose=[{"adjclose": [102.50]*len(dates)}]),
                  events={})
    return SimpleNamespace(json=lambda: {"chart": {"result": [result]}})


def nasdaq(symbol=SYMBOL, low=99):
    row = dict(date="07/03/2025", open="$100", high="$104", low=f"${low}", close="$103",
               volume="1,000")
    return SimpleNamespace(json=lambda: {"data": {"symbol": symbol, "tradesTable": {"rows": [row]}}})


def html(name, symbol=SYMBOL, canonical=None):
    url = canonical or dict(m._sources(SYMBOL))[name]
    cols = ([DAY, "100", "104", "99", "103", "1%", "1,000"] if name == "ChartExchange" else
            ["Jul 03, 2025", "103", "102", "100", "104", "99", "1K"])
    cells = "".join(f"<td>{v}</td>" for v in cols)
    source = (f'<link rel="canonical" href="{url}"><title>{symbol} prices</title>'
              f'<table><tr>{cells}</tr></table>')
    return SimpleNamespace(text=source)


def collect(responses, captured=CAPTURE):
    labels = {url: name for name, url in m._sources(SYMBOL)}

    def fetch(url):
        reply = responses.get(labels[url])
        if reply is None:
            raise requests.Timeout("synthetic timeout")
        return reply

    return m.collect(SYMBOL, AS_OF, fetch=fetch, clock=lambda: m.instant(captured))


@pytest.mark.parametrize(("cutoff", "latest", "close"), [
    ("2025-07-03T16:59:59Z", "2025-07-02", "20:00"),
    ("2025-07-03T17:00:00Z", DAY, "17:00"),
    ("2025-07-04T20:15:00Z", DAY, "17:00"),
    ("2025-07-06T08:00:00-04:00", DAY, "17:00"),
    ("2025-07-07T15:59:59-04:00", DAY, "17:00"),
    ("2025-07-07T16:00:00-04:00", "2025-07-07", "20:00"),
    ("2025-12-26T22:00:00Z", "2025-12-26", "21:00"),
])
def test_last_closed_session(cutoff, latest, close):
    dates, when = m.sessions(cutoff)
    assert dates[-1] == latest and len(set(dates)) == len(dates) == 371
    assert m.instant(when) == m.instant(f"{latest}T{close}:00Z")
    assert "2025-07-04" not in dates


def test_no_naive_time_or_unrecognized_ticker():
    with pytest.raises(ValueError):
        m.sessions("2025-07-03T17:00:00")
    with pytest.raises(ValueError):
        m.collect("nvda", AS_OF, fetch=lambda _: pytest.fail("invalid symbol reached network"))


def test_fallback_uses_complete_prior_history_but_never_splices_today():
    dates, _ = m.sessions(AS_OF)
    alt = yahoo(dates)
    alt.json()["chart"]["result"][0]["indicators"]["quote"][0]["low"][-1] = None
    data = collect({"Stock Analysis": stock(dates), "Yahoo Finance": alt,
                    "ChartExchange": html("ChartExchange"), "Investing.com": html("Investing.com")})
    assert [x["source"] for x in data["bars"]] == ["Stock Analysis", "ChartExchange", "Investing.com"]
    assert [x["status"] for x in data["attempts"]] == [
        "accepted", "unavailable", "unavailable", "accepted", "accepted"]
    assert data["attempts"][1]["reason"] == "Timeout"
    assert data["attempts"][2]["reason"] == "Missing OHLCV value"
    assert all([r["date"] for r in rows] == dates[:-1] for rows in data["series"].values())
    assert len(data["series"]) == 2
    assert all(x["volume"] == 1000 and x["date"] == DAY for x in data["bars"])
    assert data["bars"][0]["close"] == 103 and data["bars"][0]["adj_close"] == 102.50


def test_matching_three_stop_while_dissent_invokes_reserves():
    dates, _ = m.sessions(AS_OF)
    sources = {"Stock Analysis": stock(dates), "Yahoo Finance": yahoo(dates), "Nasdaq": nasdaq(),
               "ChartExchange": html("ChartExchange"), "Investing.com": html("Investing.com")}
    accepted = collect(sources)
    assert len(accepted["bars"]) == len(accepted["attempts"]) == 3
    sources["Nasdaq"] = nasdaq(low=98.98)
    checked = collect(sources)
    assert len(checked["bars"]) == len(checked["attempts"]) == 5
    assert checked["bars"][1]["low"] == 98.98
    assert checked["bars"][1]["source"] == "Nasdaq"


def test_one_missing_history_day_is_not_forward_filled():
    dates, _ = m.sessions(AS_OF)
    gapped = dates[:103] + dates[104:]
    data = collect({"Stock Analysis": stock(gapped), "Nasdaq": nasdaq(),
                    "Yahoo Finance": yahoo(dates[:-1])})
    assert data["bars"][0]["source"] == "Stock Analysis"
    assert data["attempts"][0]["history_issue"]
    assert set(data["series"]) == {"Yahoo Finance"}
    assert data["attempts"][2]["reason"] == "Latest completed session missing"


def test_duplicate_session_and_preclose_clock_are_rejected():
    dates, _ = m.sessions(AS_OF)
    results = collect({"Stock Analysis": stock([*dates, dates[10]])})
    assert not results["bars"] and not results["series"]
    assert results["attempts"][0]["reason"] == "Duplicate session"
    stale = collect({"Nasdaq": nasdaq()}, "2025-07-03T16:59:59Z")
    assert not stale["bars"] and stale["attempts"][1]["reason"] == "Pre-close receipt"


def test_foreign_ticker_currency_timezone_and_html_are_rejected():
    wrong = collect({"Nasdaq": nasdaq("MSFT"), "Yahoo Finance": yahoo([DAY], symbol="AAPL"),
                     "ChartExchange": html("ChartExchange", symbol="ANVDA"),
                     "Investing.com": html("Investing.com", canonical="https://example.org")})
    assert not wrong["bars"] and not wrong["series"]
    for bad in ({"currency": "EUR"}, {"exchangeTimezoneName": "Europe/London"}):
        result = collect({"Yahoo Finance": yahoo([DAY], **bad)})
        assert not result["bars"] and result["events"] is None


def test_exchange_event_date_overlap_and_missing_feed():
    assert m.events({}, {DAY}) is None
    assert m.events({"events": {}}, {DAY}) == {}
    # Just after midnight UTC still belongs to July 3 in New York.
    stamp = int(m.instant("2025-07-04T00:05:00Z").timestamp())
    events = {"dividends": {"x": dict(date=stamp, amount=.2),
                            "y": dict(date=timestamp("2025-07-07"), amount=.2)},
              "splits": {"z": dict(date=timestamp("2025-07-02"), numerator=4, denominator=1)}}
    days = {DAY, "2025-07-02"}
    terms = m.events({"events": events}, days)
    assert terms == {DAY: dict(kind="cash_dividend", cash=.2),
                     "2025-07-02": dict(kind="split", ratio=4., prior_basis="split_normalized")}
    events["splits"]["p"] = dict(date=stamp, numerator=2, denominator=1)
    assert m.events({"events": events}, days)[DAY] == dict(kind="multiple")
    unknown = {"events": {"capitalGains": {"q": {"date": stamp}}}}
    assert m.events(unknown, days)[DAY] == dict(kind="unsupported")


@pytest.mark.parametrize("amount", [0, -1, float("inf"), float("nan")])
def test_bad_action_does_not_clear_coverage(amount):
    reply = yahoo([DAY])
    reply.json()["chart"]["result"][0]["events"] = {
        "dividends": {"a": dict(date=timestamp(DAY), amount=amount)}}
    result = collect({"Yahoo Finance": reply})
    assert result["events"] is None and result["attempts"][2]["events_issue"]


def test_reject_non_numeric_bar_before_conversion():
    with pytest.raises(ValueError):
        m._bar(DAY, (True, 2., .9, 1., 100., None))
