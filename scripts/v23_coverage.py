"""Offline coverage study over the pinned v22.9.5 archive. No HTTP or promotion.

Each session is independent. Publication-time filters cannot establish that a
later capture was available at close. Never use this study for an as-of trade.
"""
import argparse
from collections import Counter
from copy import deepcopy
from datetime import date, timedelta
from functools import lru_cache
import json
from pathlib import Path
import re
from urllib.parse import urlsplit

from lxml import html

from scripts import v23_annual as annual
from scripts.v23_annual import require
from tradingagents.dataflows import dq_media as media, dq_news as news, dq_sec as sec
from tradingagents.dataflows.dq_inputs import GROUPS, annual_statement

SESSIONS = ("2026-12-21", "2026-12-22", "2026-12-23")
DIRECTIONAL = ("stocktwits", "tradingview")


def read(root, hashes, path):
    return json.loads(annual.checked(root, hashes, path))


def ibm_partial(root, hashes, cik, cutoff):
    """Issuer-specific, accession-bound CompanyFacts with no debt inference."""
    prefix = "evidence/sec/raw/IBM-"
    raw = read(root, hashes, prefix + "submissions.json")
    report, previous = sec._annual_filings(raw, "IBM", cik, cutoff)
    require((cik, report["accession"]) == ("0000051143", "0000051143-26-000010"), "Unreviewed IBM filing")
    start, end = sec._fiscal_year(report, previous, cik, cutoff)
    age = (cutoff.astimezone(sec._NY).date() - date.fromisoformat(end)).days
    require(0 <= age <= sec._ANNUAL_AGE_LIMIT, "Stale IBM report")
    document = annual.checked(root, hashes, prefix + report["accession"] + ".htm")
    annual.previous.signed_period(html.fromstring(document), report, "IBM")
    annual.checked(root, hashes, prefix + "companyfacts.json")
    reader = sec._Reader("IBM", root / "evidence/sec", None)
    issues = []
    facts = sec._company_facts(reader, cik, issues)
    values = sec._load(reader, report, facts, issues)
    require(issues == ["Inline filing unavailable or unsupported for " + report["accession"]],
            "Unexpected inline coverage")
    fields = {}
    for key, tag in {"cash": sec._CASH, "net_income": "NetIncomeLoss",
                     "revenue": "Revenues", "eps": "EarningsPerShareDiluted",
                     "operating_cash_flow": "NetCashProvidedByUsedInOperatingActivities",
                     "capex": "PaymentsToAcquirePropertyPlantAndEquipment"}.items():
        since = None if key == "cash" else start
        item = values[tag, since]
        require(item["source"] == "SEC CompanyFacts" and item["unit"] == sec._unit(tag)
                and item["period_end"] == end, "Invalid IBM provenance")
        fields[key] = sec._field([item], item["value"], "SEC CompanyFacts only, no inline crosscheck", since)
    # Short-term borrowings may overlap current maturities. No fabricated total.
    return fields, report


def statement_view(fields, scoped, report, origin, cutoff):
    """Separate the three tool results from supplementary non-equivalent facts."""
    require(sec._time(report["published_at"]) <= cutoff and report["form"] == "10-K",
            "Annual report outside cutoff")
    for field in [*fields.values(), *scoped.values()]:
        require(field["value"] is not None and field["period_end"] == report["report_date"]
                and field["accession"] == report["accession"] and field["sources"]
                and sec._time(field["published_at"]) <= cutoff
                and all(v["cik"] == report["cik"] and v["accession"] == report["accession"]
                        and sec._time(v["published_at"]) <= cutoff for v in field["sources"]),
                "Mixed issuer, filing or time")
    summaries = annual.summarize(fields, scoped)
    tools = {}
    for method in GROUPS:
        result = annual_statement(method, fields)
        result["supplemental"] = {k: v for k, v in scoped.items() if v["section"] == method}
        result["missing_core"] = summaries[method]["missing_core"]
        tools[method] = result
    complete = all(s["comparable"] for s in summaries.values())
    require(complete == (origin in {"original", "amendment_review", "reconciliation"}),
            "Core coverage mismatch")
    return dict(origin=origin, filing=report, comparable=complete, tools=tools,
                three_sections=all(s["has_evidence"] for s in summaries.values()))


