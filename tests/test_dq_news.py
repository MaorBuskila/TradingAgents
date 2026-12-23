"""Hermetic public feed adapters, recency, source families and direct labels."""
import json
from datetime import datetime, timedelta, timezone
from email.utils import format_datetime
from html import escape

import pytest

from tradingagents.dataflows import dq_news as dq

END = datetime(2025, 6, 30, 20, tzinfo=timezone.utc)
AT = END - timedelta(hours=1)


def encode(data):
    return json.dumps(data).encode()


def article(title, publisher, url, at=AT):
    return dict(title=title, publisher=publisher, link=url, providerPublishTime=int(at.timestamp()))


def headline(title, publisher, url, at=AT):
    return (f"<item><title>{escape(title)} - {escape(publisher)}</title>"
            f"<link>{escape(url)}</link><source>{escape(publisher)}</source>"
            f"<pubDate>{format_datetime(at)}</pubDate></item>")


def post(n, user=None, *, label="Bullish", at=AT, symbols=("NVDA",)):
    uid = n if user is None else user
    return dict(id=n, created_at=at.isoformat(), user=dict(username=f"u{uid}", id=uid),
                body=f"$NVDA personal sample {n}", symbols=[dict(symbol=s) for s in symbols],
                entities=dict(sentiment=dict(basic=label)))


def transport(news=(), rss=(), posts=(), mastodon=(), hn=()):
    def get(url):
        if "google.com" in url:
            return ("<rss><channel>" + "".join(rss) + "</channel></rss>").encode()
        if "yahoo.com" in url:
            return encode({"news": news})
        if "api.stocktwits.com" in url:
            assert url.endswith("?max=100")
            return encode({"messages": posts})
        if "stocktwits.com/symbol" in url:
            page = dict(messages=[post(100), post(101, at=END+timedelta(minutes=1))])
            payload = dict(props=dict(pageProps=dict(publicPopularFeed=dict(page=page))))
            return b'<script id="__NEXT_DATA__">' + encode(payload) + b"</script>"
        if "mastodon" in url:
            return encode(mastodon)
        if "algolia" in url:
            return encode({"hits": hn})
        raise AssertionError(url)
    return get


def sample(**kwargs):
    return dq.collect("NVDA", END, fetch=transport(**kwargs))


def test_syndication_and_aliases_do_not_add_votes():
    text = "Nvidia enters a new market with a special design"
    x = sample(news=[article(text, "Reuters", "https://a.test/release?utm_source=x"),
                     article("NVDA opens a new lab", "Unknown", "https://c.test/item")],
               rss=[headline(text, "Yahoo Finance", "https://b.test/copy"),
                    headline("NVDA syndicated", "Other", "https://a.test/release")])
    assert len(x["news"]["items"]) == 2
    assert x["news"]["duplicates"] == 2 and x["news"]["independent_sources"] == 1
    assert x["news"]["status"] == "partial"
    assert x["social"]["sentiment"]["score"] is None
    assert dq.family("MarketWatch") == dq.family("Barron's")
    assert dq.family("Yahoo Finance") == dq.family("Yahoo Finance UK")
    assert dq.family("Motley Fool") == dq.family("The Motley Fool")


def test_near_copy_retains_distinct_numbers_and_direction():
    text = "Nvidia opens a new production line for data center chips with 10 suppliers"
    x = sample(news=[article(t, "CNBC", f"https://a.test/{i}")
                     for i, t in enumerate((text, text+" today", text.replace("10", "5"),
                                            text+" up", text+" down"))])
    assert x["news"]["duplicates"] == 1 and len(x["news"]["items"]) == 4


def test_recency_and_unrelated_articles():
    x = sample(news=[article("NVDA current", "CNBC", "https://a.test/x", END),
                     article("NVDA next", "CNBC", "https://a.test/y", END+timedelta(seconds=1)),
                     article("NVDA old", "CNBC", "https://a.test/z", END-timedelta(days=8)),
                     article("NVDAA stock", "CNBC", "https://a.test/w"),
                     article("NVDA wrong", "CNBC", "file:///tmp/a")],
               rss=[headline("Nvidia release", "Reuters", "https://b.test/1")])
    assert x["news"]["status"] == "verified"
    assert x["news"]["items"][0]["age_hours"] == 0
    assert x["news"]["sources"][1]["rejected"] == dict(
        off_topic=1, stale=1, invalid=1, after_cutoff=1)
    assert x["status"] == "partial" and x["point_in_time_verified"] is False


