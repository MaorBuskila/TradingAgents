"""Workspace handoff contract tests. No provider, scheduler or website calls."""
import json
from concurrent.futures import ThreadPoolExecutor
from contextvars import copy_context
import time

import pytest
from langchain_core.messages import HumanMessage, ToolMessage

from tradingagents.agents.schemas import ResearchPlan
from tradingagents.agents.utils.news_data_tools import get_news
from tradingagents.graph.chat_bridge import ChatBridge, pending, publish, respond
from tradingagents.dataflows.research_run import research_run


def wait_for_packet(root, role):
    for _ in range(250):
        try:
            return pending(root, role)
        except ValueError:
            time.sleep(.01)
    pytest.fail(f"Missing packet for {role}")


def test_prompt_and_tool_loop(tmp_path):
    from langchain_core.prompt_values import ChatPromptValue
    bridge = ChatBridge(tmp_path / "q", timeout=4)
    with research_run("2026-12-21", {}) as run, ThreadPoolExecutor(2) as pool:
        run.symbol = "NVDA"
        chat = bridge.for_role("news").bind_tools([get_news])
        prompt = ChatPromptValue(messages=[HumanMessage(content="NVDA"),
                                           ToolMessage(content="[E2] headline", tool_call_id="t")])
        future = pool.submit(copy_context().run, chat.invoke, prompt)
        path = wait_for_packet(bridge.root, "news")
        packet = json.loads(path.read_text())
        assert packet["messages"][1]["content"] == "[E2] headline"
        assert packet["run"] == run.id and packet["symbol"] == run.symbol
        assert list(packet["tools"]) == ["get_news"]
        with pytest.raises(ValueError):
            pending(bridge.root, "market")
        respond(path, [["get_news", dict(ticker="NVDA", start_date=run.day, end_date=run.day)]])
        assert future.result().tool_calls[0]["args"]["ticker"] == "NVDA"
        with pytest.raises(FileExistsError):
            respond(path, "overwrite")
        with pytest.raises(ValueError):
            pending(bridge.root, "news")


@pytest.mark.parametrize("kind", ["stale", "wrong_role", "wrong_run", "bad_tool", "bad_schema", "valid"])
def test_response_scope(tmp_path, kind):
    bridge = ChatBridge(tmp_path / "q", timeout=4)
    with research_run("2026-12-21", {}) as run, ThreadPoolExecutor(1) as pool:
        model = bridge.for_role("research_manager").with_structured_output(ResearchPlan)
        future = pool.submit(copy_context().run, model.invoke, "Request [E4]")
        path = wait_for_packet(bridge.root, "research_manager")
        packet = json.loads(path.read_text())
        assert packet["schema"]["title"] == "ResearchPlan"
        answer = dict(recommendation="Hold", rationale="[E4]", strategic_actions="Review")
        if kind in ("stale", "wrong_role", "wrong_run"):
            envelope = dict(id=packet["id"], role=packet["role"], run=run.id, response=answer)
            envelope[dict(stale="id", wrong_role="role", wrong_run="run")[kind]] = "other"
            publish(path.with_name(packet["id"] + ".reply.json"), envelope)
        elif kind == "bad_tool":
            respond(path, [["get_news", {}]])
        elif kind == "bad_schema":
            respond(path, {"recommendation": "Unknown"})
        else:
            respond(path, answer)
            assert future.result().rationale == "[E4]"
            return
        with pytest.raises(ValueError):
            future.result()


def test_timeout_and_fresh_queue(tmp_path):
    bridge = ChatBridge(tmp_path / "q", timeout=0)
    with pytest.raises(FileExistsError):
        ChatBridge(bridge.root)
    with research_run("2026-12-21", {}), pytest.raises(TimeoutError):
        bridge.for_role("bull").invoke("prompt")
