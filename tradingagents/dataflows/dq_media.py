"""Optional dated public media sources for the development review."""
from collections import Counter
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta
from hashlib import sha256
import json
import re
from urllib.parse import urlencode, urlsplit

from lxml import html

from . import dq_news as q

NASDAQ = set(("NVDA AAPL MSFT AMZN GOOGL META TSLA AVGO AMD INTC QCOM MU AMAT LRCX "
              "ADI TXN CSCO ADBE NFLX COST WMT SBUX PEP CTSH").split())
NAMES = dict(zip(
    ("NVDA AAPL MSFT AMZN GOOGL META TSLA AVGO AMD INTC QCOM MU AMAT LRCX ADI TXN CSCO ORCL CRM IBM "
     "ADBE NFLX COST WMT HD NKE MCD SBUX KO PEP PG JNJ PFE MRK ABBV LLY UNH JPM BAC GS V MA XOM CVX "
     "CAT GE BA DIS CRH CTSH").split(),
    ("Nvidia|Apple|Microsoft|Amazon|Alphabet|Meta Platforms|Tesla|Broadcom|Advanced Micro Devices|Intel|"
     "Qualcomm|Micron|Applied Materials|Lam Research|Analog Devices|Texas Instruments|Cisco|Oracle|"
     "Salesforce|IBM|Adobe|Netflix|Costco|Walmart|Home Depot|Nike|McDonald's|Starbucks|Coca-Cola|PepsiCo|"
     "Procter & Gamble|Johnson & Johnson|Pfizer|Merck|AbbVie|Eli Lilly|UnitedHealth|JPMorgan|Bank of America|"
     "Goldman Sachs|Visa|Mastercard|Exxon|Chevron|Caterpillar|GE Aerospace|Boeing|Disney|CRH|Cognizant").split("|"),
    strict=True))
EXCHANGES = {s: "NASDAQ" if s in NASDAQ else "NYSE" for s in NAMES}
OFFICIAL = {
    "federal_reserve": ("Federal Reserve Board", "https://www.federalreserve.gov/feeds/press_all.xml"),
    "bls": ("US Bureau of Labor Statistics", "https://www.bls.gov/feed/bls_latest.rss"),
}
TOPICS = r"\b(federal reserve|fomc|us gdp|treasury yields?|inflation|interest rates?|jobs report|fed rates?|nonfarm payrolls)\b"


def _google(query, start, end):
    window = f"after:{(start-timedelta(days=1)).date()} before:{(end+timedelta(days=1)).date()}"
    return "https://news.google.com/rss/search?" + urlencode(
        dict(q=f"{query} {window}", hl="en-US", gl="US", ceid="US:en"))


def _related(text, symbol, social):
    strong = re.search(rf"(?<!\w)(?:\$|(?:NASDAQ|NYSE)\s*:\s*){symbol}\b", text, re.I)
    if strong:
        if strong.group(0).startswith("$"):
            return True
        return strong.group(0).upper().startswith(EXCHANGES[symbol])
    if social and (len(symbol) < 3 or symbol in ("CAT", "COST", "DIS", "META", "CRM")):
        return False
    name = NAMES[symbol].casefold().replace("’", "'")
    text = text.replace("’", "'")
    if re.search(rf"\b{re.escape(name)}\b", text.casefold()):
        if symbol == "V":
            return bool(re.search(r"\b(stock|shares?|payments?|earnings|nyse|credit cards?)\b", text, re.I))
        return True
    return len(symbol) >= 3 and symbol not in ("CAT", "COST", "DIS", "META", "CRM") and bool(
        re.search(rf"\b{symbol}\b", text))


def _tv_rows(body):
    doc = html.fromstring(body)
    badges = {}
    for card in doc.xpath("//article"):
        labels = set(card.xpath(".//span/text()")) & {"Long", "Short"}
        for url in card.xpath(".//a/@href"):
            if "/chart/" in url:
                badges[url] = labels
    for script in doc.xpath('//script[@type="application/prs.init-data+json"]'):
        for value in json.loads(script.text).values():
            if isinstance(value, dict) and isinstance(value.get("data"), dict) and "ideas" in value["data"]:
                ideas = value["data"]["ideas"]["data"]["items"]
                return [(entry, badges.get(entry.get("chart_url"), set())) for entry in ideas]
    raise ValueError("missing_ideas")