def statements(root, hashes):
    cutoff = sec._time(annual.CUTOFF)
    overlay = annual.study(root)
    updates = read(root, hashes, "results/amendments/supplement-final.json")["symbols"]
    views = {}
    for symbol in media.NAMES:
        path = f"results/annual50/{symbol}/{SESSIONS[-1]}/inputs.json"
        bundle = read(root, hashes, path)
        cik = bundle["sec"]["cik"]
        if symbol == "XOM":
            link = updates[symbol]
            require(link["successor"]["cik"] == cik != link["predecessor"]["cik"]
                    and link["inherited_annual_facts"] is False, "Unresolved successor")
            views[symbol] = dict(origin="successor_blocked", comparable=False,
                                 three_sections=False, tools={}, explanation=overlay["rows"][symbol]["issue"])
            continue
        scoped = {}
        if symbol == "IBM":
            fields, report = ibm_partial(root, hashes, cik, cutoff)
            origin = "companyfacts_only"
        elif symbol in overlay["rows"]:
            record = overlay["rows"][symbol]
            fields, scoped, report = record["fields"], record["scoped_fields"], record["filing"]
            origin = "reconciliation" if record["comparable_core"] else "scoped"
        else:
            amended = symbol in overlay["previous_additions"]
            packet = updates[symbol]["annual"] if amended else bundle["annual_sec"]
            fields = sec.annual_fields(packet, symbol, cik, cutoff)
            report = packet["filing"]
            origin = "amendment_review" if amended else "original"
        require(report["cik"] == cik, "Wrong entity")
        views[symbol] = statement_view(fields, scoped, report, origin, cutoff)
    return views


@lru_cache(maxsize=64)
def _mention(symbol):
    name = media.NAMES[symbol]
    named = re.escape(name).replace("'", "['’]")
    return re.compile(rf"(?<!\w)(?:\$|{media.EXCHANGES[symbol]}\s*:\s*){symbol}\b|\b{named}\b", re.I)


def relevant(title, symbol):
    """Require an issuer name or an explicit cashtag/exchange for panel reuse."""
    if not _mention(symbol).search(title) or not media._related(title, symbol, False):
        return False
    # An investment bank can be the analyst or the host, not the subject.
    if symbol in annual.previous.BANKS:
        bank = re.escape(media.NAMES[symbol])
        if re.search(rf"\b{bank}(?:['’]s)?\s+(?:analyst|conference|raises?|lowers?|adjusts?|cuts?|"
                     r"upgrades?|downgrades?|reiterates?|sees|predicts?|price target|initiates?)\b", title, re.I):
            return False
    if re.search(r"\b(?:auto-?callable|global strategic business report)\b", title, re.I):
        return False
    return True


def eligible(row, end, retrieved, hours):
    published = news._time(row["published_at"])
    edited = news._time(row.get("modified_at", row["published_at"]))
    return end - timedelta(hours=hours) <= published <= edited <= min(end, retrieved)


def canonical(row):
    # Only exact link variants and sufficiently specific syndicated titles collapse.
    url = urlsplit(news._url(row["url"]))
    host = url.hostname.removeprefix("www.")
    path = url.path.removesuffix("/amp")
    return host, url.port, path, url.query


def same_story(a, b):
    return bool(a["_links"] & b["_links"]) or news._same(a, b)


def deduplicate(items):
    """Connected components across canonical URLs and syndicated headlines."""
    groups = []
    for item in sorted(items, key=lambda i: (i["published_at"], i["url"])):
        matches = [idx for idx, group in enumerate(groups) if any(
            same_story(earlier, item) for earlier in group)]
        if not matches:
            groups.append([item])
            continue
        groups[matches[0]].append(item)
        for index in reversed(matches[1:]):
            groups[matches[0]].extend(groups.pop(index))
    return [dict(g[0], _links=set().union(*(row["_links"] for row in g))) for g in groups]


