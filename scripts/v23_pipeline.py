"""Private US daily-price research pilot. Never issues a trading decision.

The SQLite ledger stores immutable, content-addressed observations and snapshots.
Each snapshot uses only the bars actually returned in that collection. Older
observations remain available for corrections analysis, never silent fallback.
"""
from collections import Counter
from contextlib import contextmanager
from datetime import datetime, timedelta, timezone
from decimal import Decimal
from hashlib import sha256
from itertools import combinations
import json
import math
from pathlib import Path
import sqlite3
from zoneinfo import ZoneInfo

NY = ZoneInfo("America/New_York")
IL = ZoneInfo("Asia/Jerusalem")
UTC = timezone.utc
# Frozen NYSE calendar, including the next-session check for the final close.
# https://www.nyse.com/trade/hours-calendars
DAYS = ("2026-12-24", "2026-12-28", "2026-12-29", "2026-12-30", "2026-12-31",
        "2027-01-04", "2027-01-05", "2027-01-06", "2027-01-07", "2027-01-08")
NEXT = dict(zip(DAYS, (*DAYS[1:], "2027-01-11")))
PHASES = ("early", "late", "next")
PROVIDERS = ("alpaca", "massive")
ARCHIVED = ("Stock Analysis", "Yahoo Finance", "ChartExchange", "Investing.com")
ARCHIVE_SHA = "f9cbdf70770d10e0e598d402fa3cc53c52aedf40a75b4c4dbd4bc29aace72e12"
OHLC = ("open", "high", "low", "close")
TOLERANCE = Decimal("0.015")
SYMBOLS = tuple(json.loads(Path(__file__).with_name("v23_universe.json").read_text()))


def _json(value):
    return json.dumps(value, sort_keys=True, separators=(",", ":"), allow_nan=False)


def _id(value):
    return sha256(_json(value).encode()).hexdigest()


if _id(SYMBOLS) != "93d01539691c736d2694b8b358e53b4495c427555b3e09a657bc89fcf594a24f":
    raise ValueError("Changed pilot universe requires a separate study")


def instant(value):
    if isinstance(value, str):
        value = datetime.fromisoformat(value)
    if not isinstance(value, datetime) or value.utcoffset() is None:
        raise ValueError("Expected a timestamp with UTC offset")
    return value.astimezone(UTC)


def _at(day, clock, zone=NY):
    return datetime.fromisoformat(f"{day}T{clock}").replace(tzinfo=zone)


def window(day, phase):
    """Half-open collection windows. The morning SLA is checked separately."""
    if day not in DAYS or phase not in PHASES:
        raise ValueError("Outside the frozen US pilot calendar")
    closing = _at(day, "13:00" if day == DAYS[0] else "16:00")
    late = _at(day, "20:15")
    following = _at(NEXT[day], "00:00")
    return {
        "early": (closing + timedelta(minutes=30), late),
        "late": (late, _at(day, "00:00") + timedelta(days=1)),
        "next": (following, following + timedelta(days=1)),
    }[phase]


def morning(day):
    return _at(day, "05:00", IL) + timedelta(days=1)


def validate_bar(bar, source, day, symbols, cutoff, phase):
    """Reject mixed windows, malformed prices and out-of-scope evidence."""
    if not isinstance(bar, dict):
        raise ValueError("Malformed observation")
    required = dict(source=source, date=day, basis="raw", session="regular", currency="USD")
    if (any(bar.get(k) != v for k, v in required.items()) or
            bar.get("family", source) != source or bar.get("symbol") not in symbols):
        raise ValueError("Mismatched listing, provider, day or price basis")
    for k in OHLC:
        v = bar.get(k)
        if type(v) not in (float, int) or not math.isfinite(v) or v <= 0:
            raise ValueError("Invalid OHLC")
    if (bar["low"] > min(bar["open"], bar["close"]) or
            bar["high"] < max(bar["open"], bar["close"]) or
            type(bar.get("volume")) not in (int, float) or
            not math.isfinite(bar["volume"]) or bar["volume"] <= 0):
        raise ValueError("Impossible range or missing volume")
    when = instant(bar.get("fetched_at"))
    if phase == "archive":
        start = _at(day, "16:00")
    else:
        start, end = window(day, phase)
        if when >= end:
            raise ValueError("Observation outside collection window")
    if when < start or when > instant(cutoff):
        raise ValueError("Observation outside as-of bounds")
    # Whitelist data fields: arbitrary provider payloads must never be persisted.
    result = {k: bar[k] for k in (*required, "symbol", *OHLC, "volume")}
    result["fetched_at"] = when.isoformat()
    result["volume_scope"] = bar.get("volume_scope", "unspecified")
    if result["volume_scope"] not in ("unspecified", "sip_daily", "massive_23h", "massive_daily"):
        raise ValueError("Unknown volume definition")
    if "timestamp" in bar:
        reference = instant(bar["timestamp"])
        if reference > when or reference.astimezone(NY).date().isoformat() != day:
            raise ValueError("Bar reference outside session date")
        result["timestamp"] = reference.isoformat()
    if phase != "archive" and result["volume_scope"] != (
            "sip_daily" if source == "alpaca" else "massive_23h"):
        raise ValueError("Provider volume definition mismatch")
    return result


