"""No network, credentials or privileged market data required."""
from datetime import timedelta
import json
import sqlite3
from unittest.mock import Mock

import pytest

from scripts import v23_pipeline as p, v23_pilot as cli, v23_providers as provider

DAY = p.DAYS[0]
NOW = p.instant("2026-12-25T01:16:00+00:00")


def bar(source, at=NOW, **changes):
    return {**dict(open=10, high=12, low=8, close=11, volume=5000, source=source,
                   volume_scope="sip_daily" if source == "alpaca" else "massive_23h",
                   symbol="NVDA", date=DAY, fetched_at=at.isoformat(), session="regular",
                   basis="raw", currency="USD"), **changes}


def response(source, bars):
    return dict(day=DAY, provider=source, status="partial", bars=bars, requests=1)


def batch(at=NOW, close=11):
    return {s: response(s, [bar(s, at, close=close)]) for s in p.PROVIDERS}


def test_windows():
    assert len(p.DAYS) == len(set(p.DAYS)) == 10
    assert p.window(DAY, "early")[0] == p.instant("2026-12-24T18:30:00Z")
    assert p.window("2026-12-28", "early")[0].hour == 16
    assert p.window(DAY, "late")[0] == p.instant("2026-12-25T01:15:00Z")
    assert p.window(DAY, "next")[0].date().isoformat() == "2026-12-28"
    assert p.window("2026-12-31", "next")[0].date().isoformat() == "2027-01-04"
    assert p.window(p.DAYS[-1], "next")[0].date().isoformat() == "2027-01-11"
    for holiday in ("2026-12-25", "2026-12-26", "2027-01-01", "2027-01-11"):
        with pytest.raises(ValueError):
            p.window(holiday, "early")
    with pytest.raises(ValueError):
        p.instant("2026-12-24T19:30:00")


@pytest.mark.parametrize("change", [
    {"low": 11}, {"high": 9}, {"open": 0}, {"volume": False}, {"close": float("nan")},
    {"volume": float("inf")}, {"currency": "ILS"}, {"date": "2026-12-23"},
    {"symbol": "BAD"}, {"source": "massive"}, {"family": "massive"},
    {"session": "extended"}, {"basis": "split"}, {"timestamp": "2026-12-23T22:00:00Z"},
    {"fetched_at": "2026-12-25T01:16:01Z"}, {"volume_scope": "unknown"},
])
def test_bad_observations(change, tmp_path):
    reqs = batch()
    reqs["alpaca"]["bars"][0].update(change)
    with pytest.raises(ValueError):
        p.save_snapshot(tmp_path / "test", DAY, "late", NOW, reqs)


def test_strict_ohlc_inclusive_boundary_and_no_majority():
    left = bar("alpaca")
    right = bar("massive", close=11.015, volume=8.25)
    out = p.compare([left, right], "alpaca")
    assert out["status"] == "matched" and out["volume_scope_differs"] and out["volume_disagreement"]
    third = bar("another_feed", close=11.01501)
    assert p.compare([left, right, third], "alpaca")["status"] == "conflict"
    assert p.compare([left], "alpaca")["status"] == "unconfirmed"
    with pytest.raises(ValueError):
        p.compare([left, left], "alpaca")


def test_idempotence_versions_deadline_and_pinned_reader(tmp_path):
    db = tmp_path / "pilot.db"
    first = p.save_snapshot(db, DAY, "late", NOW, batch())
    assert p.save_snapshot(db, DAY, "late", NOW, batch()) == first
    next_at = p.window(DAY, "next")[0]
    change = p.save_snapshot(db, DAY, "next", next_at, batch(next_at, 10))
    assert change["snapshot_id"] != first["snapshot_id"]
    assert change["counts"]["changed_observations"] == 2
    assert change["rows"]["NVDA"]["primary"]["changed_fields"] == ["close"]
    assert change["rows"]["NVDA"]["primary"]["previous_id"] == first["rows"]["NVDA"]["primary"]["observation_id"]
    assert not change["trading_approved"]
    assert all(p.read_snapshot(db, first["snapshot_id"]) == first for _ in range(12))
    with pytest.raises(KeyError):
        p.read_snapshot(db, "other")
    totals = p.progress(db)
    assert totals["attempted"] == 50 and totals["slots"] == 500
    assert totals["primary_seen"] == totals["primary_by_morning"] == 1
    with sqlite3.connect(db) as c:
        assert c.execute("SELECT count(*) FROM observations").fetchone()[0] == 4
        for statement in ("DELETE FROM snapshots", "UPDATE observations SET payload = '{}'"):
            with pytest.raises(sqlite3.IntegrityError):
                c.execute(statement)
        c.execute("DROP TRIGGER block_snapshots_UPDATE")
        c.execute("UPDATE snapshots SET payload='{}'")
    for action in (p.progress, lambda db: p.read_snapshot(db, first["snapshot_id"])):
        with pytest.raises(ValueError, match="integrity"):
            action(db)


