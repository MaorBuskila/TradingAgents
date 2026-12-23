"""Offline v22.8 US price panel tests using synthetic public response layouts."""
from datetime import datetime, timezone
import json

import pytest
import requests

from tradingagents.dataflows import dq_panel_market as panel

NOW = "2026-12-23T21:11:00Z"
END = "2026-12-23T21:00:00Z"
DAY = "2026-12-23"


def response(data):
    obj = requests.Response()
    obj.status_code = 200
    obj.encoding = "utf-8"
    obj._content = (data if isinstance(data, str) else json.dumps(data)).encode()
    return obj


def vendor_rows(dates, *, split=0, gap=True, bad_chart=False, stale=False, currency="USD"):
    stock = [dict(t=d, o=100, h=103, l=98, c=101, v=100, a=101) for d in dates]
    second = {**stock[-1], "c": 101 + split}
    meta = dict(symbol="NVDA", currency=currency, exchangeTimezoneName=str(panel.base.NY),
                regularMarketTime=int(panel.base.instant(END).timestamp()) - int(stale))
    stamps = [int(datetime.fromisoformat(d+"T15:00:00").replace(tzinfo=timezone.utc).timestamp())
              for d in dates]
    quote = {k: [r[v] for r in stock] for k, v in
             zip(["open", "high", "low", "close", "volume"], "ohlcv")}
    if gap:
        quote["close"][-2] = None
    result = dict(meta=meta, timestamp=stamps, events={}, indicators=dict(
        quote=[quote], adjclose=[{"adjclose": [101] * len(stock)}]))
    urls = list(panel.sources("NVDA"))
    chart_url = "https://example.org/" if bad_chart else urls[3][1]
    chart = f'<title>NVDA</title><link rel="canonical" href="{chart_url}"><table>'
    for d in dates[-2:]:
        chart += f"<tr><td>{d}</td><td>100</td><td>103</td><td>98</td><td>101</td><td>-</td><td>100</td></tr>"
    return {urls[0][1]: response({"chart": {"result": [result]}}), urls[1][1]: response({"data": stock}),
            urls[2][1]: response({"data": [second]}), urls[3][1]: response(chart + "</table>")}


def collect(**kwargs):
    dates, _ = panel.base.sessions(END)
    data = vendor_rows(dates, **kwargs)

    def fetch(url):
        if url not in data:
            raise requests.Timeout()
        return data[url]
    return panel.collect("NVDA", END, fetch=fetch, clock=lambda: NOW)


def test_fixed_cohort_and_exchange_routes():
    assert len(set(panel.SYMBOLS)) == len(panel.SYMBOLS) == 50
    assert set(panel.NASDAQ) < set(panel.SYMBOLS)
    assert "/nasdaq-wmt/" in dict(panel.sources("WMT"))[panel.CX]
    assert "/nyse-crh/" in dict(panel.sources("CRH"))[panel.CX]
    with pytest.raises(ValueError):
        list(panel.sources("../UNSUPPORTED"))


def test_no_double_voting_and_gap_preserved():
    data = collect()
    assert [b["source"] for b in data["bars"]] == [panel.YF, panel.SA, panel.CX]
    assert data["attempts"][0]["invalid"] == ["2026-12-22"]
    assert data["attempts"][0]["last_regular_trade_at"] == "2026-12-23T21:00:00+00:00"
    assert data["attempts"][2]["reason"] == "Duplicate publisher, validation only"
    assert data["attempts"][-1]["reason"] == "Timeout"
    assert list(data["series"]) == [panel.SA]
    checked = panel.verify_crosscheck(data)
    assert checked["status"] == "verified" and checked["sources"] == {panel.YF: 369, panel.CX: 1}
    assert checked["records"][-1]["row"]["date"] == "2026-12-22"


def test_same_publisher_disagreement_keeps_prior_history():
    data = collect(split=.02, gap=False)
    assert [b["source"] for b in data["bars"]] == [panel.YF, panel.CX]
    assert len(data["series"]) == 2
    assert all(x["reason"] == "Inconsistent rows at one publisher" for x in data["attempts"][1:3])
    assert panel.verify_crosscheck(data)["checked"] == 370


@pytest.mark.parametrize(("option", "message"), [
    ({"stale": True}, "Stale or future market time"),
    ({"currency": "EUR"}, "Wrong instrument, currency or exchange time zone")])
def test_stale_and_wrong_currency(option, message):
    data = collect(**option)
    assert panel.YF not in [b["source"] for b in data["bars"]]
    assert data["attempts"][0]["reason"] == message


def test_wrong_chart_identity_leaves_gap():
    data = collect(bad_chart=True)
    check = panel.verify_crosscheck(data)
    assert check["status"] == "partial" and check["missing"] == 1
    assert data["attempts"][3]["reason"] == "Page identity mismatch"
    assert data["attempts"][-1]["status"] == "unavailable"


def test_investing_venue_and_currency():
    url = dict(panel.sources("CRH"))["Investing.com"]
    body = (f'<title>CRH</title><link rel="canonical" href="{url}"><span>NYSE</span><span>USD</span>'
            '<table><tr><td>Dec 22, 2026</td><td>101</td><td>100</td><td>100</td><td>103</td>'
            '<td>98</td><td>1.1K</td></tr></table>')
    rows = list(panel._investing(response(body), "CRH", url, ["2026-12-22", DAY]))
    assert rows == [("2026-12-22", (100, 103, 98, 101, 1100, None))]
    with pytest.raises(ValueError):
        list(panel._investing(response(body.replace("USD", "GBP")), "CRH", url, [DAY]))


def test_conflicting_preferred_prior_preserved():
    primary = dict(date=DAY, open=99, high=102, low=98, close=100, volume=1000)
    check = panel.crosscheck([primary], {panel.YF: {DAY: dict(primary, close=100.016)}, panel.CX: {DAY: primary}})
    assert check["status"] == "conflict" and check["conflicts"] == 1
    assert check["records"][0]["source"] == panel.YF
    check = panel.crosscheck([primary], {panel.YF: {DAY: dict(primary, close=100.015)}})
    assert check["conflicts"] == 0 and check["status"] == "partial"


@pytest.mark.parametrize("bad", ["symbol", "duplicate", "receipt", "date", "count", "source", "peer", "close"])
def test_replay_must_match(bad):
    data = collect()
    saved = data["history_crosscheck"]
    if bad == "symbol":
        data["symbol"] = "MSFT"
    if bad == "duplicate":
        saved["records"].append(saved["records"][0])
    if bad == "receipt":
        data["attempts"][0]["fetched_at"] = "2026-12-23T22:00:00Z"
    if bad == "date":
        data["day"] = "2026-12-22"
    if bad == "count":
        saved["checked"] = 1
    if bad == "source":
        saved["records"][0]["source"] = panel.SA
    if bad == "peer":
        saved["records"][0]["row"]["date"] = DAY
    if bad == "close":
        saved["records"][0]["row"]["close"] += .02
    with pytest.raises(ValueError):
        panel.verify_crosscheck(data)
