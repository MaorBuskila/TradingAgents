"""Compare three archived market-close media snapshots through the frozen agent interface."""
import argparse
from collections import Counter
import json
from pathlib import Path

import exchange_calendars as xc

from tradingagents.dataflows import dq_media, dq_panel_market
from tradingagents.dataflows.dq_market import instant
from tradingagents.dataflows.dq_v228 import PanelInputs


def read(path):
    return json.loads(path.read_text(encoding="utf-8"))


def tool_coverage(packet, day):
    """Exercise only the frozen media tools. They need no price state or provider."""
    graph = PanelInputs.__new__(PanelInputs)
    graph.media, graph.day, graph.symbol = packet, day, packet["symbol"]
    graph.cutoff = instant(packet["as_of"])
    news = graph.tool("get_news", graph.symbol, packet["start"][:10], day)
    macro = graph.tool("get_global_news", day, 7, 15)
    news = {} if news.startswith("Unavailable") else json.loads(news)
    macro = {} if macro.startswith("Unavailable") else json.loads(macro)
    return dict(news=bool(news.get("headlines")), social=bool(news.get("post_count")),
                macro=bool(macro.get("macro")), eligible_score=news.get("platform_labels", {}).get("score"),
                shown_headlines=len(news.get("headlines", [])), shown_macro=len(macro.get("macro", [])))


def compare(left, right):
    """Compare eligible scores and identities in the shared publication windows."""
    shared_since = max(instant(left["start"]), instant(right["start"]))
    shared_through = min(instant(left["as_of"]), instant(right["as_of"]))
    result = {}
    for key in ("news", "social", "macro"):
        first, last = ({row["id"] for row in packet[key]["items"]
                        if shared_since <= instant(row["published_at"]) <= shared_through}
                       for packet in (left, right))
        union = first | last
        result[key] = dict(shared=len(first & last), union=len(union),
                           jaccard=len(first & last) / len(union) if union else None,
                           statuses=[left[key]["status"], right[key]["status"]])
    prior, current = (packet["social"]["breadth"]["score"] for packet in (left, right))
    result["scores"] = [prior, current]
    result["score_changed"] = None if prior is None or current is None else prior != current
    result["sign_flip"] = None if prior is None or current is None else prior * current < 0
    return result


def study(archives, symbols):
    if len(archives) != 3 or not symbols or len(symbols) != len(set(symbols)):
        raise ValueError("Require three archives and a unique symbol panel")
    counts, days, rows, transitions, prior = {}, [], {}, {}, None
    cal = xc.get_calendar("XNYS")
    for archive in archives:
        packets = {}
        for symbol in symbols:
            expected = read(archive / f"{symbol}.json")
            snapshot = read(archive / f"{symbol}.snapshot.json")
            packet = dq_media.collect(symbol, expected["as_of"], snapshot=snapshot)
            if packet != expected:
                raise ValueError(f"Replayed media differs for {symbol} in {archive}")
            packets[symbol] = packet
        cutoffs = {instant(packet["as_of"]) for packet in packets.values()}
        if len(cutoffs) != 1:
            raise ValueError("Snapshot panel has mixed cutoffs")
        cutoff, = cutoffs
        day = cutoff.date().isoformat()
        if cutoff != cal.session_close(day) or (days and cal.session_offset(days[-1], 1).date().isoformat() != day):
            raise ValueError("Snapshots must cover three consecutive regular session closes")
        days.append(day)
        outcomes = {symbol: tool_coverage(packet, day) for symbol, packet in packets.items()}
        if any(outcomes[symbol]["eligible_score"] != packet["social"]["breadth"]["score"]
               for symbol, packet in packets.items()):
            raise ValueError("Agent score differs from replayed breadth")
        rows[day] = {symbol: dict(
            statuses={k: packet[k]["status"] for k in ("news", "social", "macro")},
            counts={k: len(packet[k]["items"]) for k in ("news", "social", "macro")},
            score=packet["social"]["breadth"]["score"], accounts=packet["social"]["breadth"]["by_platform"],
            tool=outcomes[symbol]) for symbol, packet in packets.items()}
        counts[day] = dict(verified_news=sum(p["news"]["status"] == "verified" for p in packets.values()),
                           scored_social=sum(p["social"]["breadth"]["score"] is not None for p in packets.values()),
                           tool_coverage=dict(Counter(k for outcome in outcomes.values() for k in ("news", "social", "macro")
                                                      if outcome[k])),
                           symbol_item_exposures={k: sum(len(p[k]["items"]) for p in packets.values())
                                                  for k in ("news", "social", "macro")},
                           distinct_ids={k: len({item["id"] for p in packets.values() for item in p[k]["items"]})
                                         for k in ("news", "social", "macro")})
        if prior is not None:
            items = {symbol: compare(prior[symbol], packets[symbol]) for symbol in symbols}
            for panel in (prior, packets):
                macros = {frozenset(row["id"] for row in packet["macro"]["items"]) for packet in panel.values()}
                if len(macros) != 1:
                    raise ValueError("Expected one common macro snapshot per session")
            common_macro = next(iter(items.values()))["macro"]
            transitions[f"{days[-2]} to {day}"] = dict(
                comparable_scores=sum(row["score_changed"] is not None for row in items.values()),
                sign_flips=sum(row["sign_flip"] is True for row in items.values()),
                changed_scores=sum(row["score_changed"] is True for row in items.values()),
                pooled_symbol_overlap={k: dict(shared=sum(row[k]["shared"] for row in items.values()),
                                               union=sum(row[k]["union"] for row in items.values()))
                                       for k in ("news", "social")},
                common_macro_overlap=common_macro,
                rows=items)
        prior = packets
    return dict(sessions=days, symbols=len(symbols), point_in_time_verified=False, min_platforms=2,
                min_authors_per_platform=dq_media.q.MIN_AUTHORS, score_window_hours=24,
                counts=counts, rows=rows, transitions=transitions)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--archives", nargs=3, type=Path, required=True)
    parser.add_argument("--out", type=Path, required=True)
    args = parser.parse_args()
    result = study(args.archives, dq_panel_market.SYMBOLS)
    with args.out.open("x", encoding="utf-8") as handle:
        json.dump(result, handle, indent=2, allow_nan=False)
        handle.write("\n")
    print(f"Replayed {result['symbols']} symbols across {len(result['sessions'])} session closes.")


if __name__ == "__main__":
    main()
