# v22.4.2 | Historical portfolio replay

The offline harness compares two frozen RSI DT signal series with buy and hold on the same dates and symbols. The optional SPY file enables a second passive benchmark and a daily exposure control. All outputs are local. There is no broker, service, scheduled job or live cache dependency.

## Run

Use Python 3.12, NumPy 2.3.5, pandas 2.3.3, exchange-calendars 4.13.4 and pytest. The command takes a CSV and a fresh output directory. The optional reference CSV has one instrument named SPY.

```sh
python -m pytest -q tests/test_backtest_v2242.py
python scripts/backtest_v2242.py "$DATA/daily.csv" "$OUTPUT" --spy "$DATA/spy.csv"
```

Provide one row per symbol and XNYS session in ascending order within each symbol. All symbols must have identical date coverage. Missing sessions, duplicates, invalid prices and nonbinary inputs fail validation. Check the expected first and last sessions against your research plan before running.

| Field | Meaning |
|---|---|
| symbol, date | Uppercase ticker and ISO date of a completed US session |
| open, high, low, close | Positive OHLC in one consistent adjusted price basis |
| atr | Positive ATR14 in price units available at the signal close |
| old, new | Zero or one after both model thresholds and the EMA200 condition |

SPY only needs the first two rows of fields. Additional columns are ignored. Keep pricing data, logs, fitted parameters and private inputs outside the repository.

## Signal provenance

The validation package supplies frozen inputs, a driver to rebuild them, source hashes, model cutoffs and a separate accounting check. The two reference revisions are v22.4 at `19abf472bcb53ffb041a720d67cebeabfee7eb58` and v22.4.1 at `0b26e092da660f74be0cd502e66f98bb8699e0bb`. Use their native RSI DT trainers on the same rolling eight-year lookback through the last close of the preceding year. Keep a ten-session label purge in each calibration fold. Freeze classifiers, scaling and thresholds for the following year. Current-day news is excluded from historical inputs. An externally supplied CSV must independently meet these timing requirements.

## Execution and costs

- Assign equal independent portions of a hypothetical USD 100,000 to the symbols at inception. Fractional shares are allowed. Proceeds stay with the same symbol. Cash earns zero. No leverage, shorts, taxes, distributions added to already adjusted prices or periodic rebalancing.
- An eligible close while flat schedules the next open. Allocate all available cash including the purchase charge. Ignore signals during open positions. The exit day's close may schedule another entry on the next session. The last signal has no subsequent entry.
- Freeze ATR at the signal close. Anchor the stop one ATR below the actual opening fill and the target two ATR above it. This differs from a signal-day barrier study that anchors at the preceding close. Check the open for gap exits before the intraday range. If both barriers are touched in the same bar with unknown order, take the stop first. Otherwise exit on the tenth close including entry day or the final close, whichever comes first.
- Passive portfolios buy on the first open and exit on the last close. For every portfolio, charge 0, 1, 5, 10 or 25 basis points of traded notional per side. The central five-point assumption combines execution friction and fees. It is a scenario, with no modeled order book, market impact or minimum ticket fee.
- For each active variant, the SPY control uses the previous close's wealth weights of positions still held or scheduled to enter. Rebalance SPY to their combined weight on the open, charging on net turnover. Hold to the next open with final liquidation at the last close. This captures approximate planned market exposure. Intraday exits, gaps, stock-specific risks and cost netting can still differ.

## Reading the CSVs

- `metrics.csv` includes terminal value, net return, CAGR using sessions divided by 252, signed maximum peak-to-trough drawdown at closes including starting equity, annualized volatility and an annualized Sharpe ratio. Sharpe uses all arithmetic daily returns including cash days, sample standard deviation, a zero risk-free rate and a zero convention for zero volatility. The annualizer is the square root of 252.
- `cost` sums actual simulated fees on both legs in dollars. `drag_pp` compares terminal returns against the zero-cost simulation and includes compounding. `exposure_pct` is the mean share invested at each open after purchases and before exits.
- `equity.csv` gives daily closes. `years.csv` partitions a continuing account by year. Each annual drawdown starts from the preceding year-end value. `symbols.csv` gives the five-point results by symbol. `trades.csv` records every closed position with its timing and net P&L.
- `target_first.csv` repeats the active simulations under favorable ambiguous fills at five basis points. `spy_controls.csv` and `spy_daily.csv` contain the optional exposure controls. `manifest.json` records input hashes, symbols and the common date range.

A fixed group of long-lived companies is subject to survivorship and selection bias. Adjusted series may include later revisions. Review the passive baseline, exposure, concentration and cost sensitivity together before interpreting any return differences.
