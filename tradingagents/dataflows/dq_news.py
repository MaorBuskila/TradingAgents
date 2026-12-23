"""Opt-in public news and direct-post coverage. No broker, agent, log or site writes."""
from collections import Counter
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta, timezone
from difflib import SequenceMatcher
from email.utils import parsedate_to_datetime
from hashlib import sha256
from html import unescape
import json
import re
from urllib.parse import parse_qsl, urlencode, urlsplit, urlunsplit
from xml.etree import ElementTree as ET

import requests

UTC = timezone.utc
ALIASES = {"NVDA": "Nvidia", "AAPL": "Apple", "MSFT": "Microsoft"}
NEWS = ("google_news", "yahoo")
SOCIAL = ("stocktwits", "mastodon", "hackernews")
LIMIT = 2_500_000
MIN_AUTHORS = 5
FAMILIES = {
    "reuters": "reuters", "associatedpress": "ap", "apnews": "ap",
    "yahoo": "yahoo", "bloomberg": "bloomberg", "businesswire": "businesswire",
    "prnewswire": "prnewswire", "globenewswire": "globenewswire",
    "marketwatch": "dowjones", "barrons": "dowjones", "wsj": "dowjones",
    "wallstreetjournal": "dowjones", "dowjones": "dowjones",
    "investorsbusinessdaily": "dowjones", "internationalbusinesstimes": "ibt",
    "motleyfool": "fool", "foolcom": "fool", "cnbc": "cnbc",
    "zacks": "zacks", "tipranks": "tipranks", "benzinga": "benzinga",
    "mtnewswires": "mtnewswires", "thestreet": "thestreet",
}


def _time(value):
    if type(value) in (int, float):
        return datetime.fromtimestamp(value, UTC)
    if isinstance(value, str):
        value = datetime.fromisoformat(value.replace("Z", "+00:00"))
    if not isinstance(value, datetime) or value.utcoffset() is None:
        raise ValueError("A zoned publication or cutoff timestamp is required")
    return value.astimezone(UTC)


def _iso(value):
    return _time(value).isoformat().replace("+00:00", "Z")


def _params(symbol, as_of, days):
    if not isinstance(symbol, str) or not re.fullmatch(r"[A-Z]{1,5}", symbol):
        raise ValueError("Use a single uppercase US ticker")
    if type(days) is not int or not 1 <= days <= 30:
        raise ValueError("Expected a 1-30 day lookback")
    end = _time(as_of)
    if end > datetime.now(UTC):
        raise ValueError("Future cutoff")
    return end - timedelta(days=days), end


def _clean(value):
    return " ".join(unescape(re.sub("<[^>]*>", " ", str(value or ""))).split())


def _short(title):
    words = title.split()
    return " ".join(words[:20]) + ("…" if len(words) > 20 else "")


def _words(value):
    return " ".join(re.findall(r"[^\W_]+", value.casefold()))


def _hash(value):
    return sha256(value.encode()).hexdigest()


def _url(value):
    parsed = urlsplit(value)
    if (parsed.scheme not in ("http", "https") or not parsed.hostname
            or parsed.username is not None or parsed.password is not None):
        raise ValueError("Invalid source link")
    params = [(k, v) for k, v in parse_qsl(parsed.query)
              if not k.lower().startswith(("utm_", "guccounter", "gclid", "fbclid"))]
    return urlunsplit((parsed.scheme, parsed.netloc.lower(), parsed.path.rstrip("/"),
                       urlencode(sorted(params)), ""))


def family(name):
    key = _words(name).replace(" ", "")
    if key in ("", "na", "unknown", "google", "googlenews"):
        return "unknown"
    for token, owner in FAMILIES.items():
        if token in key:
            return owner
    return re.sub(r"(?:com|net|org)$", "", key.removeprefix("the")) or "unknown"


def _request(url):
    with requests.get(url, headers={"User-Agent": "TradingAgents-Research/0.2.4 (public data validation)"},
                      stream=True, timeout=(10, 15), allow_redirects=False) as response:
        if response.status_code != 200:
            raise ValueError("http_" + str(response.status_code))
        body = bytearray()
        for chunk in response.iter_content(65536):
            body.extend(chunk)
            if len(body) > LIMIT:
                raise ValueError("response_too_large")
        return bytes(body)


