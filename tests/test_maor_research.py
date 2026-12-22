"""Offline checks using actual LangGraph scheduling, ToolNodes and the Maor router."""
import json
from threading import Barrier
from unittest.mock import Mock

import pytest
from langchain_core.messages import AIMessage
from tradingagents.dataflows import interface
from tradingagents.dataflows.research_run import current_run, research_run
from tradingagents.graph import setup
from tradingagents.graph.propagation import Propagator
from tradingagents.graph.trading_graph import TradingAgentsGraph
from tradingagents.services import analysis_runner

DAY = "2024-01-12"


@pytest.mark.parametrize("method,args", [
    ("get_news", ("A", DAY, "2024-01-13")),
    ("get_global_news", ("2024-01-13", 5, 20)),
    ("get_stock_data", ("A", DAY, "2024-01-13")),
    ("get_indicators", ("A", "rsi", "bad", 5)),
    ("get_fundamentals", ("A", DAY)),
    ("get_cashflow", ("A", "annual", DAY)),
    ("get_balance_sheet", ("A", "annual", DAY)),
    ("get_income_statement", ("A", "annual", DAY)),
    ("get_insider_transactions", ("A",)),
])
def test_cutoff(method, args):
    provider = Mock()
    with research_run(DAY, {}) as run:
        assert "Unavailable" in run.fetch("test", method, provider, *args)
        assert run.evidence["E1"]["status"] == "blocked"
    provider.assert_not_called()
    assert current_run.get() is None


def test_retry_and_isolation():
    fn = Mock(side_effect=[TimeoutError(), "Error fetching", "ok", "new"])
    args = ("yfinance", "get_news", fn, "A", DAY, DAY)
    with research_run(DAY, {}) as run:
        with pytest.raises(TimeoutError):
            run.fetch(*args)
        run.fetch(*args)
        assert run.fetch(*args) == run.fetch(*args) == "[E3] ok"
    with research_run(DAY, {}) as other:
        assert other.fetch(*args) == "[E1] new"
    assert fn.call_count == 4
    with pytest.raises(ValueError):
        with research_run("2999-01-01", {}):
            pass