def _tv(row, symbol):
    idea, badges = row
    sym = idea["symbol"]
    if (sym["full_name"] != EXCHANGES[symbol] + ":" + symbol or sym["short_name"] != symbol
            or sym["type"] != "stock" or idea["is_visible"] is not True or idea["is_public"] is not True
            or any(idea.get(key) for key in ("is_education", "is_script", "is_platinum_broker_idea"))):
        return None
    url = q._url(idea["chart_url"])
    if not url.startswith(f"https://www.tradingview.com/chart/{symbol}/"):
        return None
    uid = str(idea["user"]["id"])
    if not uid.isdigit() or int(uid) == 0:
        return None
    direction = sym.get("direction")
    label = {1: "Long", 2: "Short"}.get(direction) if type(direction) is int else None
    label = label if label and badges == {label} else None
    return dict(title=f"{symbol} · tradingview · public idea", publisher="tradingview",
                family="tradingview", source="tradingview", url=url,
                author_id=q._hash("tradingview:" + uid)[:20],
                content_id=q._hash(q._words(idea["name"])), native_label=label,
                stance={"Long": "bullish", "Short": "bearish"}.get(label),
                published_at=q._iso(idea["created_at"]), _edit=idea.get("updated_at"))


def _read(name, url, start, end, fetch, symbol=None):
    receipt = dict(source=name, url=url, status="blocked", issues=[])
    items, rejected = [], Counter()
    try:
        body = fetch(url)
        receipt["sha256"] = sha256(body).hexdigest()
        xml = name in OFFICIAL or name == "macro_news" or name == "google_news"
        kind = "google_news" if xml else name
        rows = _tv_rows(body) if name == "tradingview" else q._entries(kind, body)
        receipt["received"] = len(rows)
        for row in rows:
            try:
                if name == "tradingview":
                    item = _tv(row, symbol)
                elif name in q.SOCIAL:
                    item = q._direct(name, row, symbol)
                else:
                    item = q._headline(kind, row)
                    item["source"] = name
                    if name in OFFICIAL:
                        org, addr = OFFICIAL[name]
                        if urlsplit(item["url"]).hostname != urlsplit(addr).hostname:
                            raise ValueError("foreign_item")
                        item.update(publisher=org, family=q.family(org))
                if item is None:
                    rejected["not_direct"] += 1
                    continue
                text = item.pop("_text", item["title"])
                if ((name == "macro_news" and not re.search(TOPICS, text, re.I))
                        or (symbol and name != "tradingview" and not _related(text, symbol, name in q.SOCIAL))
                        or (name == "federal_reserve" and "enforcement action" in text.lower())):
                    rejected["off_topic"] += 1
                    continue
                when, edited = q._time(item["published_at"]), item.pop("_edit", None)
                if when > end or (edited and q._time(edited) > end):
                    rejected["after_cutoff"] += 1
                elif when < start:
                    rejected["stale"] += 1
                else:
                    if edited:
                        item["modified_at"] = q._iso(edited)
                    item["title"] = q._short(item["title"])
                    items.append(item)
            except (ValueError, TypeError, KeyError, AttributeError, OSError, OverflowError):
                rejected["invalid"] += 1
        receipt["status"] = "ok" if items else "empty"
    except Exception as exc:
        receipt["issues"].append(str(exc) if re.fullmatch(r"http_\d{3}", str(exc)) else type(exc).__name__)
    receipt.update(accepted=len(items), rejected=dict(rejected), retrieved_at=q._iso(datetime.now(q.UTC)))
    return dict(record=receipt, items=items)


def capture_macro(as_of, *, days=7, fetch=None):
    start, end = q._params("US", as_of, days)
    urls = {k: v[1] for k, v in OFFICIAL.items()}
    urls["macro_news"] = _google('("Federal Reserve" OR "US GDP" OR "Treasury yields" OR "US inflation")', start, end)
    with ThreadPoolExecutor(max_workers=3) as pool:
        def pull(name):
            return _read(name, urls[name], start, end, fetch or q._request)
        return dict(as_of=q._iso(end), days=days, feeds=dict(zip(urls, pool.map(pull, urls))))


