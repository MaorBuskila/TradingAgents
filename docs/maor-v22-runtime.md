# v22.3 – offline Python feasibility

Run from the repository root in a clean development checkout. Use an isolated environment, empty data directory and synthetic symbols. Importing the cache modules initializes SQLite tables. The new tests redirect all writes inside test cases to temporary databases.

Tested on Python 3.12 with numpy 2.3.5, pandas 2.3.3, scikit-learn 1.8.0, xgboost-cpu 3.5.0, stockstats 0.6.15, yfinance 1.9.0 and langgraph 1.3.6. CPU-only smoke dependencies for a clean Linux venv:

```sh
python -m pip install numpy==2.3.5 pandas==2.3.3 scikit-learn==1.8.0 xgboost-cpu==3.5.0 stockstats==0.6.15 yfinance==1.9.0 langgraph==1.3.6 pytest pytest-timeout rich
python -m pytest -q -m "not integration" tests/test_maor_v22.py tests/test_sniper_dt_optimizer.py tests/test_sniper_indicators.py tests/test_sniper_composite.py tests/test_sniper_risk.py tests/test_rsi_dt_optimizer_wfo.py
```

54 passed, 2 network integration tests excluded. The new tests cover a single LangGraph RSI step, heuristic fallback, SQLite snapshots, indicator parity, optimizers, technical signals and XGBoost fitting and prediction using 2,000 generated bars. No live LLM, scheduled executor, production databases or Sites deployment was tested.

## Interpretation

- The daily cache policy is provisional. Only v22 snapshots with through_day at most seven calendar days old and recorded before the end of the requested UTC date qualify. This is a daily cutoff, not an intraday availability guarantee. Legacy latest-value rows remain inspectable. Consumers without an as_of argument still see the compatibility table.
- The RSI node uses the configured optimizer and distinguishes defaults, heuristic, computed and cached results. Failed optimizations do not populate the cache.
- Model B is frozen at the first training boundary. Each test fold starts after the label horizon. Both models can have the same training sample on the first fold. Sniper features use a snapshot available at the start of history or defaults, never today's parameters projected into earlier folds. Per-fold adaptive reoptimization is future work.
- RSI DT and Sniper DT recalibrate each run. Legacy thresholds lack sufficient provenance for reuse. This increases runtime. Metrics are for threshold calibration, not a final independent holdout. The forward metric uses the next bar's return. Technical Sniper and DT remain separate.
- Before rollout, verify real provider timestamps, independent holdout performance, scheduler persistence and resource budgets. Compare Python to v21 on identical dated inputs before any change to alerts.
