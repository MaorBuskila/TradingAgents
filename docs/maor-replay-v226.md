# v22.6.4 | Running the six-arm replay

The [protocol](maor-v226-protocol.md) at 9c78944 preceded this experiment. Only the 2026 panel is primary. Read the [score design](maor-features-v226.md) and [trade calibration](maor-optimizer-v226.md) before comparing arms. The separate [memory study](maor-memory-v226.md) never contributes a model input. All outputs go to a new, private path outside the checkout.

## Reproduce

Use Linux, Python 3.12 and the project dependencies from [v22.4.5](maor-dt-v2245.md), including pandas 2.3.3, NumPy 2.3.5, exchange-calendars 4.13.4, pyarrow 25.0.1, scikit-learn 1.8.0 and XGBoost CPU 3.5.0. Set PIT to the private input directory and OUT to a new destination. PIT needs the pinned membership and pricing Parquets, DGS3MO.csv and settlements.csv.

```sh
set -eu
export OPENBLAS_NUM_THREADS=1 OMP_NUM_THREADS=1 MKL_NUM_THREADS=1
python scripts/panel_v226.py "$PIT" "$OUT/panels" --workers 5
python scripts/replay_v226.py "$PIT" "$OUT/panels" "$OUT/results"
python -m pytest -q tests/test_sniper_features_v226.py tests/test_sniper_optimizer_v226.py tests/test_replay_v226.py tests/test_memory_ab_v226.py
```

Use `--years 2026` on both commands to evaluate the new panel alone. To replay without fitting, substitute the supplied panels directory in the second command. Replay needs the membership, rates and settlements files only. The input hashes identify private data snapshots. Replaying the forecasts checks the gates and trade accounting, while a full refit checks whether the probabilities can be reproduced. Use only a trusted package and verify its manifest.

## Outputs

* Within each panel, draw.csv contains all 100 sampled slots. audit.json records exclusions, fit boundaries, fold geometry, thresholds and the selected thresholds' validation performance. panel.parquet has daily prices and separate probabilities, grade gate, ATR and final flag for each arm. A missing training window keeps all prices and flags for the slot empty. Test gaps suppress subsequent signals. SPY.csv supplies the passive and approximate exposure controls.
* Within each result, metrics.csv contains 15 paths per cost and scenario. The six strategies each have a separate control keyed by the strategy name plus `_control`. The other three paths are cash, the eligible passive basket and full SPY. Risk statistics use the same lagged daily rate on all paths, including the full SPY path. Annualization of partial periods is descriptive only.
* equity.csv contains daily closing wealth, planned exposure and cash inputs for the primary cost. trades.csv has completed trades. sleeves.csv covers eligible stocks. Account for the remaining slots by accruing cash. The zero_exit scenario is a write-off stress for holdings stranded by loss of coverage, including documented acquisitions.
* bootstrap.csv reports paired, annualized arithmetic daily spreads. decision.json applies the predeclared rule to the combined candidate. A stored false value in a historical year also marks its ineligibility for selection. Compare returns inside a given year only. Do not compound these noncontiguous samples or select a new winner from the exploratory arms.
* The three benchmarks measure different risks. Planned-exposure SPY can rebalance at the open and cannot track the intraday exits or individual-stock risk of a model portfolio. Equal starting sleeves drift between trades. Cash return is an assumed proxy for interest on idle balances. The reconstructed membership, retroactive adjustments and missing training histories can all bias estimates.