def capture(symbol, as_of, *, days=7, fetch=None, macro=None):
    start, end = q._params(symbol, as_of, days)
    if symbol not in NAMES:
        raise ValueError("Missing issuer or exchange mapping")
    macro = macro if macro is not None else capture_macro(end, days=days, fetch=fetch)
    urls = q._endpoints(symbol, start, end)
    urls["google_news"] = _google(f'"{NAMES[symbol]}" stock', start, end)
    urls["tradingview"] = f"https://www.tradingview.com/symbols/{EXCHANGES[symbol]}-{symbol}/ideas/?sort=recent"
    with ThreadPoolExecutor(max_workers=4) as pool:
        def pull(name):
            if name == "stocktwits":
                return q._feed(name, urls[name], symbol, start, end, fetch or q._request)
            return _read(name, urls[name], start, end, fetch or q._request, symbol)
        feeds = dict(zip(urls, pool.map(pull, urls)))
    return dict(symbol=symbol, as_of=q._iso(end), days=days, feeds=feeds, macro=macro)


def _tv_items(packet, start, end, symbol):
    record = packet["record"]
    if (record["source"] != "tradingview" or record["accepted"] != len(packet["items"])
            or bool(packet["items"]) != (record["status"] == "ok")):
        raise ValueError("Invalid public ideas receipt")
    result, seen = [], {}
    for item in packet["items"]:
        at = q._time(item["published_at"])
        label = item["native_label"]
        if (not start <= at <= min(end, q._time(record["retrieved_at"]))
                or (item.get("modified_at") and q._time(item["modified_at"]) > end)
                or item["family"] != "tradingview" or item["source"] != "tradingview"
                or not item["author_id"] or not item["content_id"]
                or item["url"] != q._url(item["url"])
                or not q._url(item["url"]).startswith(f"https://www.tradingview.com/chart/{symbol}/")
                or label not in (None, "Long", "Short")
                or item["stance"] != {"Long": "bullish", "Short": "bearish"}.get(label)):
            raise ValueError("Inconsistent direction, symbol or cutoff")
        url = item["url"]
        if url in seen and seen[url] != label:
            raise ValueError("Contradictory label on same idea")
        seen[url] = label
        result.append(dict(item, id=q._hash(url)[:20], age_hours=(end-at).total_seconds()/3600, copies=[]))
    return result


def breadth(items, as_of, *, conflict=False):
    """Direct labels only. Equal platform weights with separate denominators."""
    cutoff = q._time(as_of)
    platforms, votes = {}, {}
    for item in sorted(items, key=lambda x: q._time(x["published_at"]), reverse=True):
        name, author = item["source"], item["author_id"]
        age = cutoff - q._time(item["published_at"])
        if not timedelta(0) <= age <= timedelta(hours=24):
            continue
        platforms.setdefault(name, set()).add(author)
        if name in ("stocktwits", "tradingview") and item["stance"] in ("bullish", "bearish"):
            prior = votes.setdefault((name, author), item)
            if (q._time(prior["published_at"]) == q._time(item["published_at"])
                    and prior["stance"] != item["stance"]):
                conflict = True
    stats = {}
    for name, authors in platforms.items():
        subset = [v for (n, _), v in votes.items() if n == name]
        up = sum(v["stance"] == "bullish" for v in subset)
        size = len(subset)
        eligible = not conflict and size >= q.MIN_AUTHORS
        stats[name] = dict(authors=len(authors), labelled_authors=size, bullish=up, bearish=size-up,
                           score=round(2*up/size-1, 5) if eligible else None)
    scores = [s["score"] for s in stats.values() if s["score"] is not None]
    score = round(sum(scores)/len(scores), 4) if len(scores) >= 2 else None
    return dict(status="conflict" if conflict else ("partial" if score is not None else "blocked"),
                score=score, sample_size=len(votes), platforms=len(stats), window_hours=24,
                labelled_platforms=sum(bool(s["labelled_authors"]) for s in stats.values()),
                eligible_platforms=len(scores), min_authors_per_platform=q.MIN_AUTHORS,
                method="equal_platform_means_latest_native_label_per_account",
                by_platform=stats, vote_ids=[v["id"] for v in votes.values()])


