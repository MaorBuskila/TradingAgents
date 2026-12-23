"""Opt-in Maor prompt replay and isolated, five-session memory experiment.

No market access, default memory, scheduled runner, checkpoint or site writes.
Run from a checkout as python -m scripts.maor_memory_v225 --help.
"""
import argparse
import base64
from datetime import datetime, timezone
import hashlib
import json
from pathlib import Path
from tempfile import TemporaryDirectory
import time
import zlib

from langchain_core.messages import AIMessage, messages_from_dict

from scripts.audit_nvda import audit as audit_archive, read, require
from tradingagents import agents
from tradingagents.agents.utils.evidence import audit, guarded_manager, references
from tradingagents.agents.utils.memory import TradingMemoryLog
from tradingagents.agents.utils.rating import parse_rating
from tradingagents.dataflows.config import get_config, set_config
from tradingagents.dataflows.research_run import current_run, research_run
from tradingagents.default_config import DEFAULT_CONFIG
from tradingagents.graph.chat_bridge import ChatBridge, RoleModel, messages, publish
from tradingagents.graph.propagation import Propagator
from tradingagents.graph.reflection import Reflector
from tradingagents.graph.study_memory import context_as_of, entry_digest, outcome, validate_usage
from tradingagents.graph.trading_graph import TradingAgentsGraph

ANALYSTS = {
    "market": agents.create_market_analyst,
    "social": agents.create_social_media_analyst,
    "news": agents.create_news_analyst,
    "fundamentals": agents.create_fundamentals_analyst,
}
DEBATE = {
    "bull": agents.create_bull_researcher,
    "bear": agents.create_bear_researcher,
    "research_manager": agents.create_research_manager,
    "trader": agents.create_trader,
    "aggressive": agents.create_aggressive_debator,
    "conservative": agents.create_conservative_debator,
    "neutral": agents.create_neutral_debator,
    "portfolio_manager": agents.create_portfolio_manager,
}
SYMBOL = "NVDA"
MANAGER = "portfolio_manager"
SEED = (
    "**Rating**: Overweight\n"
    "Hypothetical software test only [E1]. The hypothesis is that NVDA will "
    "outperform SPY from this close through the fifth subsequent close."
)


def digest(data):
    return hashlib.sha256(data).hexdigest()


def load_verified(path, expected_sha256):
    """Re-audit a trusted archive in a short-lived private folder."""
    data = path.read_bytes()
    require(digest(data) == expected_sha256, "Archive differs from selected input")
    archive = json.loads(data)
    require(archive["version"] == "22.3.15", "Unsupported archive")
    body = zlib.decompress(base64.b64decode(archive["payload"], validate=True))
    require(digest(body) == archive["payload_sha256"], "Payload mismatch")
    files = json.loads(body)
    with TemporaryDirectory() as tmp:
        root = Path(tmp)
        for name, obj in files.items():
            require(not Path(name).is_absolute() and ".." not in Path(name).parts
                    and name.endswith(".json"), "Unexpected archive name")
            target = root / name
            target.parent.mkdir(parents=True, exist_ok=True)
            with target.open("x", encoding="utf-8") as handle:
                json.dump(obj, handle)
        summary = audit_archive(root)
        require(summary["passed"] and summary == archive["summary"] == files["audit.json"],
                "Expected a passing archived run")
        log, = root.glob("NVDA/*/run_*.json")
        record = read(log)
    packets = {}
    for name, request in files.items():
        if name.endswith(".request.json"):
            reply = files[name.replace(".request.", ".reply.")]["response"]
            packets.setdefault(request["role"], []).append((request, reply))
    for calls in packets.values():
        calls.sort(key=lambda item: len(item[0]["messages"]))
    return record, packets


class ReplayRole(RoleModel):
    """Feed back only the answer to the exact prompt, tool set and schema."""

    def __init__(self, role, packets):
        super().__init__(None, role)
        self.packets = packets
        self.count = 0

    def exchange(self, prompt, tools=(), schema=None):
        req, value = self.packets[self.count]
        require(messages(prompt) == req["messages"] and self.role == req["role"],
                f"Prompt drift for {self.role}")
        specs = {tool.name: tool.get_input_schema().model_json_schema() for tool in tools}
        require(req["tools"] == specs and
                req["schema"] == (schema.model_json_schema() if schema else None),
                f"Interface drift for {self.role}")
        self.count += 1
        if schema:
            return schema.model_validate(value)
        if isinstance(value, str):
            return AIMessage(content=value)
        # Replay the archived IDs. These IDs are random in a new graph.
        history = self.packets[self.count][0]["messages"]
        start = len(req["messages"])
        require(history[:start] == req["messages"], "Analyst transcript changed")
        calls = history[start]["tool_calls"]
        require(calls and [[c["name"], c["args"]] for c in calls] == value
                and all(c["name"] in specs for c in calls), "Tool selection changed")
        results = history[start + 1:]
        require(len(results) == len(calls)
                and all(m["type"] == "tool" and m["tool_call_id"] == c["id"]
                        and m["name"] == c["name"] for m, c in zip(results, calls)),
                "Tool response mismatch")
        return AIMessage(content="", tool_calls=calls)


