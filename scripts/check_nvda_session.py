"""Preflight for the isolated Dec 2026 NVDA campaign. No site or graph writes."""
import argparse
import json
from datetime import date, datetime, timedelta
from pathlib import Path
from zoneinfo import ZoneInfo

NY = ZoneInfo("America/New_York")
# Nasdaq US equity holidays within the bounded snapshot/campaign window.
CLOSED = set("""
2025-07-04 2025-09-01 2025-11-27 2025-12-25
2026-01-01 2026-01-19 2026-02-16 2026-04-03 2026-05-25
2026-06-19 2026-07-03 2026-09-07 2026-11-26 2026-12-25
""".split())
START, SNAPSHOT, LAST = "2025-07-02", "2026-12-18", "2026-12-31"


def dates(start, end):
    if not START <= start <= end <= LAST:
        raise ValueError("Outside verified Nasdaq calendar")
    day, final = date.fromisoformat(start), date.fromisoformat(end)
    out = []
    while day <= final:
        if day.weekday() < 5 and day.isoformat() not in CLOSED:
            out.append(day.isoformat())
        day += timedelta(days=1)
    return out


def stamp(text):
    instant = datetime.fromisoformat(text.replace("Z", "+00:00"))
    if instant.tzinfo is None:
        raise ValueError("Time zone required")
    return instant.astimezone(NY)


def check(data, history, target, now):
    if not SNAPSHOT < target <= LAST:
        raise ValueError("Outside live window")
    packet = data["packet"]
    if (packet["symbol"], packet["expected"]) != ("NVDA", target):
        raise ValueError("Wrong symbol or target session")
    fresh = dates(SNAPSHOT, target)[1:]
    if not fresh or fresh[-1] != target or fresh != data["sessions"]:
        raise ValueError("Missing, extraneous or unordered live sessions")
    if [row["date"] for row in history] != dates(START, SNAPSHOT):
        raise ValueError("Missing, extraneous or unordered snapshot sessions")
    cutoff = stamp(packet["asOf"])
    collected = stamp(data["collection"]["finishedAt"])
    local = now.astimezone(NY)
    if any(t.date().isoformat() != target for t in (cutoff, collected, local)):
        raise ValueError("Stale or cross-day inputs")
    # Retain the existing adapter's 16:00 floor even after the 13:00 early close.
    if cutoff.hour < 16 or not cutoff <= collected <= local:
        raise ValueError("Pre-close or inconsistent clock")
    if local - cutoff > timedelta(minutes=30):
        raise ValueError("Refresh collection before starting a new graph")
    return dict(target=target, sessions=fresh, snapshot_rows=len(history),
                total_rows=len(history)+len(fresh), packet_time=packet["asOf"],
                checked_at=local.isoformat(), early_close=target == "2026-12-24")


if __name__ == "__main__":
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument("target", help="Scheduled close in New York (YYYY-MM-DD)")
    args = cli.parse_args()
    result = check(json.loads(Path("live.json").read_text()),
                   json.loads(Path("snapshot.json").read_text()), args.target, datetime.now(NY))
    with Path("preflight.json").open("x") as handle:
        json.dump(result, handle, indent=2)
    print(json.dumps(result))
