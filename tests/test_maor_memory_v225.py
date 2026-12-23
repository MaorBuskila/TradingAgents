"""Public synthetic cases only. No site, queue worker, provider or journal required."""
import base64
import json
import zlib

from langchain_core.messages import AIMessage
import pytest

from scripts import maor_memory_v225 as study
from tradingagents.agents.utils.evidence import references
from tradingagents.dataflows.research_run import research_run

TARGET = "2024-06-21"
DAYS = ["2024-06-12", "2024-06-13", "2024-06-14", "2024-06-17", "2024-06-18", "2024-06-20"]


def quotes():
    return [dict(day=d, NVDA=100+i, SPY=200+i) for i, d in enumerate(DAYS)]


def test_exact_window_spans_holiday():
    w = study.outcome(quotes(), TARGET, "NVDA")
    assert w["sessions"] == 5 and w["end"] == "2024-06-20"
    assert w["returns"] == pytest.approx(dict(NVDA=.05, SPY=.025))
    assert w["alpha"] == pytest.approx(.025)


@pytest.mark.parametrize("bad", ["short", "future", "duplicate", "gap", "unsorted", "holiday"])
def test_incomplete_window_never_shortens_horizon(bad):
    q = quotes()
    if bad == "short":
        q.pop()
    if bad == "duplicate":
        q[2] = q[1]
    if bad == "gap":
        q[0]["day"] = "2024-06-11"
    if bad == "unsorted":
        q.reverse()
    if bad == "holiday":
        q[-1]["day"] = "2024-06-19"
    with pytest.raises(ValueError):
        study.outcome(q, DAYS[-1] if bad == "future" else TARGET, "NVDA")


@pytest.mark.parametrize("bad", [float("nan"), float("inf"), 0, -1, "unknown", None, True])
def test_malformed_quote_is_rejected_even_mid_window(bad):
    q = quotes()
    q[2]["SPY"] = bad
    with pytest.raises(ValueError, match="Invalid adjusted close"):
        study.outcome(q, TARGET, "NVDA")


def test_identical_prompt_required():
    req = dict(role="bear", messages=[dict(role="user", content="Review [E1]")],
               tools={}, schema=None)
    role = study.ReplayRole("bear", [(req, "Reading [E1]")])
    with pytest.raises(ValueError, match="Prompt drift"):
        role.invoke("Review [E2]")
    assert role.invoke("Review [E1]").content == "Reading [E1]"


@pytest.mark.parametrize("field", ["schema", "tools"])
def test_interface_change_fails_replay(field):
    req = dict(role="bull", messages=[dict(role="user", content="Review")],
               tools={}, schema=None)
    req[field] = {"other": True}
    role = study.ReplayRole("bull", [(req, "Reading [E1]")])
    with pytest.raises(ValueError, match="Interface drift"):
        role.invoke("Review")


def test_archive_checks_before_use(tmp_path):
    archive = tmp_path / "study.json"
    body = json.dumps({"../outside.json": {}}).encode()
    archive.write_text(json.dumps(dict(version="22.3.15", payload_sha256=study.digest(body),
                                       payload=base64.b64encode(zlib.compress(body)).decode())))
    with pytest.raises(ValueError, match="differs"):
        study.load_verified(archive, "wrong")
    with pytest.raises(ValueError, match="Unexpected archive name"):
        study.load_verified(archive, study.digest(archive.read_bytes()))


def test_timeout_records_failure_without_inferred_tokens(tmp_path):
    bridge = study.StudyBridge(tmp_path / "queue")
    bridge.timeout = 0
    with research_run(TARGET, {}), pytest.raises(TimeoutError):
        bridge.for_role("reflection").invoke("Review")
    row, = bridge.measurements
    assert row["status"] == "error" and row["wall_seconds"] >= 0
    assert row["model"] is row["input_tokens"] is row["output_tokens"] is row["cost"] is None


@pytest.mark.parametrize("citation,expected", [("[E2]", "Hold"), ("[E1]", "Wait"),
                                               ("[prior-E1]", "Wait")])
