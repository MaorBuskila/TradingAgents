# Maor v22.1 – research baseline

The reference is MaorBuskila/TradingAgents at 0f50c66098a2dc5eabba15c6ae345e7200ec06e7. This branch is for development only. No production deployment or changes to scheduled jobs.

| Component | Reference path | Boundary |
| --- | --- | --- |
| Optimizers | tradingagents/quant_ml/optimizers | Daily parameters, ML calibration and validation |
| Signal calculation | tradingagents/quant_ml/signals | Technical signals are distinct from DT predictions |
| Storage | tradingagents/dataflows | Dated SQLite snapshots and compatibility views |
| Research graph | tradingagents/graph/setup.py | RSI preparation before selected analysts |
| Research execution | tradingagents/services/analysis_runner.py | Compare memory behavior with TradingAgentsGraph.propagate before integration |
| Agent prompts | tradingagents/agents | Maor remains the reference for roles, debate and decision flow |
| Personal UI | TradingAgents Sites v21, 4c55af6a2cf73b7a18b100ae382a727d91cc7cae | Unchanged until parity and review |

Upstream TauricResearch 1.0.3 is a design reference. No upstream sync, automatic parameter activation or trading is part of this branch.
