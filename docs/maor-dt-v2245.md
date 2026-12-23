# Annual DT research | v22.4.3–v22.4.5

The development harness is offline. It never calls an app, schedule, model endpoint or broker. The original [selection rule and acceptance criteria](maor-v2245-protocol.md) preceded evaluation. Historical data, computed thresholds, transaction logs, stored responses and portfolio values stay outside Git.

## Run one study and one holdout

Use Linux with Python 3.12, pandas 2.3.3, NumPy 2.3.5, XGBoost CPU 3.5.0, scikit-learn 1.8.0, exchange-calendars 4.13.4 and pyarrow. Install the core project runtime including yfinance and stockstats. For tests install pytest, pytest-timeout and provider adapters. Avoid pandas 3 because the inherited feature builders use pandas 2 behavior.

Set PIT to a private directory containing prices.parquet and membership_intervals.parquet from [the December 2026 research snapshot](https://github.com/Johnbrick123/sp500-data/releases/tag/snapshot-2026-12), DGS3MO.csv from [the Federal Reserve series](https://fred.stlouisfed.org/series/DGS3MO) and the reviewed settlements.csv from the verification package. Set OLD to the extracted v22.4.2 archive containing market/ and inputs/. OUT must be a new private path. A changed archive or rule calls for a separately labeled study. Keep working directories outside the repository.

```sh
set -eu
export OMP_NUM_THREADS=1 OPENBLAS_NUM_THREADS=1
for phase in study holdout
do
  extra=""
  if [ "$phase" = holdout ]; then extra=--holdout; fi
  python scripts/fit_v2244.py "$PIT" "$OLD" "$OUT/fits" --phase "$phase" --workers 5
  python scripts/tape_v2244.py "$PIT" "$OLD" "$OUT/fits" "$OUT/$phase/tape" $extra
  for group in historical fixed
  do
    python scripts/replay_v2245.py "$OUT/$phase/tape" "$PIT/DGS3MO.csv" "$PIT/settlements.csv" "$OUT/$phase" "$group"
  done
done
python scripts/assess_v2245.py "$OUT/holdout" "$PIT/settlements.csv"
python -m pytest -q tests/test_maor_pit.py tests/test_v2245.py tests/test_backtest_v2242.py
```

## Data and investment rules

* Each year the historical cohort has 100 slots picked from reconstructed previous year-end membership. Keep the full security ID for joins. Draw once without refilling. An incomplete eight-year window, missing OHLCV, impossible bar or nonpositive volume leaves the sleeve in cash for all three stock portfolios. A stop in coverage during the test disables new signals from that point on. An order without an opening print expires. An active position with a temporary interruption exits on the first subsequent valid open. The passive position continues. All issuers are reassigned equal capital yearly after year-end liquidation. This is a sample of an index with reconstructed membership and revised prices. It cannot guarantee vintage coverage, especially for failed companies.
* On permanent coverage loss, carry the last mark while awaiting consideration. At the documented date use cash plus the stock leg valued in the target's final price basis. The table has symbol, last_date, date, price, cash, ratio, acquirer, stock_price, quote_date, effective, source, notes, quote_source and adj_factor. The pinned cases have a final adjustment factor of one. Apply the normal liquidation charge. An unresolved year-end mark is labeled as such. The zero_exit stress writes the entire stranded holding down to zero.
* The fixed sample is a continuity check. For 2008–2024 it uses the original archive, unbroken holdings across year boundaries, identical trading dates, the corrected RSI tape and the older SPY series. The 2008 fit starts a session late in this archive. For 2025 all models use a single later archive for training and testing. Both holdouts begin in cash. Holdings and signals do not cross from the study into 2025.
* Gate on both native classifier thresholds and the original macro or grade filter. Use isolated empty optimization caches and no historical sentiment. Model B uses the first training block. Each year confirm the native cutoff prediction and verify feature prefixes against the extended series. Legacy Sniper uses two algebraically equivalent MACD votes and an extra weekly shift. Calibration ranks thresholds by the optimizer's one-bar proxy. Its label checks a target before a stop on ties. Simulation deliberately uses actual next-open entry and adverse order on ties. Changing these research choices would require a fresh holdout.
* Rates use the last DGS3MO observation strictly preceding the prior close, via ACT/365. This approximates idle-cash interest, with no guaranteed broker yield. Interest affects only available closing cash. Net opening fees are calculated before fractional units. The matched SPY weight uses previous closing wealth for all carried and planned exposures, including a scheduled order that fails to fill. It does not reproduce each intraday exit or individual stock risk. Buy and hold SPY remains continuous across calendar years.
* Every path has the same starting capital and five cost levels. main at 5 bp is primary. Scenarios zero_cash, zero_exit and target isolate cash income, terminal consideration and the optimistic intraday sequence. FTV and KHC cash substitutions are post-hoc data checks only. The results are hypothetical, before taxes and unconstrained by market depth or minimum commission.

## Audit

Metrics include total net return, CAGR (252 sessions), drawdown from closing peaks including starting capital, recovery length in sessions from the peak, sample Sharpe and downside-RMS Sortino based on daily excess over the same cash proxy. Undefined ratios and unrecovered peak lengths are blank. Annual figures restart risk measurement at the previous year-end. The reported exposure is prior-close planned weight. Trade count includes both winning and losing round trips. The equity, trades and sleeves files cover the central cost. Costs and interest in metrics cover every scenario. A blank trade count for a reference is intentional.

The primary statistic is terminal spread in percentage points. Bootstrap intervals are for annualized arithmetic mean daily spread, a different quantity. Twenty-session paired blocks preserve some serial dependence. Five and sixty are sensitivity checks. A single historical year is a weak test of persistence. decision.json applies the original conjunction of checks. Only historical.sniper is primary. Results do not trigger promotions.
