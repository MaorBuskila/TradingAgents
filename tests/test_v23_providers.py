"""Isolated provider contract, calendar and failure tests. Never call the network."""
import io
import json
from datetime import datetime
from unittest.mock import Mock
from urllib.error import HTTPError
from urllib.parse import parse_qs, urlsplit

import pytest

from scripts import v23_providers as p

DAY = "2026-12-24"
NOW = datetime.fromisoformat("2026-12-25T01:16:00+00:00")
BAR = dict(o=120, l=119, h=123, c=122, v=5000, t="2026-12-24T05:00:00Z")


@pytest.fixture
def transport(monkeypatch):
    for key in ("APCA_API_KEY_ID", "APCA_API_SECRET_KEY", "MASSIVE_API_KEY"):
        monkeypatch.setenv(key, "dummy-for-unit-test")
    get = Mock(return_value={"bars": {"NVDA": [BAR]}})
    monkeypatch.setattr(p, "_get", get)
    monkeypatch.setattr(p.time, "sleep", Mock())
    return get


def grouped(**fields):
    item = dict(BAR, T="NVDA", t=1798160400000, v=654.25)
    item.update(fields)
    return {"adjusted": False, "status": "OK", "resultsCount": 2,
            "results": [item, dict(item, T="OTHER")]}


def test_sip_half_day_paginated(transport):
    transport.side_effect = [
        {"bars": {"AAPL": [BAR]}, "next_page_token": "a+b/c=="},
        {"bars": {"NVDA": [BAR]}, "next_page_token": None},
    ]
    at = datetime.fromisoformat("2026-12-24T18:15:00+00:00")
    out = p.fetch_day("alpaca", ["NVDA", "AAPL"], DAY, at)
    assert out["status"] == "ok" and out["requests"] == 2
    assert [b["symbol"] for b in out["bars"]] == ["NVDA", "AAPL"]
    for i, call in enumerate(transport.call_args_list):
        url, headers = call.args
        assert url.startswith(p.ALPACA + "?") and "dummy" not in url
        assert set(headers) == {"APCA-API-KEY-ID", "APCA-API-SECRET-KEY"}
        params = parse_qs(urlsplit(url).query)
        assert params["feed"] == ["sip"] and params["adjustment"] == ["raw"]
        assert params["symbols"] == ["NVDA,AAPL"] and params["asof"] == ["-"]
        assert params.get("page_token") == (["a+b/c=="] if i else None)
        assert params["start"] == [DAY + "T00:00:00-05:00"]
        assert params["end"] == [DAY + "T13:00:00-05:00"]
    assert out["bars"][0]["volume_scope"] == "sip_daily"
    assert "dummy" not in json.dumps(out)


def test_daylight_saving_regular_close(transport):
    transport.return_value = {"bars": {"NVDA": [dict(BAR, t="2026-06-15T04:00:00Z")]}}
    out = p.fetch_day("alpaca", ["NVDA"], "2026-06-15",
                      datetime.fromisoformat("2026-06-15T20:15:00+00:00"))
    assert out["status"] == "ok"
    assert parse_qs(urlsplit(transport.call_args.args[0]).query)["end"] == [
        "2026-06-15T16:00:00-04:00"]


def test_massive_eastern_date_fractional_volume(transport):
    transport.return_value = grouped()
    out = p.fetch_day("massive", ["NVDA", "AAPL"], DAY, NOW)
    assert out["status"] == "partial" and out["reason"] == "missing_symbols"
    assert out["requests"] == 1 and len(out["bars"]) == 1
    bar = out["bars"][0]
    assert (bar["symbol"], bar["date"], bar["source"]) == ("NVDA", DAY, "massive")
    assert bar["timestamp"] == "2026-12-25T01:00:00+00:00"
    assert bar["volume_scope"] == "massive_23h" and bar["volume"] == 654.25
    url, headers = transport.call_args.args
    assert url == p.MASSIVE + DAY + "?adjusted=false&include_otc=false"
    assert headers["Authorization"].startswith("Bearer ")


