# v22.4 | Replaying the v21 close

This check runs offline. It reads files in a development checkout, redirects price inputs to completed sessions and imports Python in a temporary copy to isolate SQLite initialization. It produces files for manual review. There is no connection to the published service, its alerts, scheduled runs or any brokerage.

## Reproduce

Use the dependencies in [the offline runtime guide](maor-v22-runtime.md), Python 3.12, Node 24 and exchange-calendars 4.13.4. Use a clean checkout for tests because older modules initialize local caches at import. The comparison CLI isolates those imports itself.

Obtain the private inputs/series.json and read-only lib/market/engine.mjs from the v21 source at 4c55af6a2cf73b7a18b100ae382a727d91cc7cae. The script verifies the JS SHA-256 before running Node. Never commit the input series, site source, database or detailed logs. Use a new output directory.

```sh
python -m pip install exchange-calendars==4.13.4
python -m pytest -q tests/test_v21_compare.py
python scripts/compare_v21.py --engine "$V21/lib/market/engine.mjs" --series "$PRIVATE/inputs/series.json" --output "$PRIVATE/replay"
python scripts/summarize_v21.py "$PRIVATE/replay"
```

The series file is a JSON array. Each record has symbol, group, profile and bars. Each bar has date (ISO), open, high, low, close and volume. Match prices and volumes across engines. Each primary series must cover consecutive US equity dates. The optional stored field has the v21 closing snapshot with close, rsi [action, value], and sniper [action, bull, bear]. The script verifies those fields. The recent profile starts at the 80th observation. The long profile needs eight years before the first held-out date plus 252 evaluation sessions and 20 trailing sessions for outcomes.

Run either profile on its own with --profile recent or --profile long. The summary command uses a full run. It counts site rows for technical parity, archive and extended rows for held-out models. Secondary inputs such as audit or extended_audit are separate controls. Repeated primary symbol, date and model combinations fail aggregation. Exit 2 on technical discrepancies retains the differences. Broken inputs, stale stored values or a failed model check raise an error.

## Reading the result

- recent.csv contains the native technical outputs. v21 compute() and Python use the same ordered OHLCV prefix, default settings and empty optimization caches. RSI14 uses the inclusive 120 calendar days ending on the observed date. Sniper uses the full prefix, including its own RSI13, weekly delay, and original MACD weights. Six RSI fields and sixteen Sniper fields are compared at output precision. The report lists all discrepancies. Sensitivities use the entire prefix for RSI, or simulate a next-day morning timestamp in the Python loader. These comparisons isolate the date convention. The default live provider paths and optimized settings can still diverge.
- long.csv evaluates whether a technical BUY and an independent LONG coincide. v21 has no XGBoost endpoint. A zero flag means no LONG. It does not choose between HOLD and SELL. RSI DT requires both classifiers above threshold and price above EMA200. FinBERT is absent in historical replay, which the native code allows. Sniper DT requires both classifiers and a bull score of at least five. It does not require the technical crossover.
- report.json records input hashes, window widths, the original training output, native end-date predictions and sample limits. Training uses the original two XGBoost classifiers per strategy with a purged walk-forward calibration. Model weights, scaling and thresholds freeze before the first evaluated day. The replay checks its initial prediction against the native one and checks selected feature prefixes for future dependence. v21 receives the same expanding price history. The separate latest calculation refits through the last supplied session and never sets test thresholds.
- The outcome starts after the signal close. Count a target before a stop using the source's 10-session RSI horizon (+2 ATR, −1 ATR) or 20-session Sniper horizon (+1.5 ATR, −1 ATR). Keep simultaneous touches ambiguous in evaluation. The native training labels test the upper barrier first. Count signal days, including overlapping horizons. No portfolio sizing, friction, execution or independent-trade assumption is made. Archived adjustments may reflect later revisions. Data are historical, without proof of point-in-time availability.

## RSI calibration diagnostic

In the pinned development code, RSI DT starts validation after the ten-session purge but measures the end from the training boundary. A 20-session step consequently contains only ten test rows. The Sniper loop uses the test boundary. Keep the baseline intact. To measure this single difference, use a disposable copy of the same checkout and change just this expression in tradingagents/quant_ml/optimizers/rsi_dt_optimizer.py.

```diff
-        oos_end = min(is_end + oos_days, n)
+        oos_end = min(oos_start + oos_days, n)
```

Run the same command in that disposable copy with --profile long and a separate output directory. Compare the resulting files using the baseline checkout.

```sh
python scripts/summarize_v21.py "$PRIVATE/replay" --variant "$PRIVATE/fold_check"
```

The comparison requires matching input, JS and library versions and identical per-day probabilities, labels and non-RSI outputs. Only the RSI thresholds and LONG flags may vary. This is a sensitivity test on an examined sample. Require unseen sessions before changing thresholds or using a model to filter trading decisions.