def test_native_reflection_and_guarded_recall(tmp_path, monkeypatch, citation, expected):
    """Use a frozen upstream state to test the two new handoffs and on-disk boundary."""
    def frozen(record, packets, run):
        run.audit = [dict(role=r, reasons=[]) for r in
                     [*study.ANALYSTS, "Bull", "Bear", "Research Manager", "Trader",
                      "Aggressive", "Conservative", "Neutral", "Portfolio Manager"]]
        state = study.Propagator().create_initial_state("NVDA", TARGET)
        state.update(investment_plan="Plan [E2]", trader_investment_plan="Report [E2]",
                     final_trade_decision="SECRET_PREVIOUS_ANSWER")
        state["risk_debate_state"]["judge_decision"] = "SECRET_PREVIOUS_ANSWER"
        return state

    def exchange(self, prompt, tools, schema):
        if self.role == "reflection":
            assert "Alpha vs SPY: +2.5%" in str(prompt) and study.SEED in prompt[-1][-1]
            return AIMessage(content="Use a fresh comparison [E8].")
        assert self.role == "portfolio_manager" and "[prior-E1]" in prompt
        assert "SECRET_PREVIOUS_ANSWER" not in prompt and "[prior-E8]" in prompt
        assert references(prompt) == {"E2"}
        return schema(rating="Hold", executive_summary="Assessment " + citation,
                      investment_thesis="Observe")

    monkeypatch.setattr(study, "replay", frozen)
    monkeypatch.setattr(study.RoleModel, "exchange", exchange)
    private = tmp_path / "do-not-touch.md"
    private.write_text("private")
    monkeypatch.setitem(study.DEFAULT_CONFIG, "memory_log_path", str(private))
    record = dict(id="fixture", ticker="NVDA", cutoff=TARGET, decision="Hold",
                  evidence={"E1": {"status": "ok"}, "E2": {"status": "ok"}},
                  price_check=dict(symbol="NVDA", day=TARGET, verified=True, sources=["a", "b"]))
    folder = tmp_path / "experiment"
    r = study.run_study(record, {}, study.outcome(quotes(), TARGET, "NVDA"), folder)
    assert r["decision"] == expected and r["pending"] == int(expected == "Hold")
    assert r["reflection_run"] != r["manager_run"] and len(r["measurements"]) == 2
    assert bool(r["wait_reasons"]) == (expected == "Wait")
    assert study.read(folder / "report.json") == r
    assert private.read_text() == "private"
    with pytest.raises(FileExistsError):
        study.run_study(record, {}, study.outcome(quotes(), TARGET, "NVDA"), folder)


@pytest.mark.parametrize("bad", ["2024-06-22", "2024-06-19", "2024-06-12", "2024-02-30",
                                 "2024-6-21", "not-a-date", 0])
def test_malformed_or_unavailable_decision_session(bad):
    with pytest.raises(ValueError):
        study.outcome(quotes(), bad, "NVDA")


@pytest.mark.parametrize("bad", ["2024-6-12", "2024-02-30", None])
def test_bad_outcome_date(bad):
    q = quotes()
    q[0]["day"] = bad
    with pytest.raises(ValueError):
        study.outcome(q, TARGET, "NVDA")


def test_unpaired_security_or_benchmark_never_yields_alpha():
    q = quotes()
    del q[3]["NVDA"]
    with pytest.raises(ValueError, match="matched closes"):
        study.outcome(q, TARGET, "NVDA")


def test_study_isolation_and_mismatched_pending_decision(tmp_path):
    before = study.get_config()
    bridge = study.StudyBridge(tmp_path / "queue")
    graph = study.StudyGraph(tmp_path, bridge, study.outcome(quotes(), TARGET, "NVDA"))
    assert before == study.get_config()
    assert not graph.config["memory_log_path"] and not graph.config["checkpoint_enabled"]
    with pytest.raises(RuntimeError, match="audited transcript"):
        graph.propagate("NVDA", TARGET)
    for args in [("AMD", DAYS[0]), ("NVDA", DAYS[1]), ("NVDA", DAYS[0], 4)]:
        with pytest.raises(ValueError, match="Unmatched observation"):
            graph._fetch_returns(*args)
    assert not (tmp_path / "study.md").exists()


def settled_log(root):
    log = study.TradingMemoryLog({"memory_log_path": str(root / "multiple.md")})
    receipts = {}
    for ticker, decision in [("AMD", "other private idea"), ("NVDA", "NVDA thesis")]:
        log.store_decision(ticker, DAYS[0], "Rating: Hold\n" + decision + " [E5]")
        log.update_with_outcome(ticker, DAYS[0], .05, .025, 5, ticker + " lesson [E8]")
        entry = log.load_entries()[-1]
        receipts[ticker, DAYS[0]] = dict(
            end=DAYS[-1], available_at="2024-06-20T21:03:30+00:00", benchmark="SPY",
            basis="adjusted_close", simulated=False, entry_sha256=study.entry_digest(entry),
        )
    return log, receipts