def headlines(raw, session_end, symbol):
    """Use the same session's issuer-indexed feed receipts, never a later panel."""
    original, additions = [], []
    excluded = Counter()
    for owner, row, collected in raw:
        if owner != symbol and not relevant(row["title"], symbol):
            continue
        if not eligible(row, session_end, collected, 168):
            excluded["time"] += 1
            continue
        if not media._related(row["title"], symbol, False):
            excluded["relevance"] += 1
            continue
        require(row["source"] in news.NEWS and news.family(row["publisher"]) == row["family"],
                "Wrong feed or publisher")
        target = original if owner == symbol else additions
        target.append(dict(row, archive_symbol=owner, _link=canonical(row),
                           _links={canonical(item) for item in [row, *row.get("copies", [])]}))
    # Source packets already apply news._same to all in-symbol pairs.
    # Collapse further link aliases (e.g. mobile pages) before adding peers.
    base = list({i["_link"]: i for i in sorted(
        original, key=lambda i: i["published_at"], reverse=True)}.values())
    used = list(base)
    # Add only a distinct story. A cross-listing of an existing story cannot
    # turn a one-feed result into a two-feed result.
    for extra in deduplicate(additions):
        if any(same_story(other, extra) for other in original):
            continue
        used.append(extra)
    cutoff = session_end - timedelta(hours=48)
    recent = {i["family"] for i in used if i["family"] != "unknown"
              and news._time(i["published_at"]) >= cutoff}
    feeds = {i["source"] for i in used if i["family"] != "unknown"}
    return dict(distinct=len(used), added=len(used)-len(base), rejected=dict(excluded),
                original_link_aliases=len(original)-len(base),
                fresh_families=len(recent), feeds=sorted(feeds),
                corroborated=len(feeds) >= 2 and len(recent) >= 2,
                supplements=[dict(archive_symbol=i["archive_symbol"], id=i["id"],
                                  published_at=i["published_at"], source=i["source"], family=i["family"])
                             for i in used[len(base):]])


def sentiment(items, end, symbol, conflict=False):
    """Do not infer sentiment from headlines or accept repeated author votes."""
    posts, seen = [], {}
    filtered = Counter()
    for row in sorted(items, key=lambda i: news._time(i["published_at"])):
        source = row["source"]
        if source not in DIRECTIONAL or row.get("stance") not in ("bullish", "bearish"):
            filtered["without_direction"] += 1
            continue
        if not eligible(row, end, news._time(row["_retrieved"]), 24):
            filtered["time"] += 1
            continue
        url = urlsplit(news._url(row["url"]))
        stocktwits = source == "stocktwits"
        expected = ("stocktwits.com", rf"/\w+/message/\d+") if stocktwits else (
            "www.tradingview.com", rf"/chart/{symbol}/[^/]+")
        if (url.hostname != expected[0] or not re.fullmatch(expected[1], url.path)
                or not row["title"].startswith(f"{symbol} · {source} · ")
                or row["family"] != source or not row["author_id"] or not row["content_id"]
                or (not stocktwits and {"Long": "bullish", "Short": "bearish"}.get(
                    row["native_label"]) != row["stance"])):
            raise ValueError("Unbound post")
        ids = [("content", row["content_id"]), ("url", canonical(row))]
        if any(k in seen for k in ids):
            conflict |= any(seen[k] != row["stance"] for k in ids if k in seen)
            filtered["duplicate"] += 1
        else:
            posts.append(row)
        for k in ids:
            seen[k] = row["stance"]
    counts = media.breadth(posts, end, conflict=conflict)
    require(counts["min_authors_per_platform"] == 5, "Author threshold changed")
    deficits = {name: max(0, 5-counts["by_platform"].get(name, {}).get("labelled_authors", 0))
                for name in DIRECTIONAL}
    return dict(score=counts["score"], status=counts["status"], unique_votes=counts["sample_size"],
                eligible_platforms=counts["eligible_platforms"], by_platform=counts["by_platform"],
                additional_authors_needed=deficits, repeat_votes=len(posts)-counts["sample_size"],
                filtered=dict(filtered))


def session(root, hashes, day):
    require(day in SESSIONS, "Unknown panel date")
    end = news._time(day+"T21:00:00Z")
    folder = "baseline/work28/media" if day == SESSIONS[-1] else f"evidence/media/{day}"
    raw, rows, packets = [], {}, {}
    for symbol in media.NAMES:
        packet = read(root, hashes, f"{folder}/{symbol}.json")
        require(packet["symbol"] == symbol and news._time(packet["as_of"]) == end
                and news._time(packet["start"]) == end-timedelta(days=7), "Mismatched publication window")
        packets[symbol] = packet
        for section in ("news", "social"):
            received = {s["source"]: s["retrieved_at"] for s in packet[section]["sources"]}
            for item in packet[section]["items"]:
                require(news._hash(item["url"])[:20] == item["id"], "Broken source binding")
                item["_retrieved"] = received[item["source"]]
                if section == "news":
                    raw.append((symbol, item, news._time(item["_retrieved"])))
    for symbol, packet in packets.items():
        social = packet["social"]
        votes = sentiment(social["items"], end, symbol, social["status"] == "conflict")
        revised = headlines(raw, end, symbol)
        rows[symbol] = dict(previous_news=packet["news"]["status"], news=revised,
                            previous_score=social["breadth"]["score"], sentiment=votes)
    return dict(cutoff=end.isoformat(), publication_filter_only=True, rows=rows,
                counts=dict(verified_before=sum(r["previous_news"] == "verified" for r in rows.values()),
                            two_feeds_two_recent_families=sum(r["news"]["corroborated"] for r in rows.values()),
                            symbols_with_additions=sum(r["news"]["added"] > 0 for r in rows.values()),
                            prior_two_feeds_two_recent_families=sum(
                                len({i["source"] for i in p["news"]["items"] if i["family"] != "unknown"}) >= 2
                                and p["news"]["fresh_families_48h"] >= 2 for p in packets.values()),
                            additional_symbol_story_links=sum(r["news"]["added"] for r in rows.values()),
                            scored_before=sum(r["previous_score"] is not None for r in rows.values()),
                            scored=sum(r["sentiment"]["score"] is not None for r in rows.values()),
                            unique_author_votes=sum(r["sentiment"]["unique_votes"] for r in rows.values()),
                            repeat_votes_excluded=sum(r["sentiment"]["repeat_votes"] for r in rows.values())))