def test_late_no_retroactivity(tmp_path):
    db = tmp_path / "pilot.db"
    late = p.morning(DAY) + timedelta(minutes=1)
    p.save_snapshot(db, DAY, "late", late, batch(late))
    assert p.progress(db)["primary_by_morning"] == 0
    with pytest.raises(ValueError):
        p.save_snapshot(db, DAY, "next", late, batch(late))


def test_rollback_on_duplicate(tmp_path):
    db = tmp_path / "pilot.db"
    p.progress(db)
    bad = batch()
    bad["massive"]["bars"] *= 2
    with pytest.raises(ValueError):
        p.save_snapshot(db, DAY, "late", NOW, bad)
    with sqlite3.connect(db) as c:
        assert not c.execute("SELECT * FROM observations").fetchall()


def test_replay_mode_separation(tmp_path, monkeypatch):
    raw = json.dumps(dict(day="2026-12-23", rows={s: dict(status="verified", changes=[],
                          bars=[bar(src, symbol=s, date="2026-12-23", volume_scope="unspecified")
                                for src in p.ARCHIVED[:2]]) for s in p.SYMBOLS})).encode()
    db = tmp_path / "archive.db"
    file = tmp_path / "source.json"
    file.write_bytes(raw)
    with pytest.raises(ValueError, match="digest"):
        p.replay(db, file)
    monkeypatch.setattr(p, "ARCHIVE_SHA", p.sha256(raw).hexdigest())
    one = p.replay(db, file)
    assert one["counts"]["matched"] == 50
    assert one == p.replay(db, file)
    with pytest.raises(ValueError):
        p.progress(db)
    with pytest.raises(ValueError):
        p.save_snapshot(db, DAY, "late", NOW, batch())


@pytest.fixture
def gated(monkeypatch):
    monkeypatch.setattr(cli, "_utcnow", lambda: NOW)
    for key in ("APCA_API_KEY_ID", "APCA_API_SECRET_KEY", "MASSIVE_API_KEY"):
        monkeypatch.setenv(key, "value-for-testing")
    for key in ("V23_ALPACA_AUTHORIZED", "V23_MASSIVE_AUTHORIZED"):
        monkeypatch.setenv(key, "1")
    fake = Mock()
    monkeypatch.setattr(provider, "_get", fake)
    return fake


def test_real_adapter_to_store_offline(tmp_path, gated):
    db = tmp_path / "test.db"
    raw = dict(o=10, h=12, l=9, c=11, v=500, t="2026-12-24T05:00:00Z")
    gated.side_effect = [
        {"bars": {"NVDA": [raw]}},
        {"adjusted": False, "status": "OK", "results": [dict(raw, T="NVDA", t=1798160400000, v=654.25)]},
    ]
    packet = cli.collect(db, DAY, "late")
    saved = p.read_snapshot(db, packet["snapshot_id"])["rows"]["NVDA"]
    assert saved["status"] == "matched" and saved["volume_scope_differs"]
    assert saved["observations"][1]["volume"] == 654.25
    assert saved["observations"][1]["timestamp"] == "2026-12-25T01:00:00+00:00"
    assert packet["progress"]["primary_by_morning"] == 1
    assert b"value-for-testing" not in db.read_bytes()


def test_no_credentials_no_slots(tmp_path, gated, monkeypatch):
    db = tmp_path / "pilot.db"
    assert cli.collect(db, DAY, "early")["reason"] == "outside_window"
    monkeypatch.delenv("MASSIVE_API_KEY")
    monkeypatch.delenv("V23_ALPACA_AUTHORIZED")
    out = cli.collect(db, DAY, "late")
    assert out["blockers"] == {"massive": "missing_credentials", "alpaca": "authorization_required"}
    assert not gated.called and p.progress(db)["attempted"] == 0


def test_no_freeform_secrets_in_saved_error(tmp_path):
    reqs = batch()
    reqs["alpaca"].update(status="error", reason="sensitive URL", bars=[])
    saved = p.save_snapshot(tmp_path / "test", DAY, "late", NOW, reqs)
    assert "sensitive" not in json.dumps(saved)
    assert saved["attempts"]["alpaca"]["reason"] == "provider_error"
