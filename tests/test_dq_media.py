"""Offline source identity, cutoff and independent native votes."""
from datetime import datetime, timedelta, timezone
from email.utils import format_datetime
import json

import pytest

from tradingagents.dataflows import dq_media as m

END = datetime(2025, 6, 30, 20, tzinfo=timezone.utc)
AT = END - timedelta(hours=1)


def payload(data):
    return json.dumps(data).encode()


def item(publisher, title, url, stamp=AT):
    return (f"<item><title>{title}</title><source>{publisher}</source>"
            f"<link>{url}</link><pubDate>{format_datetime(stamp)}</pubDate></item>")


def idea(n, direction=1):
    return dict(symbol=dict(type="stock", full_name="NASDAQ:NVDA", short_name="NVDA", direction=direction),
                is_visible=True, is_public=True, user={"id": n}, name=f"Opinion {n}",
                chart_url=f"https://www.tradingview.com/chart/NVDA/{n}/", created_at=AT.isoformat())


def page(ideas):
    def card(v):
        badge = {1: "Long", 2: "Short"}.get(v["symbol"]["direction"], "")
        return f'<article><a href="{v["chart_url"]}"></a><span>{badge}</span></article>'
    items = {"page": {"data": {"ideas": {"data": {"items": ideas}}}}}
    return ("".join(map(card, ideas)) + '<script type="application/prs.init-data+json">'
            + json.dumps(items) + "</script>").encode()


def post(n):
    return dict(symbols=[dict(symbol="NVDA")], user=dict(id=n, username=f"account{n}"),
                created_at=AT.isoformat(), body=f"$NVDA sample {n}", id=n,
                entities=dict(sentiment=dict(basic="Bearish")))


def feed(url):
    if "stocktwits.com/symbol" in url:
        state = dict(props=dict(pageProps=dict(publicPopularFeed=dict(page=dict(messages=[post(99)])))))
        return b'<script id="__NEXT_DATA__">' + payload(state) + b"</script>"
    if "api.stocktwits.com" in url:
        return payload({"messages": [post(n) for n in range(1, 11)]})
    if "tradingview.com" in url:
        return page([idea(n) for n in range(1, 6)])
    if "google.com/" in url:
        news = item("Press", "US inflation", "https://example.org/inflation")
        news += item("Journal", "Nvidia plans", "https://example.org/other")
        news += item("Wire", "US GDP", "https://example.org/future", END + timedelta(seconds=1))
    elif "federa" in url:
        news = item("", "Capital rules", "https://www.federalreserve.gov/news")
        news += item("", "Duplicated link", "https://www.federalreserve.gov/news?utm_source=test")
        news += item("", "Off site", "https://example.com/news")
    elif "bls.gov" in url:
        news = item("", "Major indicators", "https://www.bls.gov/bls", END - timedelta(days=8))
    elif "yahoo.com" in url:
        return payload({"news": []})
    elif "mastodon" in url:
        return payload([])
    elif "algolia.com" in url:
        return payload({"hits": []})
    else:
        raise AssertionError(url)
    return ("<rss><channel>" + news + "</channel></rss>").encode()


def test_native_sources_equal_weight_and_cutoff_no_replay_network(monkeypatch):
    frozen = m.capture("NVDA", END, fetch=feed)
    monkeypatch.setattr(m.q, "_request", lambda *_: pytest.fail("network"))
    result = m.collect("NVDA", END, snapshot=frozen)
    assert result == m.collect("NVDA", END, snapshot=frozen)
    assert len(result["macro"]["items"]) == 2 and result["macro"]["duplicates"] == 1
    assert result["macro"]["official_items"] == 1
    assert result["news"]["items"][0]["title"] == "Nvidia plans"
    assert result["social"]["sentiment"]["score"] == -1
    b = result["social"]["breadth"]
    assert b["sample_size"] == 15 and b["eligible_platforms"] == 2
    assert b["score"] == 0 and b["status"] == "partial"
    assert "account1" not in json.dumps(b)
    assert result["point_in_time_verified"] is False