def test_cross_ticker_context_is_redacted_and_opt_out(tmp_path):
    log, receipts = settled_log(tmp_path)
    before = log.load_entries()
    view = study.context_as_of(log, receipts, "NVDA", TARGET)
    assert "NVDA thesis" in view and "AMD lesson" in view and "other private idea" not in view
    assert "prior-E5" in view and "prior-E8" in view and not references(view)
    assert "AMD" not in study.context_as_of(log, receipts, "NVDA", TARGET, n_cross=0)
    assert log.load_entries() == before
    rows = [dict(day=d, AMD=100+i, SPY=200+i) for i,d in enumerate(DAYS)]
    assert study.outcome(rows, TARGET, "AMD")["alpha"] == pytest.approx(.025)


@pytest.mark.parametrize("change", [
    {"available_at": "2024-06-20T21:00:00"}, {"available_at": None},
    {"available_at": "2024-06-20T19:59:59+00:00"}, {"available_at": "2024-06-21T04:00:00Z"},
    {"benchmark": "QQQ"}, {"basis": "open"}, {"entry_sha256": "other"},
    {"end": "2024-06-19"}, {"end": TARGET}, {"end": "2024-06-18"},
    {"simulated": True}, {"simulated": 1},
])
def test_incompatible_receipts_are_excluded(tmp_path, change):
    log, receipts = settled_log(tmp_path)
    key = "NVDA", DAYS[0]
    assert not study.context_as_of(log, {}, "NVDA", TARGET)
    assert not study.context_as_of(log, {key: dict(receipts[key], **change)}, "NVDA", TARGET)


def test_reflection_cannot_precede_its_observed_date_or_duplicate(tmp_path):
    log, receipts = settled_log(tmp_path)
    key = "NVDA", DAYS[0]
    assert not study.context_as_of(log, receipts, "NVDA", DAYS[-1])
    log.store_decision(*key, "Rating: Hold\nduplicate")
    assert "NVDA thesis" not in study.context_as_of(log, receipts, "NVDA", TARGET)


def host_usage(**changes):
    from datetime import datetime
    request = dict(id="test-id", role="reflection", run="r")
    usage = dict(**request, provider="fixture", model="example", input_tokens=20, cost_usd=0,
                 started_at="2024-06-20T20:00:01Z", completed_at="2024-06-20T20:00:02+00:00")
    return study.validate_usage(dict(usage, **changes), request,
                                datetime.fromisoformat("2024-06-20T20:00:00Z"),
                                datetime.fromisoformat("2024-06-20T20:00:03Z"))


def test_optional_host_usage_remains_distinct_from_elapsed_time():
    measured = host_usage()
    assert measured["provider_seconds"] == 1
    assert measured["cost"] == 0 and measured["output_tokens"] is None
    assert measured["usage_source"] == "host_reported"


@pytest.mark.parametrize("change", [
    {"id": "wrong"}, {"role": "market"}, {"run": "other"},
    {"started_at": "2024-06-20T20:00:02.1Z"}, {"completed_at": "2024-06-20T20:00:04Z"},
    {"started_at": "2024-06-20T19:59:59Z"}, {"started_at": "2024-06-20T20:00:01"},
    {"input_tokens": True}, {"output_tokens": -1}, {"input_tokens": 1.5},
    {"cost_usd": float("nan")}, {"cost_usd": -0.5}, {"provider": ""}, {"model": None},
])
def test_invalid_usage_receipt(change):
    with pytest.raises(ValueError):
        host_usage(**change)


@pytest.mark.parametrize("valid", [False, True])
def test_receipt_sidecar_preserves_reply_and_never_retries(tmp_path, monkeypatch, valid):
    from datetime import datetime, timezone
    from tradingagents.dataflows.research_run import current_run

    def local_reply(self, prompt, tools, schema):
        run = current_run.get().id
        folder = self.bridge.root / run / self.role
        folder.mkdir(parents=True)
        info = dict(id="abc", run=run, role=self.role)
        study.publish(folder / "abc.request.json", info)
        now = datetime.now(timezone.utc).isoformat()
        receipt = dict(info, provider="example", model="demo", started_at=now, completed_at=now)
        if not valid:
            receipt["id"] = "another-id"
        study.publish(folder / "abc.usage.json", receipt)
        return AIMessage(content="Reply")

    monkeypatch.setattr(study.RoleModel, "exchange", local_reply)
    bridge = study.StudyBridge(tmp_path / "q")
    with research_run(TARGET, {}):
        assert bridge.for_role("reflection").invoke("Review").content == "Reply"
    result, = bridge.measurements
    assert result["usage_source"] == ("host_reported" if valid else "invalid")
    assert result["model"] == ("demo" if valid else None)
    assert result["input_tokens"] is result["output_tokens"] is result["cost"] is None