def _endpoints(s, start, end):
    company = ALIASES.get(s, s)
    query = f'"{company}" stock after:{(start-timedelta(days=1)).date()} before:{(end+timedelta(days=1)).date()}'
    return {
        "google_news": "https://news.google.com/rss/search?" + urlencode(
            dict(q=query, hl="en-US", gl="US", ceid="US:en")),
        "yahoo": "https://query1.finance.yahoo.com/v1/finance/search?" + urlencode(
            dict(q=s, newsCount=50, quotesCount=0)),
        "stocktwits": f"https://api.stocktwits.com/api/2/streams/symbol/{s}.json",
        "mastodon": f"https://mastodon.social/api/v1/timelines/tag/{s.lower()}?limit=40",
        "hackernews": "https://hn.algolia.com/api/v1/search_by_date?" + urlencode(dict(
            query=s, tags="comment", hitsPerPage=50,
            numericFilters=f"created_at_i>={int(start.timestamp())},created_at_i<={int(end.timestamp())}")),
    }


def _cursor(body, start, end):
    # A public popular post gives us a dated pagination boundary. It gets no vote.
    match = re.search(rb'<script id="__NEXT_DATA__"[^>]*>(.*?)</script>', body, flags=re.S)
    if not match:
        raise ValueError("missing_public_feed")
    page = json.loads(match[1])["props"]["pageProps"]["publicPopularFeed"]["page"]
    dated = [(_time(p["created_at"]), int(p["id"])) for p in page["messages"]]
    return max(((t, k) for t, k in dated if start <= t <= end and k > 0), default=None)


def _entries(name, body):
    if name == "google_news":
        if re.search(b"<!DOCTYPE|<!ENTITY", body, re.I):
            raise ValueError("invalid_xml")
        feed = ET.fromstring(body).find("channel")
        if feed is None:
            raise ValueError("missing_channel")
        return list(feed.findall("item"))
    data = json.loads(body)
    key = {"yahoo": "news", "stocktwits": "messages", "hackernews": "hits"}.get(name)
    posts = data[key] if key else data
    if not isinstance(posts, list):
        raise ValueError("missing_feed")
    return posts


def _headline(source, entry):
    if source == "google_news":
        publisher = _clean(entry.findtext("source")) or "Unknown"
        title = _clean(entry.findtext("title")).removesuffix(" - " + publisher)
        url = entry.findtext("link")
        when = parsedate_to_datetime(entry.findtext("pubDate"))
    else:
        title, url = _clean(entry["title"]), entry["link"]
        publisher = _clean(entry.get("publisher")) or "Unknown"
        when = entry["providerPublishTime"]
    if not title:
        raise ValueError("empty_headline")
    return dict(title=title, url=_url(url), published_at=_iso(when), publisher=publisher,
                source=source, family=family(publisher))


def _direct(name, post, symbol):
    stance = None
    if name == "stocktwits":
        user, text = post["user"], _clean(post["body"])
        if user.get("official") or post.get("reshare") or post.get("reshared_message"):
            return None
        tags = {t["symbol"] for t in post["symbols"]}
        if symbol not in tags:
            return None
        label = ((post.get("entities") or {}).get("sentiment") or {}).get("basic")
        if tags == {symbol} and label in ("Bullish", "Bearish"):
            stance = label.lower()
        author = str(user["id"])
        if not re.fullmatch(r"[A-Za-z0-9_]+", user["username"]):
            return None
        url = f"https://stocktwits.com/{user['username']}/message/{int(post['id'])}"
    elif name == "mastodon":
        acct = post["account"]
        if (post.get("reblog") or post.get("visibility") != "public"
                or acct.get("bot") or post.get("sensitive")):
            return None
        text, author, url = _clean(post["content"]), acct.get("acct"), post["url"]
    else:
        text, author = _clean(post["comment_text"]), post["author"]
        url = f"https://news.ycombinator.com/item?id={int(post['objectID'])}"
    if not author or author in ("None", "[deleted]") or not text:
        return None
    # Never use an NLP guess, an article, or the aggregate symbol mood as a direct vote.
    return dict(title=f"{symbol} · {name} · public post", publisher=name, family=name,
                url=_url(url), published_at=_iso(post["created_at"]), source=name,
                author_id=_hash(name + ":" + author.casefold())[:20], stance=stance,
                content_id=_hash(_words(re.sub(r"https?://\S+", "", text))),
                _text=text, _edit=post.get("edited_at") or post.get("updated_at"))


