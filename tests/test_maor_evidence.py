"""End-to-end graph checks. Only the model and data transport are offline doubles."""
import json
import re

import pytest
from langchain_core.messages import AIMessage
from langchain_core.runnables import RunnableLambda

from tradingagents.agents.utils.evidence import audit, price_issue, references
from tradingagents.agents.utils.rating import parse_rating, RATINGS_5_TIER
from tradingagents.dataflows import interface, rsi_cache
from tradingagents.dataflows.research_run import research_run
from tradingagents.default_config import DEFAULT_CONFIG
from tradingagents.graph import trading_graph as tg
from tradingagents.graph import setup

DAY = "2026-12-21"
CHECK = dict(symbol="NVDA", day=DAY, verified=True, sources=["first", "second"])


@pytest.mark.parametrize("text", [None, "", "Wait", "Insufficient evidence",
    "Do not buy", "Hold or sell", "Rating: Wait\nBuy", "Rating: Buy\nRating: Sell"])
def test_abstain(text):
    assert parse_rating(text) == "Wait"


@pytest.mark.parametrize("rating", RATINGS_5_TIER)
def test_canonical_rating(rating):
    assert parse_rating(f"**Rating**: {rating}\n\nReasoning") == rating


@pytest.mark.parametrize("override", [dict(day="2026-12-18"), dict(symbol="AMD"),
    dict(verified=1), dict(sources=["feed", " FEED"]), dict(sources=[])])
def test_cross_check_scope(override):
    assert price_issue({**CHECK, **override}, "NVDA", DAY) == "price_unverified"


def test_invalid_citations_removed():
    with research_run(DAY, {}) as run:
        run.evidence.update(E1={"status": "blocked"}, E2={"status": "ok"})
        for output in ("[E1]", "[E2]", "[E999]", "no reference"):
            assert not references(audit("Trader", {"E1"}, output))
        assert run.audit[1]["unsupported"] == ["E2"]
        assert "no_supported_citation" in run.audit[0]["reasons"]


class OfflineModel:
    """Select available IDs at runtime, without hand-written transcripts."""

    def __init__(self, inject=False):
        self.inject = inject
        self.calls = []

    def get_llm(self):
        return self

    def bind_tools(self, tools):
        names = {t.name for t in tools}

        def respond(prompt):
            messages = prompt.to_messages()
            self.calls.append("tools")
            delivered = [m.content for m in messages if m.type == "tool"]
            if not delivered:
                ticker = dict(ticker="NVDA")
                if "get_stock_data" in names:
                    period = re.search(r"Optimal Period\s*:\s*(\d+)", prompt.to_string())[1]
                    plan = [("get_stock_data", dict(symbol="NVDA", start_date="2026-12-14", end_date=DAY)),
                            ("get_indicators", dict(symbol="NVDA", indicator=f"rsi_{period},macdh",
                                                    curr_date=DAY, look_back_days=6))]
                elif "get_fundamentals" in names:
                    plan = [(name, dict(**ticker, curr_date=DAY)) for name in sorted(names)]
                else:
                    plan = [("get_news", dict(**ticker, start_date="2026-12-14", end_date=DAY))]
                    if "get_global_news" in names:
                        plan.append(("get_global_news", dict(curr_date=DAY)))
                calls = [dict(name=k, args=v, id=f"call{i}") for i,(k,v) in enumerate(plan)]
                return AIMessage(content="", tool_calls=calls)
            return AIMessage(content="Report " + self.citations(delivered))
        return RunnableLambda(respond)

    @staticmethod
    def citations(prompt):
        return " ".join(f"[{x}]" for x in sorted(references(prompt)))

    def invoke(self, prompt):
        self.calls.append("debate")
        return AIMessage(content="Argument " + self.citations(prompt))

    def with_structured_output(self, schema):
        def respond(prompt):
            self.calls.append(schema.__name__)
            refs = self.citations(prompt)
            if schema.__name__ == "ResearchPlan":
                return schema(recommendation="Hold", rationale=refs, strategic_actions="Observe")
            if schema.__name__ == "TraderProposal":
                return schema(action="Hold", reasoning=refs + (" [E999]" if self.inject else ""),
                              entry_price=None, stop_loss=None, position_sizing=None)
            return schema(rating="Hold", executive_summary=refs, investment_thesis=refs,
                          price_target=None, time_horizon=None)
        return RunnableLambda(respond)