@pytest.mark.parametrize("service", [False, True])
@pytest.mark.parametrize("live", [False, True])
def test_graph(monkeypatch, tmp_path, live, service):
    monkeypatch.setattr("tradingagents.dataflows.research_run.today",
                        lambda: DAY if live else "2024-01-13")
    provider = Mock(return_value="shared article")
    monkeypatch.setitem(interface.VENDOR_METHODS["get_news"], "yfinance", provider)
    barrier = Barrier(2, timeout=5)
    order = []

    def analyst(role, field):
        def step(state):
            assert state["rsi_optimal_period"] == 19
            messages = state["messages"]
            if len(messages) == 1:
                barrier.wait()
                call = dict(name="get_news", id=role, args=dict(
                    ticker="AMD", start_date=DAY, end_date=DAY))
                return {"messages": [AIMessage(content="", tool_calls=[call])]}
            assert len(messages) == 3 and messages[-1].tool_call_id == role
            assert messages[-1].content == "[E1] shared article"
            return {field: role + " [E1]", "messages": [AIMessage(content=role)]}
        return lambda _: step

    monkeypatch.setattr(setup, "create_news_analyst", analyst("news", "news_report"))
    monkeypatch.setattr(setup, "create_social_media_analyst", analyst("social", "sentiment_report"))
    monkeypatch.setattr(setup, "create_rsi_optimizer_node",
                        lambda _: lambda state: {"rsi_optimal_period": 19})

    def factory(name):
        def step(state):
            assert state["news_report"] == "news [E1]" and state["sentiment_report"] == "social [E1]"
            assert len(state["messages"]) == 1
            order.append(name)
            label = name.split("_")[0].title() if name.endswith(("debator", "researcher")) else name.replace("_", " ").title()
            setup.audit(label, {"E1"}, "Supported [E1]")
            if name in ("bull_researcher", "bear_researcher"):
                debate = state["investment_debate_state"]
                return {"investment_debate_state": dict(debate, count=debate["count"]+1,
                                                         current_response=name.title())}
            if name.endswith("debator"):
                risk = state["risk_debate_state"]
                return {"risk_debate_state": dict(risk, count=risk["count"]+1,
                                                  latest_speaker=name.title())}
            return {"research_manager": {"investment_plan": "plan"},
                    "trader": {"trader_investment_plan": "plan"},
                    "portfolio_manager": {"final_trade_decision": "Hold"}}[name]
        return lambda _: step

    expected = ["bull_researcher", "bear_researcher", "research_manager", "trader",
                "aggressive_debator", "conservative_debator", "neutral_debator", "portfolio_manager"]
    for name in expected:
        monkeypatch.setattr(setup, "create_" + name, factory(name))
    graph = TradingAgentsGraph.__new__(TradingAgentsGraph)
    graph.config = {"results_dir": str(tmp_path), "tool_vendors": {"get_news": "yfinance"}}
    graph.debug = False
    graph.selected_analysts = ["social", "news"]
    graph._checkpointer_ctx = None
    graph.log_states_dict = {}
    graph.memory_log = Mock()
    graph.memory_log.get_past_context.return_value = "lesson"
    graph._resolve_pending_entries = Mock()
    graph.process_signal = lambda value: value
    graph.propagator = Propagator()
    builder = setup.GraphSetup(None, None, graph._create_tool_nodes(), setup.ConditionalLogic())
    graph.graph = builder.setup_graph(graph.selected_analysts).compile()
    monkeypatch.setattr(analysis_runner, "TradingAgentsGraph", lambda *a, **kw: graph)
    calls = []
    runner = analysis_runner.AnalysisRunner(dict(
        research_depth=1, shallow_thinker="fake", deep_thinker="fake", backend_url="",
        llm_provider="fake", analysts=graph.selected_analysts, ticker="AMD", analysis_date=DAY
    ), on_tool_call=lambda name, args: calls.append(name))
    if service:
        state, decision = runner.run()
        assert calls == ["get_news", "get_news"]
    else:
        state, decision = graph.propagate("AMD", DAY)
    assert state["past_context"] == ("lesson" if live else "")
    assert decision == "Hold" and order == expected
    assert provider.call_count == 1
    assert graph.memory_log.store_decision.call_count == int(live)
    assert graph._resolve_pending_entries.call_count == int(live)
    artifact, = tmp_path.rglob("run_*.json")
    data = json.loads(artifact.read_text())
    assert data["evidence"]["E1"]["result"] == "shared article"
    assert data["optimizer"]["rsi_optimal_period"] == 19
    assert current_run.get() is None


def test_news_publication_cutoff(monkeypatch):
    from tradingagents.dataflows import yfinance_news as yahoo, alpha_vantage_news as av
    source = Mock()
    source.get_news.return_value = [
        {"content": {"title": title, "pubDate": stamp}}
        for title, stamp in [("inside", "2024-01-13T04:59:59Z"),
                             ("outside", "2024-01-13T05:00:00Z"), ("undated", "")]
    ]
    monkeypatch.setattr(yahoo.yf, "Ticker", lambda _: source)
    monkeypatch.setattr(av, "_make_api_request", lambda *args: json.dumps({"feed": [
        {"title": "inside", "time_published": "20240112T204500"},
        {"title": "outside", "time_published": "20240113T050000"},
        {"title": "undated"},
    ]}))
    with research_run(DAY, {}):
        for response in (yahoo.get_news_yfinance("AMD", DAY, DAY),
                         av.get_news("AMD", DAY, DAY), av.get_global_news(DAY)):
            assert "inside" in response
            assert "outside" not in response and "undated" not in response


def test_inflight(monkeypatch):
    from concurrent.futures import ThreadPoolExecutor, Future
    from threading import Event
    waiting = Event()
    original = Future.result

    def observe(self, *args, **kwargs):
        if not self.done():
            waiting.set()
        return original(self, *args, **kwargs)

    monkeypatch.setattr(Future, "result", observe)
    with research_run(DAY, {}) as run, ThreadPoolExecutor(2) as pool:
        def provider(*args):
            assert waiting.wait(timeout=3)
            return "ok"
        jobs = [pool.submit(run.fetch, "yfinance", "get_news", provider, "A", DAY, DAY)
                for _ in range(2)]
        assert waiting.wait(timeout=4)
        assert [job.result() for job in jobs] == ["[E1] ok"] * 2
        assert len(run.evidence) == 1