def _feed(name, url, symbol, start, end, fetch):
    record = dict(source=name, url=url, status="blocked", rejected={}, issues=[])
    items, rejected = [], Counter()
    try:
        if name == "stocktwits" and datetime.now(UTC) - end > timedelta(minutes=15):
            public = f"https://stocktwits.com/symbol/{symbol}"
            record["anchor_url"] = public
            page = fetch(public)
            record["anchor_sha256"] = sha256(page).hexdigest()
            boundary = _cursor(page, start, end)
            if boundary:
                stamp, num = boundary
                record["anchor_at"] = _iso(stamp)
                record["url"] = url = url + f"?max={num}"
            else:
                record["issues"].append("no_dated_anchor")
        body = fetch(url)
        record["sha256"] = sha256(body).hexdigest()
        entries = _entries(name, body)
        record["received"] = len(entries)
        relevant = re.compile(rf"\b(?:{symbol}|{ALIASES.get(symbol,symbol)})\b", re.I)
        for entry in entries:
            try:
                item = _headline(name, entry) if name in NEWS else _direct(name, entry, symbol)
                if not item:
                    rejected["not_direct"] += 1
                    continue
                text = item.pop("_text", item["title"])
                if not relevant.search(text):
                    rejected["off_topic"] += 1
                    continue
                when = _time(item["published_at"])
                edit = item.pop("_edit", None)
                if when > end or (edit and _time(edit) > end):
                    rejected["after_cutoff"] += 1
                elif when < start:
                    rejected["stale"] += 1
                else:
                    if edit:
                        item["modified_at"] = _iso(edit)
                    item["title"] = _short(item["title"])
                    items.append(item)
            except (ValueError, TypeError, KeyError, OverflowError, OSError, AttributeError):
                rejected["invalid"] += 1
        record["status"] = "ok" if items else "empty"
    except Exception as exc:
        issue = str(exc) if re.fullmatch(r"http_\d{3}|response_too_large", str(exc)) else type(exc).__name__
        record["issues"].append(issue)
    record.update(retrieved_at=_iso(datetime.now(UTC)), accepted=len(items),
                  rejected=dict(rejected))
    return dict(record=record, items=items)


def capture(symbol, as_of, *, days=7, fetch=None):
    """Freeze concise in-window metadata. An optional transport maps URL to bytes."""
    start, end = _params(symbol, as_of, days)
    urls = _endpoints(symbol, start, end)
    with ThreadPoolExecutor(max_workers=5) as pool:
        def pull(name):
            return _feed(name, urls[name], symbol, start, end, fetch or _request)
        feeds = dict(zip(urls, pool.map(pull, urls)))
    return dict(symbol=symbol, as_of=_iso(end), days=days, feeds=feeds)


def _same(a, b):
    if a["url"] == b["url"]:
        return True
    if "content_id" in a:
        return a["content_id"] == b["content_id"]
    x, y = _words(a["title"]), _words(b["title"])
    if x == y:
        return True
    nums = lambda t: re.findall(r"\b\d+\b", t)
    if min(len(x.split()), len(y.split())) < 6 or nums(x) != nums(y):
        return False
    left, right = set(x.split()), set(y.split())
    directional = {"up", "down", "not", "no", "cut", "raise", "sell", "buy", "rise", "fall",
                   "low", "high", "gain", "loss", "downgrade", "upgrade", "beats", "misses"}
    if directional & (left ^ right):
        return False
    return (len(left & right)/len(left | right) >= .85
            or SequenceMatcher(None, x, y, autojunk=False).ratio() >= .93)


def _sentiment(items):
    # A person gets one vote, the latest explicit single-stock stance in the past day.
    votes = {}
    for p in items:
        if (p["source"] == "stocktwits" and p["stance"] in ("bullish", "bearish")
                and p["age_hours"] <= 24):
            votes.setdefault(p["author_id"], p)
    n = len(votes)
    bulls = sum(p["stance"] == "bullish" for p in votes.values())
    return dict(status="partial" if n >= MIN_AUTHORS else "blocked",
                score=round((2*bulls-n)/n, 4) if n >= MIN_AUTHORS else None,
                sample_size=n, bullish=bulls, bearish=n-bulls,
                min_authors=MIN_AUTHORS, window_hours=24, method="explicit_single_ticker_latest_per_author",
                scope="stocktwits_sample", vote_ids=[p["id"] for p in votes.values()])


