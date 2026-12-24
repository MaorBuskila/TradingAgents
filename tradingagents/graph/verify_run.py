"""Run the native graph in isolation, with real model and data clients.

Explicit invocation may incur provider charges. A validated Wait is not a
successful investment decision. Exit 2 denotes a completed but withheld run.
"""
import argparse
import json
from pathlib import Path
from tempfile import mkdtemp

from tradingagents.dataflows import rsi_cache
from tradingagents.dataflows.research_run import today
from tradingagents.default_config import DEFAULT_CONFIG
from tradingagents.graph.trading_graph import TradingAgentsGraph


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("symbol")
    parser.add_argument("--day", default=today())
    parser.add_argument("--chat-queue", type=Path,
                        help="Use a new workspace queue for delegated ChatGPT roles instead of provider clients")
    parser.add_argument("--provider", default=DEFAULT_CONFIG["llm_provider"])
    parser.add_argument("--quick")
    parser.add_argument("--deep")
    parser.add_argument("--price-check", type=Path,
                        help="Trusted JSON reconciliation: symbol, day, verified, sources")
    parser.add_argument("--live-inputs", type=Path, help="NVDA collector JSON and matching snapshot.json directory")
    parser.add_argument("--quality-inputs", type=Path, help="v22.7 research inputs.json (isolated review only)")
    parser.add_argument("--panel-inputs", type=Path, help="v22.8 research inputs.json (isolated review only)")
    parser.add_argument("--v23-db", type=Path, help="Read-only archived v23 pilot ledger")
    parser.add_argument("--v23-snapshot", help="Pinned archived SHA-256 snapshot ID")
    args = parser.parse_args()
    if args.v23_db is not None or args.v23_snapshot is not None:
        if not all((args.v23_db, args.v23_snapshot, args.panel_inputs, args.chat_queue)):
            parser.error("v23 requires --v23-db, --v23-snapshot, --panel-inputs and --chat-queue together")
    if args.panel_inputs and (args.price_check or args.live_inputs or args.quality_inputs):
        parser.error("--panel-inputs supplies its own price and research evidence")
    if args.quality_inputs and (args.price_check or args.live_inputs):
        parser.error("--quality-inputs supplies its own price and research evidence")
    if args.live_inputs and (args.price_check or args.symbol.upper() != "NVDA"):
        parser.error("--live-inputs computes its own NVDA price check")
    check = json.loads(args.price_check.read_text()) if args.price_check else None
    folder = Path(mkdtemp(prefix="maor-verification-"))
    cfg = dict(DEFAULT_CONFIG, results_dir=str(folder), data_cache_dir=str(folder),
               memory_log_path=None, checkpoint_enabled=False, rsi_force_reoptimize=True,
               llm_provider=args.provider, quick_think_llm=args.quick or DEFAULT_CONFIG["quick_think_llm"],
               deep_think_llm=args.deep or DEFAULT_CONFIG["deep_think_llm"])
    original = rsi_cache._DB_PATH
    try:
        rsi_cache._DB_PATH = folder / "rsi.db"
        bridge = None
        if args.chat_queue:
            from .chat_bridge import ChatBridge
            bridge = ChatBridge(args.chat_queue)
        inputs = None
        if args.live_inputs:
            from tradingagents.dataflows.nvda_inputs import NvdaInputs
            inputs = NvdaInputs(json.loads((args.live_inputs / "live.json").read_text()),
                                json.loads((args.live_inputs / "snapshot.json").read_text()),
                                args.day, folder)
        if args.quality_inputs:
            from tradingagents.dataflows.dq_inputs import QualityInputs
            inputs = QualityInputs(json.loads(args.quality_inputs.read_text(encoding="utf-8")), folder)
        if args.v23_db:
            from tradingagents.dataflows.dq_v23 import SnapshotInputs
            inputs = SnapshotInputs(args.panel_inputs, folder, args.v23_db, args.v23_snapshot,
                                    args.symbol.upper(), args.day)
        elif args.panel_inputs:
            from tradingagents.dataflows.dq_v228 import PanelInputs
            inputs = PanelInputs(json.loads(args.panel_inputs.read_text(encoding="utf-8")), folder)
        graph = TradingAgentsGraph(config=cfg, chat_bridge=bridge)
        state, decision = graph.propagate(args.symbol.upper(), args.day, price_check=check, inputs=inputs)
    finally:
        rsi_cache._DB_PATH = original

    path, = folder.rglob("run_*.json")
    log = json.loads(path.read_text(encoding="utf-8"))
    if args.v23_db:
        inputs.verify_run(log, args.chat_queue)
    latest, = folder.rglob("full_states_log_*.json")
    if (log["decision"] != decision or log["state"] != json.loads(latest.read_text(encoding="utf-8"))
            or state["final_trade_decision"] != log["state"]["final_trade_decision"]
            or len({a["role"] for a in log["role_audit"]}) != 12):
        raise RuntimeError("Incomplete role audit or inconsistent run logs")
    print(json.dumps({"path": str(path), "decision": decision, "reasons": log["wait_reasons"],
                      "role_calls": len(log["role_audit"]), "evidence": len(log["evidence"])}))
    return 2 if decision == "Wait" else 0


if __name__ == "__main__":
    raise SystemExit(main())