@pytest.mark.parametrize("source,day,when,reason", [
    ("alpaca", "2026-12-26", NOW, "market_closed"),
    ("alpaca", "2026-12-25", NOW, "market_closed"),
    ("alpaca", "2027-01-01", NOW, "market_closed"),
    ("alpaca", "2026-02-29", NOW, "invalid_day"),
    ("alpaca", "20261224", NOW, "invalid_day"),
    ("alpaca", DAY, NOW.replace(tzinfo=None), "invalid_clock"),
    ("alpaca", DAY, datetime.fromisoformat("2026-12-24T18:14:59+00:00"), "too_early"),
    ("alpaca", "2026-12-23", datetime.fromisoformat("2026-12-23T21:14:59+00:00"), "too_early"),
    ("massive", DAY, NOW.replace(minute=14), "too_early"),
    ("iex", DAY, NOW, "invalid_provider"),
])
def test_blocked_times(transport, source, day, when, reason):
    assert p.fetch_day(source, ["NVDA"], day, when)["reason"] == reason
    transport.assert_not_called()


@pytest.mark.parametrize("symbols", [[], ["NVDA", "NVDA"], ["nvda"], ["NVDA,MSFT"], ["../x"]])
def test_invalid_symbols(transport, symbols):
    assert p.fetch_day("alpaca", symbols, DAY, NOW)["reason"] == "invalid_symbols"
    transport.assert_not_called()


def test_missing_credentials(transport, monkeypatch):
    for name in ("APCA_API_SECRET_KEY", "MASSIVE_API_KEY"):
        monkeypatch.delenv(name)
    for provider in ("alpaca", "massive"):
        out = p.fetch_day(provider, ["NVDA"], DAY, NOW)
        assert out["status"] == "blocked" and out["reason"] == "missing_credentials"
    transport.assert_not_called()


@pytest.mark.parametrize("changes", [
    {"o": 1}, {"v": 0}, {"v": True}, {"v": float("inf")}, {"h": float("nan")},
    {"t": "2026-12-24T00:00:00"}, {"t": "2026-12-23T05:00:00Z"},
    {"t": "2026-12-24T15:00:00Z"}, {"c": "122"},
])
def test_bad_bar_invalidates_entire_batch(transport, changes):
    transport.return_value = {"bars": {"AAPL": [BAR], "NVDA": [dict(BAR, **changes)]}}
    out = p.fetch_day("alpaca", ["AAPL", "NVDA"], DAY, NOW)
    assert out["reason"] == "invalid_response" and out["bars"] == []


@pytest.mark.parametrize("data", [
    dict(grouped(), adjusted=True), grouped(t=1798074000000), grouped(t="bad"),
    dict(grouped(), resultsCount=100), dict(grouped(), status="ERROR"),
])
def test_massive_rejects_wrong_contract(transport, data):
    transport.return_value = data
    assert p.fetch_day("massive", ["NVDA"], DAY, NOW)["reason"] == "invalid_response"


@pytest.mark.parametrize("bad,reason", [
    ({"bars": {"NVDA": [BAR]}}, "duplicate_bar"),
    ({"bars": {}, "next_page_token": "loop"}, "invalid_pagination"),
    ({"bars": {"AAPL": [BAR]}}, "invalid_response"),
])
def test_inconsistent_next_page(transport, bad, reason):
    transport.side_effect = [{"bars": {"NVDA": [BAR]}, "next_page_token": "loop"}, bad]
    out = p.fetch_day("alpaca", ["NVDA"], DAY, NOW)
    assert out["reason"] == reason and out["bars"] == [] and out["requests"] == 2


@pytest.mark.parametrize("code,reason,count", [
    (403, "access_denied", 1), (302, "http_error", 1),
    (429, "rate_limited", 1), (503, "transport_unavailable", 3),
])
def test_bounded_errors_and_no_redirects(transport, code, reason, count):
    transport.side_effect = HTTPError("redact", code, "redact", {}, io.BytesIO(b"redact"))
    out = p.fetch_day("massive", ["NVDA"], DAY, NOW)
    assert out["requests"] == count and out["reason"] == reason
    assert "redact" not in json.dumps(out) and "dummy" not in json.dumps(out)
    assert p._NoRedirect().redirect_request(None, None, 302, "", {}, "https://example.org") is None


def test_retry_success(transport):
    transport.side_effect = [TimeoutError(), {"bars": {"NVDA": [BAR]}}]
    out = p.fetch_day("alpaca", ["NVDA"], DAY, NOW)
    assert out["status"] == "ok" and out["requests"] == 2