def run_graph(root, check, analysts=None):
    cfg = {**DEFAULT_CONFIG, "data_cache_dir": str(root), "results_dir": str(root),
           "memory_log_path": str(root / "memory.md"), "rsi_force_reoptimize": True,
           "quick_think_llm": "offline-double", "deep_think_llm": "offline-double",
           "tool_vendors": {k: "archive" for k in interface.VENDOR_METHODS}}
    graph = tg.TradingAgentsGraph(selected_analysts=analysts or ["market","social","news","fundamentals"],
                                  config=cfg)
    state, decision = graph.propagate("NVDA", DAY, price_check=check)
    path, = root.rglob("run_*.json")
    artifact = json.loads(path.read_text())
    assert artifact["decision"] == decision == parse_rating(state["final_trade_decision"])
    assert state["risk_debate_state"]["judge_decision"] == state["final_trade_decision"]
    return artifact


@pytest.mark.parametrize("inject,verified,expected", [
    (False, True, "Hold"), (True, True, "Wait"), (False, False, "Wait"), (False, None, "Wait")
])
def test_full_workflow(tmp_path, monkeypatch, inject, verified, expected):
    monkeypatch.setattr("tradingagents.dataflows.research_run.today", lambda: DAY)
    monkeypatch.setattr(rsi_cache, "_DB_PATH", tmp_path / "rsi.db")
    monkeypatch.setattr(setup, "create_rsi_optimizer_node", lambda _: lambda state: {"rsi_optimal_period": 14})
    model = OfflineModel(inject)
    monkeypatch.setattr(tg, "create_llm_client", lambda **kwargs: model)
    for name, providers in interface.VENDOR_METHODS.items():
        monkeypatch.setitem(providers, "archive", lambda *a, **kw: "sample")
    result = run_graph(tmp_path, dict(CHECK, verified=verified))
    assert result["decision"] == expected, result["wait_reasons"]
    assert len(result["role_audit"]) == 12
    assert len(model.calls) == 16
    assert (tmp_path / "memory.md").exists() == (expected != "Wait")
    if inject:
        assert "Trader:out_of_scope" in result["wait_reasons"]
        assert "[E999]" not in result["state"]["trader_investment_decision"]
    if verified is False:
        assert "price_conflict" in result["wait_reasons"]
    if verified is None:
        assert "price_unverified" in result["wait_reasons"]


@pytest.mark.parametrize("symbol,end", [("AMD", DAY), ("NVDA", "2026-12-18")])
def test_price_request_matches_target(symbol, end):
    with research_run(DAY, {}) as run:
        run.symbol = "NVDA"
        run.fetch("archive", "get_stock_data", lambda *a: "bars", symbol, "2026-12-12", end)
        audit("market", {"E1"}, "Price [E1]")
        assert run.audit[-1]["reasons"] == ["missing_price"]


def test_isolated_verifier(tmp_path, monkeypatch):
    from tradingagents.graph import verify_run
    import sys

    model = OfflineModel()
    old_db = rsi_cache._DB_PATH
    monkeypatch.setattr("tradingagents.dataflows.research_run.today", lambda: DAY)
    monkeypatch.setattr(verify_run, "mkdtemp", lambda **kwargs: str(tmp_path))
    monkeypatch.setattr(sys, "argv", ["verify_run", "NVDA", "--day", DAY])
    monkeypatch.setattr(setup, "create_rsi_optimizer_node", lambda _: lambda state: {"rsi_optimal_period": 14})
    monkeypatch.setattr(tg, "create_llm_client", lambda **kw: model)
    for providers in interface.VENDOR_METHODS.values():
        monkeypatch.setitem(providers, "yfinance", lambda *args: "sample")
    assert verify_run.main() == 2
    assert rsi_cache._DB_PATH == old_db
    assert not (tmp_path / "memory.md").exists()