def _section(packets, names, start, end):
    sources, issues, items = [], [], []
    social = names == SOCIAL
    for name in names:
        packet = packets[name]
        source = packet["record"]
        if (source["source"] != name or source["accepted"] != len(packet["items"])
                or bool(packet["items"]) != (source["status"] == "ok")):
            raise ValueError("Inconsistent feed receipt")
        sources.append(source)
        if source["status"] != "ok":
            issues.append(name + ":" + source["status"])
        for row in packet["items"]:
            when = _time(row["published_at"])
            if row["family"] != (name if social else family(row["publisher"])):
                raise ValueError("Source family mismatch")
            if (social and (not row["author_id"] or row["stance"] not in (None, "bullish", "bearish")
                            or row["stance"] and name != "stocktwits")):
                raise ValueError("Unsupported direct label")
            if (row["source"] != name or _url(row["url"]) != row["url"]
                    or not start <= when <= min(end, _time(source["retrieved_at"]))) or (
                    row.get("modified_at") and _time(row["modified_at"]) > end):
                raise ValueError("Unmatched window or source")
            age = (end-when).total_seconds()/3600
            items.append(dict(row, id=_hash(row["url"])[:20], age_hours=age, copies=[]))
    # Preserve the earliest publication on syndication. One copy has one vote at most.
    clusters = []
    labels = {}
    for row in sorted(items, key=lambda p: _time(p["published_at"])):
        if social and row["stance"]:
            labels.setdefault(row["url"], set()).add(row["stance"])
        matches = [i for i, group in enumerate(clusters) if any(_same(a, row) for a in group)]
        if not matches:
            clusters.append([row])
            continue
        first = clusters[matches[0]]
        first.append(row)
        for i in reversed(matches[1:]):
            first.extend(clusters.pop(i))
    conflict = any(len(x) > 1 for x in labels.values())
    unique = []
    for group in clusters:
        main = group[0]
        if social and len({p["stance"] for p in group if p["stance"]}) > 1:
            main["stance"] = None
        main["copies"] = [{k: r[k] for k in ("source", "family", "url", "published_at")}
                          for r in group[1:]]
        unique.append(main)
    unique.sort(key=lambda p: _time(p["published_at"]), reverse=True)
    families = sorted({p["family"] for p in unique if p["family"] != "unknown"})
    fresh = {p["family"] for p in unique if p["family"] != "unknown" and p["age_hours"] <= 48}
    result = dict(items=unique, sources=sources, independent_sources=len(families),
                  families=families, duplicates=len(items)-len(unique), issues=issues,
                  fresh_families_48h=len(fresh), independence_basis=(
                      "platform_proxy" if social else "publisher_family_proxy"),
                  newest_at=unique[0]["published_at"] if unique else None,
                  oldest_at=unique[-1]["published_at"] if unique else None)
    if not unique:
        issues.append("no_usable_items")
    if len(fresh) < 2:
        issues.append("insufficient_recent_families")
    if social:
        result["sentiment"] = _sentiment(unique)
        if conflict:
            issues.append("contradictory_post_label")
            result["sentiment"].update(status="conflict", score=None)
        elif result["sentiment"]["score"] is None:
            issues.append("insufficient_direct_labels")
        else:
            issues.append("labels_single_platform")
    if not social and len({p["source"] for p in unique}) < 2:
        issues.append("single_feed_after_dedup")
    result["status"] = "conflict" if conflict else (
        "blocked" if not unique else "partial" if issues else "verified")
    for p in unique:
        p["age_hours"] = round(p["age_hours"], 5)
    return result


def collect(symbol, as_of, *, days=7, fetch=None, snapshot=None):
    """Collect public material or replay the normalized output of capture()."""
    start, end = _params(symbol, as_of, days)
    if snapshot is None:
        snapshot = capture(symbol, as_of, days=days, fetch=fetch)
    elif fetch is not None:
        raise ValueError("Do not mix a frozen snapshot and a live transport")
    if (snapshot["symbol"], snapshot["as_of"], snapshot["days"]) != (symbol, _iso(end), days):
        raise ValueError("Mismatched symbol or cutoff")
    sections = {k: _section(snapshot["feeds"], names, start, end)
                for k, names in (("news", NEWS), ("social", SOCIAL))}
    issues = [k + ":" + reason for k, sec in sections.items() for reason in sec["issues"]]
    statuses = {sec["status"] for sec in sections.values()}
    if any(_time(p["record"]["retrieved_at"]) > end for p in snapshot["feeds"].values()):
        issues.append("retrieved_after_cutoff")
    status = "conflict" if "conflict" in statuses else (
        "blocked" if statuses == {"blocked"} else "partial" if issues else "verified")
    return dict(symbol=symbol, as_of=_iso(end), start=_iso(start), days=days,
                point_in_time_verified=False, status=status, issues=issues, **sections)