def replay(record, packets, run):
    """Rebuild one native round from archived tool messages. Never execute the tools."""
    run.symbol = record["ticker"]
    run.evidence = record["evidence"]
    run.price_check = record["price_check"]
    state = Propagator().create_initial_state(run.symbol, run.day)
    state.update(record["optimizer"])
    for role, factory in ANALYSTS.items():
        model = ReplayRole(role, packets[role])
        node = factory(model)
        field = "sentiment_report" if role == "social" else role + "_report"
        for packet, _ in packets[role]:
            raw = packet["messages"][1:]
            require(raw[0]["type"] == "human" and raw[0]["content"] == run.symbol,
                    "Analyst symbol mismatch")
            history = messages_from_dict([dict(type=m["type"], data=m) for m in raw])
            result = node(dict(state, messages=history))
        received = {ref for m in raw if m["type"] == "tool" for ref in references(m["content"])}
        require(model.count == len(packets[role]) and result[field], "Incomplete transcript")
        state[field] = audit(role, received, result[field])
    for role, factory in DEBATE.items():
        model = ReplayRole(role, packets[role])
        node = factory(model)
        if role == MANAGER:
            node = guarded_manager(node, ANALYSTS)
        state.update(node(state))
        require(model.count == len(packets[role]) == 1, "Expected a single debate round")

    def by_role(rows):
        return {row["role"]: row for row in rows}

    require(not run.wait_reasons and by_role(run.audit) == by_role(record["role_audit"])
            and state["final_trade_decision"] == record["state"]["final_trade_decision"]
            and parse_rating(state["final_trade_decision"]) == record["decision"],
            "Baseline replay diverged")
    return state


class TimedRole(RoleModel):
    def exchange(self, prompt, tools=(), schema=None):
        start = time.monotonic()
        opened = datetime.now(timezone.utc)
        status = "error"
        folder = self.bridge.root / current_run.get().id / self.role
        before = set(folder.glob("*.request.json"))
        try:
            result = super().exchange(prompt, tools, schema)
            status = "ok"
            return result
        finally:
            row = dict(role=self.role, status=status, wall_seconds=round(time.monotonic()-start, 4),
                       provider=None, provider_seconds=None, usage_source=None,
                       model=None, input_tokens=None, output_tokens=None, cost=None)
            self.bridge.measurements.append(row)
            for req in set(folder.glob("*.request.json")) - before:
                usage = req.with_name(req.name.replace(".request.", ".usage."))
                if usage.exists() and status == "ok":
                    try:
                        row.update(validate_usage(read(usage), read(req), opened,
                                                  datetime.now(timezone.utc)))
                    except (ValueError, TypeError, AttributeError, KeyError, OSError, OverflowError):
                        # A bad receipt cannot cause another expensive model call.
                        row["usage_source"] = "invalid"


class StudyBridge(ChatBridge):
    """Measure host handoff time, including queue wait, separately for each role."""

    def __init__(self, root):
        super().__init__(root)
        self.measurements = []

    def for_role(self, role):
        super().for_role(role)  # same role-name validation as the branch bridge
        return TimedRole(self, role)


