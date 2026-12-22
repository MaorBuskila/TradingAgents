"""RSI graph step, also runnable offline without a LangGraph runtime."""
import logging

from tradingagents.dataflows.rsi_cache import get_rsi_params, upsert_rsi_params


def create_rsi_optimizer_node(config=None):
    cfg = config or {}
    provider = cfg.get("rsi_optimizer_provider", "algo")
    train = cfg.get("rsi_training_days", 180)
    test = cfg.get("rsi_test_days", 90)
    model = cfg.get("quick_think_llm", "") if provider == "llm" else ""

    def node(state):
        ticker = state["company_of_interest"].upper().strip()
        day = state["trade_date"]
        row = None if cfg.get("rsi_force_reoptimize") else get_rsi_params(ticker, as_of=day)
        if row and (row["training_days"], row["test_days"], row["optimizer_provider"], row["model_used"]) != (
            train, test, provider, model
        ):
            row = None
        source = "cache" if row else "computed"
        if not row:
            try:
                if provider == "llm":
                    from .rsi_optimizer_llm import run_llm_optimizer
                    row = run_llm_optimizer(ticker, day, is_days=train, oos_days=test,
                                            llm_provider=cfg.get("llm_provider"), llm_model=model or None)
                    if not row.get("llm_available"):
                        source = "heuristic"
                elif provider == "algo":
                    from .rsi_optimizer_algo import run_algo_optimizer
                    row = run_algo_optimizer(ticker, day, is_days=train, oos_days=test)
                else:
                    raise ValueError("Unknown RSI optimizer provider")
            except Exception as exc:
                logging.getLogger(__name__).warning("RSI unavailable for %s (%s)", ticker, type(exc).__name__)
                source = "unavailable"
                row = {"confidence": "LOW"}
            if source == "computed" and row.get("confidence") in ("HIGH", "MEDIUM"):
                upsert_rsi_params(
                    ticker=ticker, through=day, optimal_period=row["optimal_period"],
                    optimal_upper=row["optimal_upper"], optimal_lower=row["optimal_lower"],
                    is_sharpe=row["is_sharpe"], oos_sharpe=row["oos_sharpe"],
                    confidence=row["confidence"], regime=row.get("regime") or "unknown",
                    training_days=train, test_days=test, optimizer_provider=provider, model_used=model,
                )
        use = row.get("confidence") in ("HIGH", "MEDIUM")
        return {
            "rsi_optimal_period": row["optimal_period"] if use else 14,
            "rsi_optimal_upper": row["optimal_upper"] if use else 70.0,
            "rsi_optimal_lower": row["optimal_lower"] if use else 30.0,
            "rsi_oos_sharpe": row.get("oos_sharpe", 0.0),
            "rsi_is_sharpe": row.get("is_sharpe", 0.0),
            "rsi_confidence": row.get("confidence", "UNKNOWN"),
            "rsi_regime": row.get("regime") or "unknown",
            "rsi_from_cache": source == "cache",
            "rsi_source": source if use else "default:" + source,
        }
    return node