def study(root):
    hashes = annual.manifest(root)
    views = statements(root, hashes)
    return dict(schema="v23.11", source_manifest=annual.MANIFEST, trading_approved=False,
                point_in_time_verified=False, annual_as_of=annual.CUTOFF, annual=views,
                annual_counts=dict(origins=dict(Counter(r["origin"] for r in views.values())),
                                   comparable=sum(r["comparable"] for r in views.values()),
                                   three_sections=sum(r["three_sections"] for r in views.values())),
                sessions={day: session(root, hashes, day) for day in SESSIONS})


class CoverageReader:
    """Read-only research companion for the graph. No activation or vendor fallback.

    Build once per private archive. Only the final session has a verified annual
    study. Never infer these fields for earlier cutoffs, even within this panel.
    """
    def __init__(self, archive):
        self.root = Path(archive)
        self.hashes = annual.manifest(self.root)
        self.result = study(self.root)

    def get(self, symbol, day):
        require(symbol in media.NAMES and day in SESSIONS, "Symbol or session outside the study")
        session_data = self.result["sessions"][day]
        record = session_data["rows"][symbol]
        packet = self.result["annual"][symbol] if day == SESSIONS[-1] else None
        folder = "baseline/work28/media" if day == SESSIONS[-1] else f"evidence/media/{day}"
        sources, matches = {}, []
        end = news._time(session_data["cutoff"])
        for link in record["news"]["supplements"]:
            owner = link["archive_symbol"]
            if owner not in sources:
                filename = f"{folder}/{owner}.json"
                source = read(self.root, self.hashes, filename)
                require(source["symbol"] == owner and news._time(source["as_of"]) == end,
                        "Unmatched news source")
                sources[owner] = {row["id"]: row for row in source["news"]["items"]}
            row = sources[owner][link["id"]]
            require(relevant(row["title"], symbol) and row["published_at"] == link["published_at"]
                    and row["family"] == link["family"] and row["source"] == link["source"],
                    "Invalid issuer link")
            matches.append(dict(link, title=row["title"], url=row["url"], publisher=row["publisher"]))
        return dict(symbol=symbol, cutoff=session_data["cutoff"], trading_approved=False,
                    retrospective_only=True, annual=deepcopy(packet), news_supplements=matches,
                    original_news_status=record["previous_news"], sentiment=deepcopy(record["sentiment"]))

    def tool(self, method, symbol, day):
        require(method in GROUPS or method == "get_news", "Unsupported coverage tool")
        row = self.get(symbol, day)
        if method == "get_news":
            return {key: val for key, val in row.items() if key != "annual"}
        packet = row["annual"]
        payload = (packet or {}).get("tools", {}).get(method)
        return dict(symbol=symbol, day=day, trading_approved=False, retrospective_only=True,
                    origin=packet["origin"] if packet else "out_of_window",
                    comparable=bool(packet and packet["comparable"]), statement=payload)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--archive", required=True, type=Path)
    parser.add_argument("--out", required=True, type=Path)
    args = parser.parse_args()
    result = study(args.archive)
    args.out.parent.mkdir(parents=True, exist_ok=True)
    with args.out.open("x", encoding="utf-8") as f:
        json.dump(result, f, indent=2, allow_nan=False)
        f.write("\n")
    print(json.dumps(dict(annual=result["annual_counts"],
                          sessions={k: v["counts"] for k, v in result["sessions"].items()})))


if __name__ == "__main__":
    main()