def test_no_proxy_for_social_and_no_aggregate_below_threshold():
    posts = [post(i) for i in range(1, 5)] + [
        post(5, user=1), post(6, symbols=["MSFT", "NVDA"]),
        post(7, at=END-timedelta(hours=25)), post(8, label=None),
        dict(post(9), user=dict(username="publisher", id=9, official=True)),
        dict(post(10), body="$NVDA personal sample 3 https://copy.test/1"),
        post(11, at=END+timedelta(seconds=2))]
    x = sample(posts=posts)
    mood = x["social"]["sentiment"]
    assert mood["sample_size"] == 4 and mood["score"] is None
    assert x["social"]["duplicates"] == 1
    assert x["social"]["status"] == "partial" and mood["status"] == "blocked"
    assert "personal sample" not in json.dumps(x)


def test_explicit_labels_only_one_per_author_latest():
    posts = [post(i) for i in range(1, 6)] + [post(7, user=1, label="Bearish", at=END)]
    x = sample(posts=posts)
    mood = x["social"]["sentiment"]
    assert mood["score"] == .6 and mood["sample_size"] == len(mood["vote_ids"]) == 5
    assert mood["status"] == "partial"
    assert mood["bullish"] == 4 and mood["bearish"] == 1
    assert "social:labels_single_platform" in x["issues"]


def test_same_post_contradiction_blocks_estimate():
    posts = [post(i) for i in range(1, 7)] + [post(1, label="Bearish")]
    x = sample(posts=posts)
    assert x["status"] == "conflict" and x["social"]["sentiment"]["score"] is None


def test_posts_reposts_and_later_edits():
    toot = dict(account=dict(acct="sample"), content="<b>#NVDA</b> review", visibility="public",
                created_at=AT.isoformat(), url="https://mastodon.test/post")
    comment = dict(comment_text="NVDA technical comments", author="reader",
                   objectID="999", created_at=AT.isoformat())
    x = sample(mastodon=[toot, dict(toot, reblog={"id": "1"}), dict(toot, visibility="private"),
                         dict(toot, account=dict(acct="a", bot=True))],
               hn=[comment, dict(comment, updated_at=(END+timedelta(seconds=1)).isoformat())])
    assert len(x["social"]["items"]) == 2 and x["social"]["independent_sources"] == 2
    assert x["social"]["sentiment"]["sample_size"] == 0


def test_all_blocked_and_no_retries():
    attempts = []

    def denied(url):
        attempts.append(url)
        raise ValueError("http_403")

    result = dq.collect("NVDA", END, fetch=denied)
    assert result["status"] == "blocked"
    assert len(set(attempts)) == len(attempts) == 5
    assert all(src["issues"] == ["http_403"] for src in result["social"]["sources"])


@pytest.mark.parametrize("s,t,d", [("NVDA", "2025-06-30", 7), ("A A", END, 7),
                                   ("AAPL", END, 0), ("ABC", END, True),
                                   ("NVDA", END, 31), ("NVDA", "2999-01-01T00:00:00Z", 7)])
def test_bad_parameters(s,t,d):
    with pytest.raises(ValueError):
        dq.collect(s, t, days=d, fetch=transport())


def test_capture_replay_and_reject_mismatched_metadata(monkeypatch):
    snap = dq.capture("NVDA", END, fetch=transport(posts=[post(1)]))
    monkeypatch.setattr(dq, "_request", lambda u: pytest.fail("Network during replay"))
    out = dq.collect("NVDA", END, snapshot=snap)
    assert dq.collect("NVDA", END, snapshot=json.loads(json.dumps(snap))) == out
    with pytest.raises(ValueError):
        dq.collect("NVDA", END, fetch=transport(), snapshot=snap)
    with pytest.raises(ValueError):
        dq.collect("AAPL", END, snapshot=snap)
    row = snap["feeds"]["stocktwits"]["items"][0]
    row["published_at"] = (END+timedelta(seconds=1)).isoformat()
    with pytest.raises(ValueError):
        dq.collect("NVDA", END, snapshot=snap)