def compare(bars, primary):
    """Strict, pairwise test across distinct publishers. No majority voting."""
    feeds = {b["source"]: b for b in bars}
    if len(feeds) != len(bars):
        raise ValueError("Duplicate source")
    issues = []
    for left, right in combinations(bars, 2):
        fields = [k for k in OHLC
                  if abs(Decimal(str(left[k])) - Decimal(str(right[k]))) > TOLERANCE]
        if fields:
            issues.append({"sources": [left["source"], right["source"]], "fields": fields})
    if not bars:
        status = "missing"
    elif issues:
        status = "conflict"
    elif len(feeds) < 2 or primary not in feeds:
        status = "unconfirmed"
    else:
        status = "matched"
    return {"status": status, "issues": issues, "primary": feeds.get(primary),
            "observations": bars, "volume_disagreement": len({b["volume"] for b in bars}) > 1,
            "volume_scope_differs": len({b["volume_scope"] for b in bars}) > 1}


@contextmanager
def _ledger(path, mode):
    con = sqlite3.connect(path, timeout=10)
    try:
        con.execute("BEGIN IMMEDIATE")
        con.execute("CREATE TABLE IF NOT EXISTS pilot (identity TEXT PRIMARY KEY)")
        identity = _id([mode, "v23.1", SYMBOLS, DAYS, str(TOLERANCE)])
        existing = con.execute("SELECT identity FROM pilot").fetchall()
        if existing and existing != [(identity,)]:
            raise ValueError("Different ledger required for each study and mode")
        if not existing:
            if con.execute("SELECT count(*) FROM sqlite_master WHERE type='table'").fetchone()[0] != 1:
                raise ValueError("Use a dedicated database")
            con.execute("INSERT INTO pilot VALUES (?)", (identity,))
        con.execute("""CREATE TABLE IF NOT EXISTS observations (
            id TEXT PRIMARY KEY, day TEXT, symbol TEXT, source TEXT, phase TEXT,
            fetched TEXT, payload TEXT, UNIQUE(day,symbol,source,fetched))""")
        con.execute("""CREATE TABLE IF NOT EXISTS snapshots (
            id TEXT PRIMARY KEY, day TEXT, phase TEXT, cutoff TEXT, payload TEXT)""")
        for table in ("pilot", "observations", "snapshots"):
            for operation in ("UPDATE", "DELETE"):
                con.execute(f"""CREATE TRIGGER IF NOT EXISTS block_{table}_{operation}
                   BEFORE {operation} ON {table} BEGIN SELECT RAISE(ABORT,'immutable'); END""")
        yield con
        con.commit()
    finally:
        con.close()


def _record(con, bar, phase):
    key = _id(bar)
    params = (bar["date"], bar["symbol"], bar["source"], bar["fetched_at"])
    prev = con.execute("""SELECT id,payload FROM observations WHERE day=? AND symbol=?
        AND source=? AND fetched<? ORDER BY fetched DESC LIMIT 1""", params).fetchone()
    con.execute("""INSERT INTO observations VALUES (?,?,?,?,?,?,?)
        ON CONFLICT(id) DO NOTHING""", (key, *params[:3], phase, params[3], _json(bar)))
    prior = json.loads(prev[1]) if prev else {}
    changes = [k for k in (*OHLC, "volume", "volume_scope") if prev and prior[k] != bar[k]]
    return {**bar, "observation_id": key, "previous_id": prev[0] if prev else None,
            "changed_fields": changes}