def test_macro_shared_without_retrieval_and_reject_mixing():
    macro = m.capture_macro(END, fetch=feed)
    def fetch(url):
        assert all(x not in url for x in ("bls.gov", "federalreserve.gov", "US+GDP"))
        return feed(url)
    frozen = m.capture("NVDA", END, fetch=fetch, macro=macro)
    assert frozen["macro"] == macro
    with pytest.raises(ValueError):
        m.collect("NVDA", END, snapshot=frozen, fetch=feed)
    with pytest.raises(ValueError):
        m.collect("NVDA", END-timedelta(days=1), snapshot=frozen)
    macro["feeds"]["federal_reserve"]["items"][0]["url"] = "https://example.com"
    with pytest.raises(ValueError):
        m.collect("NVDA", END, snapshot=frozen)


def test_direction_requires_matching_native_badge_and_visible_stock():
    assert m._tv((idea(1), {"Short"}), "NVDA")["stance"] is None
    assert m._tv((idea(1, 2), {"Short"}), "NVDA")["stance"] == "bearish"
    assert m._tv((idea(1, 0), {"Long"}), "NVDA")["stance"] is None
    assert m._tv((dict(idea(1), is_education=True), {"Long"}), "NVDA") is None
    assert m._tv((dict(idea(1), is_public=False), {"Long"}), "NVDA") is None
    assert m._tv((idea(1), {"Long"}), "MSFT") is None


def test_duplicate_authors_and_posts_never_fill_minimum():
    def duplicate(url):
        if "tradingview" not in url:
            return feed(url)
        ideas = [idea(n) for n in range(1, 6)]
        ideas[1]["name"] = ideas[0]["name"]
        ideas[-1]["user"] = ideas[-2]["user"]
        return page(ideas)
    social = m.collect("NVDA", END, fetch=duplicate)["social"]
    assert social["breadth"]["score"] is None
    assert social["breadth"]["by_platform"]["tradingview"]["labelled_authors"] == 3
    assert social["duplicates"] == 1


def test_unknown_labels_and_future_edits_never_vote():
    rows = [idea(1, 0), dict(idea(2), updated_at=(END+timedelta(seconds=1)).isoformat())]
    p = m._read("tradingview", "example", AT-timedelta(days=1), END, lambda _: page(rows), "NVDA")
    assert len(p["items"]) == 1 and p["items"][0]["stance"] is None
    p["items"][0]["stance"] = "bullish"
    with pytest.raises(ValueError):
        m._tv_items(p, AT, END, "NVDA")


def test_vote_ties_fail_closed_and_earlier_votes_cannot_override():
    items = m.collect("NVDA", END, fetch=feed)["social"]["items"]
    target = next(x for x in items if x["source"] == "stocktwits")
    previous = dict(target, published_at=(AT-timedelta(minutes=5)).isoformat(), stance="bullish")
    assert m.breadth([previous, *items], END)["score"] == 0
    conflict = m.breadth([dict(target, stance="bullish"), *items], END)
    assert conflict["status"] == "conflict" and conflict["score"] is None
    assert m.breadth(items, END+timedelta(days=1))["sample_size"] == 0


def test_blocked_network_withholds_scores_and_flags_gaps():
    def failed(_):
        raise ValueError("http_503")
    review = m.collect("NVDA", END, fetch=failed)
    assert review["macro"]["status"] == "blocked"
    assert review["social"]["breadth"]["score"] is None
    assert review["status"] == "blocked"


@pytest.mark.parametrize("symbol,headline,ok", [
    ("V", "US student visa applications", False), ("V", "Visa stock price", True),
    ("MA", "MA State report", False), ("MA", "Mastercard expands", True),
    ("GE", "GE", False), ("GE", "NYSE:GE shares", True),
    ("GE", "NASDAQ:GE shares", False), ("CAT", "CAT photo", False),
    ("CAT", "$CAT earnings", True), ("CRH", "CRH shares update", True)])
def test_name_guards(symbol, headline, ok):
    assert m._related(headline, symbol, False) is ok