def collect(symbol, as_of, *, days=7, fetch=None, macro=None, snapshot=None):
    """Capture once or replay normalized metadata with no network access."""
    start, end = q._params(symbol, as_of, days)
    if snapshot is None:
        snapshot = capture(symbol, end, days=days, fetch=fetch, macro=macro)
    elif fetch is not None or macro is not None:
        raise ValueError("Cannot mix replay and fresh data")
    shared = snapshot["macro"]
    if shared["days"] != days or q._time(shared["as_of"]) != end:
        raise ValueError("Mismatched macro window")
    if symbol not in NAMES:
        raise ValueError("Missing issuer or exchange mapping")
    for name, (_, url) in OFFICIAL.items():
        feed = shared["feeds"][name]
        if (feed["record"]["url"] != url or any(
                urlsplit(item["url"]).hostname != urlsplit(url).hostname for item in feed["items"])):
            raise ValueError("Official source mismatch")
    packet = q.collect(symbol, end, snapshot=snapshot, days=days)
    macro = q._section(shared["feeds"], (*OFFICIAL, "macro_news"), start, end)
    macro["official_items"] = sum(i["source"] in OFFICIAL for i in macro["items"])
    if not macro["official_items"]:
        macro["issues"].append("no_official_release")
        if macro["status"] == "verified":
            macro["status"] = "partial"
    packet["macro"] = macro
    packet["issues"].extend("macro:" + issue for issue in macro["issues"])
    social = packet["social"]
    tv = snapshot["feeds"]["tradingview"]
    extras = _tv_items(tv, start, end, symbol)
    social["sources"].append(tv["record"])
    unique = []
    for row in sorted([*social["items"], *extras], key=lambda i: q._time(i["published_at"])):
        other = next((a for a in unique if q._same(a, row)), None)
        if other is None:
            unique.append(row)
        else:
            social["duplicates"] += 1
            other["copies"].append({k: row[k] for k in ("source", "family", "url", "published_at")})
            if row["stance"] and other["stance"] and row["stance"] != other["stance"]:
                other["stance"] = None
                social["status"] = "conflict"
                social["issues"].append("contradictory_post_label")
    unique.reverse()
    families = sorted({i["family"] for i in unique})
    summary = breadth(unique, end, conflict=social["status"] == "conflict")
    social.update(items=unique, families=families, independent_sources=len(families), breadth=summary,
                  fresh_families_48h=len({i["family"] for i in unique if i["age_hours"] <= 48}),
                  newest_at=unique[0]["published_at"] if unique else None,
                  oldest_at=unique[-1]["published_at"] if unique else None)
    # Preserve the legacy Stocktwits-only score, and give the new breadth
    # check its own denominators and status. A sparse platform cannot pass.
    social["issues"] = [s for s in social["issues"] if s not in (
        "labels_single_platform", "insufficient_recent_families", "no_usable_items")]
    if not unique:
        social["issues"].append("no_usable_items")
    if social["fresh_families_48h"] < 2:
        social["issues"].append("insufficient_recent_families")
    if not extras:
        social["issues"].append("tradingview:" + tv["record"]["status"])
    if unique and social["status"] == "blocked":
        social["status"] = "partial"
    if summary["score"] is None:
        social["issues"].append("cross_platform_score_withheld")
    else:
        social["issues"].append("different_label_horizons")
    if summary["status"] == "conflict":
        social["status"] = "conflict"
        social["issues"].append("conflicting_native_votes")
        social["sentiment"].update(status="conflict", score=None)
    packet["issues"] = [x for x in packet["issues"] if not x.startswith("social:")]
    packet["issues"] += ["social:" + issue for issue in social["issues"]]
    if social["status"] == "conflict":
        packet["status"] = "conflict"
    elif packet["status"] != "conflict" and unique:
        packet["status"] = "partial"
    return packet