def save_snapshot(path, day, phase, cutoff, responses, legacy=None):
    """Atomic write. Call only after a complete collection attempt."""
    cutoff = instant(cutoff)
    archive = phase == "archive"
    mode = "archive" if archive else "live"
    providers = ARCHIVED if archive else PROVIDERS
    if archive:
        if day != "2026-12-23" or not legacy or set(legacy) != set(SYMBOLS):
            raise ValueError("Wrong archive")
    else:
        start, end = window(day, phase)
        if not start <= cutoff < end or legacy is not None:
            raise ValueError("Attempt outside collection window")
        if phase == "early":
            providers = PROVIDERS[:1]
    if set(responses) != set(providers):
        raise ValueError("Missing or unknown source attempt")
    attempts = {}
    by_symbol = {s: [] for s in SYMBOLS}
    for source in providers:
        resp = responses[source]
        state, bars, calls = resp.get("status"), resp.get("bars"), resp.get("requests")
        if (resp.get("provider") != source or resp.get("day") != day or
                state not in ("ok", "partial", "blocked", "error") or not isinstance(bars, list) or
                type(calls) is not int or calls < 0 or (bars and state not in ("ok", "partial")) or
                (bars and not archive and not calls) or (state == "ok" and len(bars) != len(SYMBOLS))):
            raise ValueError("Invalid provider response")
        reason = resp.get("reason", "")
        if reason not in ("", "missing_credentials", "authorization_required", "access_denied",
                          "rate_limited", "missing_symbols", "invalid_response", "transport_unavailable",
                          "http_error", "duplicate_bar", "invalid_pagination", "too_early"):
            reason = "provider_error"
        attempts[source] = {"status": state, "requests": calls, "received": len(bars), "reason": reason}
        for b in bars:
            bar = validate_bar(b, source, day, SYMBOLS, cutoff, phase)
            by_symbol[bar["symbol"]].append(bar)

    with _ledger(path, mode) as con:
        rows = {}
        for symbol, inputs in by_symbol.items():
            bars = [_record(con, b, phase) for b in inputs]
            row = compare(bars, providers[0])
            row["legacy"] = legacy[symbol] if archive else None
            rows[symbol] = row
        counts = dict(Counter(row["status"] for row in rows.values()))
        counts.update(slots=len(rows), observations=sum(map(len, by_symbol.values())),
                      third_source=sum(len(v) > 2 for v in by_symbol.values()),
                      volume_disagreements=sum(r["volume_disagreement"] for r in rows.values()),
                      changed_observations=sum(bool(b["changed_fields"]) for r in rows.values()
                                               for b in r["observations"]))
        if archive:
            counts.update(legacy_conflict=sum(v["status"] == "conflict" for v in legacy.values()),
                          legacy_atr=sum("atr_distance" in v["changes"] for v in legacy.values()))
        packet = dict(day=day, phase=phase, mode=mode, cutoff=cutoff.isoformat(), rows=rows,
                      counts=counts, attempts=attempts, trading_approved=False, tolerance_usd="0.015",
                      archive_sha256=ARCHIVE_SHA if archive else None)
        sid = _id(packet)
        con.execute("INSERT INTO snapshots VALUES (?,?,?,?,?) ON CONFLICT(id) DO NOTHING",
                    (sid, day, phase, packet["cutoff"], _json(packet)))
    return {"snapshot_id": sid, **packet}


def _verify(snapshot_id, payload):
    packet = json.loads(payload)
    if _id(packet) != snapshot_id:
        raise ValueError("Snapshot integrity check failed")
    return packet


def read_snapshot(path, snapshot_id):
    """All consumers must pin the same explicit snapshot, never read 'latest'."""
    con = sqlite3.connect(Path(path).resolve().as_uri() + "?mode=ro", uri=True)
    try:
        result = con.execute("SELECT payload FROM snapshots WHERE id=?", (snapshot_id,)).fetchone()
        if not result:
            raise KeyError("Unknown snapshot")
        packet = _verify(snapshot_id, result[0])
        return {"snapshot_id": snapshot_id, **packet}
    finally:
        con.close()


def progress(path):
    """One slot per issuer/close, even across corrections and repeated runs."""
    by_morning, observed, attempted, matched, last = set(), set(), set(), set(), {}
    with _ledger(path, "live") as con:
        for sid, saved, cutoff in con.execute("SELECT id,payload,cutoff FROM snapshots ORDER BY cutoff,id"):
            packet = _verify(sid, saved)
            if packet["mode"] != "live" or packet["cutoff"] != cutoff:
                raise ValueError("Wrong mode or timestamp")
            if not any(v["requests"] for v in packet["attempts"].values()):
                continue
            day = packet["day"]
            for symbol, row in packet["rows"].items():
                slot = (day, symbol)
                attempted.add(slot)
                if row["primary"]:
                    observed.add(slot)
                    if instant(packet["cutoff"]) <= morning(day):
                        by_morning.add(slot)
                if row["status"] == "matched":
                    matched.add(slot)
                last[slot] = row["status"]
    return {"days": list(DAYS), "slots": len(SYMBOLS)*len(DAYS), "attempted": len(attempted),
            "primary_seen": len(observed), "primary_by_morning": len(by_morning),
            "proposed_target": 495, "ever_matched": len(matched), "last_states": dict(Counter(last.values())),
            "trading_approved": False, "morning": "05:00 Asia/Jerusalem next calendar day"}


def replay(path, archive):
    data = Path(archive).read_bytes()
    if sha256(data).hexdigest() != ARCHIVE_SHA:
        raise ValueError("Archive digest differs from v22.9.5")
    package = json.loads(data)
    rows, day = package["rows"], package["day"]
    legacy = {s: {"status": r["status"], "changes": r["changes"]} for s, r in rows.items()}
    responses = {}
    for source in ARCHIVED:
        bars = [b for r in rows.values() for b in r["bars"] if b["source"] == source]
        responses[source] = dict(provider=source, day=day, bars=bars, requests=0,
                                 status="ok" if len(bars) == len(SYMBOLS) else "partial")
    cutoff = max(instant(b["fetched_at"]) for r in rows.values() for b in r["bars"])
    return save_snapshot(path, day, "archive", cutoff, responses, legacy)