class StudyGraph(TradingAgentsGraph):
    """Use the native pending resolver with private memory and no provider fetch."""

    def __init__(self, folder, bridge, window):
        cfg = dict(DEFAULT_CONFIG, results_dir=str(folder), data_cache_dir=str(folder),
                   memory_log_path=None, checkpoint_enabled=False)
        previous = get_config()
        try:
            super().__init__(config=cfg, chat_bridge=bridge)
        finally:
            set_config(previous)
        self.window = window
        self.study_config = {"memory_log_path": str(folder / "study.md")}
        self.memory_log = TradingMemoryLog(self.study_config)
        self.reflector = Reflector(bridge.for_role("reflection"))

    def propagate(self, *args, **kwargs):
        raise RuntimeError("The memory study accepts only an audited transcript")

    def _fetch_returns(self, ticker, trade_date, holding_days=5):
        window = self.window
        require((ticker, trade_date, holding_days) == (SYMBOL, window["start"], window["sessions"]),
                "Unmatched observation")
        return window["returns"][SYMBOL], window["alpha"], holding_days

    def prepare(self, target):
        self.memory_log.store_decision(SYMBOL, self.window["start"], SEED)
        self._resolve_pending_entries(SYMBOL)
        # Reopen from disk, separating the writing run from subsequent consumers.
        self.memory_log = TradingMemoryLog(self.study_config)
        entry, = self.memory_log.load_entries()
        require(not entry["pending"] and entry["holding"] == "5d" and entry["reflection"]
                and entry["ticker"] == SYMBOL and entry["date"] == self.window["start"]
                and entry["decision"] == SEED, "Invalid reflection readback")
        # Simulated clock for this example only. No model existed on that date.
        receipt = dict(benchmark="SPY", basis="adjusted_close", simulated=True,
                       entry_sha256=entry_digest(entry), end=self.window["end"],
                       available_at=self.window["end"] + "T23:59:59+00:00")
        publish(Path(self.study_config["memory_log_path"]).with_suffix(".receipt.json"), receipt)
        receipts = {(SYMBOL, entry["date"]): receipt}
        text = context_as_of(self.memory_log, receipts, SYMBOL, target, allow_simulated=True)
        require(text and not references(text), "Missing lesson or escaped reference")
        return "Hypothetical training example only. Use current evidence for factual claims.\n" + text


def run_study(record, packets, window, folder):
    require(record["ticker"] == SYMBOL and window["end"] < record["cutoff"]
            and window["sessions"] == 5, "Unmatched study window")
    folder.mkdir(mode=0o700, parents=True, exist_ok=False)
    with research_run(record["cutoff"], {"output_language": "English"}) as baseline:
        state = replay(record, packets, baseline)
    bridge = StudyBridge(folder / "queue")
    graph = StudyGraph(folder, bridge, window)
    with research_run(window["end"], graph.config) as first:
        first.symbol = SYMBOL
        past = graph.prepare(record["cutoff"])
    with research_run(record["cutoff"], graph.config) as run:
        run.symbol = SYMBOL
        run.evidence, run.price_check = record["evidence"], record["price_check"]
        run.audit = [a for a in baseline.audit if a["role"] != "Portfolio Manager"]
        state["past_context"] = past
        # The prior PM's answer is never provided to the new decision maker.
        del state["final_trade_decision"]
        state["risk_debate_state"]["judge_decision"] = ""
        node = guarded_manager(agents.create_portfolio_manager(bridge.for_role(MANAGER)), ANALYSTS)
        result = node(state)
        text = result["final_trade_decision"]
        require(len(run.audit) == 12 and run.audit[-1]["role"] == "Portfolio Manager",
                "Missing portfolio manager audit")
        decision = parse_rating(text)
        require(decision == "Wait" or not run.wait_reasons, "Failed evidence gate")
        if decision != "Wait":
            graph.memory_log.store_decision(SYMBOL, run.day, text)
        pending = TradingMemoryLog(graph.study_config).get_pending_entries()
        require(len(pending) == int(decision != "Wait") and
                all(e["decision"] == text and e["date"] == run.day for e in pending),
                "Pending entry mismatch")
        report = dict(
            scope="Software exercise only. Hypothetical history and frozen evidence.",
            source_run=record["id"], baseline=baseline.id, restored_roles=len(baseline.audit),
            matched_requests=sum(map(len, packets.values())), original_rating=record["decision"],
            hypothetical=window, reflection_run=first.id, manager_run=run.id, decision=decision,
            wait_reasons=run.wait_reasons, manager_audit=run.audit[-1],
            pending=len(pending), measurements=bridge.measurements,
        )
        publish(folder / "report.json", report)
        return report


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("archive", type=Path)
    parser.add_argument("sha256", help="Digest of the selected private journal")
    parser.add_argument("--closes", type=Path, help="JSON rows with day, NVDA and SPY adjusted closes")
    parser.add_argument("--output", type=Path, help="A NEW private directory for the live exercise")
    args = parser.parse_args()
    if bool(args.closes) != bool(args.output):
        parser.error("--closes and --output must be provided together")
    record, packets = load_verified(args.archive, args.sha256)
    if not args.output:
        with research_run(record["cutoff"], {"output_language": "English"}) as baseline:
            replay(record, packets, baseline)
            print(json.dumps(dict(source_run=record["id"], restored_roles=len(baseline.audit),
                                  matched_requests=sum(map(len, packets.values())))))
        return 0
    quotes = args.closes.read_bytes()
    window = dict(outcome(json.loads(quotes), record["cutoff"], SYMBOL), sha256=digest(quotes))
    report = run_study(record, packets, window, args.output)
    print(json.dumps(report, indent=2))
    return 2 if report["decision"] == "Wait" else 0


if __name__ == "__main__":
    raise SystemExit(main())
