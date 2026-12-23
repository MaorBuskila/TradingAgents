"""Offline, synthetic A/B fixtures. No network or default memory access."""
import json
from threading import Thread
from time import sleep

import pandas as pd
import pytest

from scripts import memory_ab_v226 as ab
from tradingagents.graph.chat_bridge import respond


def synthetic():
    dates = ab.xc.get_calendar("XNYS").sessions_in_range("2025-04-01", "2025-06-30")[-31:]
    rows = [dict(day=d.date().isoformat(), AAPL=50+i, MSFT=100+i, NVDA=200+i, SPY=300+i)
            for i, d in enumerate(dates)]
    return dict(primary=rows, secondary=[dict(r) for r in rows],
                as_of=rows[-1]["day"], sources=["series 1", "series 2"])


def test_adapter_native_pending_resolver_and_late_first_run(tmp_path):
    data = synthetic()
    rows = data["primary"]
    first = rows[0]["day"]
    seen = []

    def fetch(name, **kw):
        seen.append((name, kw))
        assert kw["end"] == "2025-05-23" and kw["auto_adjust"] is True
        frame = ab.frozen_history(data)(name, **kw)
        frame.index = frame.index.tz_localize("America/New_York")
        return frame

    class Reflect:
        def reflect_on_final_decision(self, final_decision, raw_return, alpha_return):
            assert final_decision.endswith("Thesis") and raw_return == pytest.approx(.1)
            assert alpha_return == pytest.approx(.1-5/300)
            return "Check timing."

    log = ab.TradingMemoryLog({"memory_log_path": str(tmp_path / "memory.md")})
    log.store_decision("AAPL", first, "Rating: Hold\nThesis")
    early = ab.MatchedResolver(rows[5]["day"], fetch, log, Reflect())
    early._resolve_pending_entries("AAPL")
    assert len(log.get_pending_entries()) == 1 and not seen
    ready = ab.MatchedResolver(rows[6]["day"], fetch, log, Reflect())
    ready._resolve_pending_entries("AAPL")
    assert [s for s, _ in seen] == ["AAPL", "SPY"]
    item, = log.load_entries()
    assert item["holding"] == "5d" and item["reflection"] == "Check timing."
    assert not ready.deferred


@pytest.mark.parametrize("case", ["short", "shift", "duplicate", "reverse", "NaN",
                                  "zero", "boolean", "provider", "extra", "intraday"])
def test_never_substitute_or_shorten(case):
    data = synthetic()

    def fetch(name, **kw):
        frame = ab.frozen_history(data)(name, **kw)
        if name != "SPY":
            return frame
        if case == "provider":
            raise OSError("unavailable")
        if case == "short":
            return frame.iloc[:-1]
        if case == "shift":
            return frame.shift(1, freq="D")
        if case == "duplicate":
            return frame.iloc[[0, 1, 1, 3, 4, 5]]
        if case == "reverse":
            return frame.iloc[::-1]
        if case == "extra":
            return pd.concat([frame, frame.iloc[[-1]]])
        if case == "intraday":
            return frame.shift(1, freq="h")
        frame = frame.astype(object)
        frame.iloc[2, 0] = dict(zero=0, NaN=float("nan"), boolean=True)[case]
        return frame

    resolver = ab.MatchedResolver(data["as_of"], fetch, None, None)
    day = data["primary"][0]["day"]
    assert resolver._fetch_returns("MSFT", day) == (None, None, None)
    assert ("MSFT", day) in resolver.deferred
    with pytest.raises(ValueError):
        resolver._fetch_returns("MSFT", day, 3)


@pytest.mark.parametrize("bad", ["wrong", "missing", "offset", "zero", "duplicate"])
def test_validate_fails_before_any_handoff(tmp_path, bad):
    data = synthetic()
    rows = data["secondary"]
    if bad == "wrong":
        rows[8]["MSFT"] += 1
    if bad == "missing":
        rows.pop(11)
    if bad == "offset":
        rows[10]["day"] = rows[9]["day"]
    if bad == "zero":
        rows[5]["NVDA"] = 0
    if bad == "duplicate":
        data["sources"][1] = " Series 1 "
    with pytest.raises(ValueError):
        ab.experiment(data, tmp_path / "out")
    assert not (tmp_path / "out").exists()


def test_duplicate_private_decision_and_invalid_symbol(tmp_path):
    data = synthetic()
    log = ab.TradingMemoryLog({"memory_log_path": str(tmp_path / "local.md")})
    day = data["primary"][0]["day"]
    resolver = ab.MatchedResolver(data["as_of"], None, log, None)
    for invalid in ["SPY", "", "NVDA/MSFT", None]:
        with pytest.raises(ValueError, match="stock ticker"):
            resolver.resolve(invalid)
    log.store_decision("AAPL", day, "Rating: Hold")
    log.update_with_outcome("AAPL", day, .1, .01, 5, "Lesson")
    log.store_decision("AAPL", day, "Rating: Hold")
    with pytest.raises(ValueError, match="Duplicate decision"):
        resolver.resolve("AAPL")


def test_private_paired_queues_and_frozen_replay(tmp_path, monkeypatch):
    data = synthetic()
    base = tmp_path / "queued"
    count = []
    original = ab.StudyBridge.__init__

    def limited(self, root):
        original(self, root)
        self.timeout = 5

    monkeypatch.setattr(ab.StudyBridge, "__init__", limited)

    def scripted_worker():
        for _ in range(400):
            for path in base.glob("*/*/*/*/*/*.request.json"):
                reply = path.with_name(path.name.replace(".request.", ".reply."))
                if not reply.exists():
                    req = ab.read(path)
                    if req["role"] == "reflection":
                        obj = "Review [E5] before adding."
                    else:
                        prompt = req["messages"][0]["content"]
                        with_lesson = "[prior-E5]" in prompt
                        assert with_lesson == ("[prior-E1]" in prompt)
                        cite = "[prior-E5]" if with_lesson and req["symbol"] == "AAPL" else "[E3]"
                        obj = dict(rating="Overweight" if with_lesson else "Hold",
                                   executive_summary="Review " + cite, investment_thesis="Watch")
                    respond(path, obj)
                    count.append(req["id"])
            if len(count) >= 9:
                break
            sleep(.025)

    worker = Thread(target=scripted_worker, daemon=True)
    worker.start()
    original_report = ab.experiment(data, base)
    worker.join(timeout=1)
    assert len(set(count)) == 9 and not worker.is_alive()
    for symbol, pair in original_report["pairs"].items():
        assert pair["control"]["worker"] != pair["memory"]["worker"]
        assert pair["control"]["rating"] == "Hold"
        assert pair["memory"]["rating"] == ("Wait" if symbol == "AAPL" else "Overweight")
        assert pair["receipt"]["simulated"] is True
    replay = ab.experiment(data, tmp_path / "cold", saved=base)
    assert replay["pairs"] == original_report["pairs"]
    assert all("wall_seconds" not in x for x in replay["measurements"])
    with pytest.raises(FileExistsError):
        ab.experiment(data, base)
    with pytest.raises(ValueError, match="evidence differs"):
        ab.experiment(dict(data, sources=["new", "label"]), tmp_path / "bad", saved=base)
    req = next(base.glob("lessons/*/*/*/*/*.request.json"))
    payload = ab.read(req)
    payload["messages"][0][1] += "tamper"
    req.write_text(json.dumps(payload))
    with pytest.raises(ValueError, match="Prompt drift"):
        ab.experiment(data, tmp_path / "bad", saved=base)
