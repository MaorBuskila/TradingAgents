# Daily price validation and action diagnostics

The opt-in helpers in `tradingagents.dataflows.dq_prices` work on supplied data only. Existing sites, production adapters, default model thresholds and scheduled jobs use their original paths.

## Whole-bar checks

```python
from tradingagents.dataflows.dq_prices import assess

result = assess(bars, history, symbol=ticker, day=latest_closed_session,
                as_of=snapshot_time, levels=known_levels,
                position=existing_long_or_none)
```

Use a local ISO date for the last completed XNYS session, a timezone-aware ISO timestamp for the evaluation clock, and a chronological history containing at least 210 **prior** sessions. Each row needs date, open, high, low and close, with volume for full diagnostics. For each current quote also include symbol, source, family and an aware fetched_at timestamp. Use a consistent raw USD regular-session basis. Prices must be positive, finite and within the daily range. The optional basis, currency and session fields default to raw, USD and regular. If those defaults cannot be substantiated, withhold the input. A missing volume leaves the volume-based score unavailable.

The clock must follow the exchange close, including on short sessions. The next session must still be open or in the future, and the elapsed time since the close must be at most 36 hours by default. This deliberately blocks old Friday and holiday data after the limit. A retrieved timestamp after the evaluation clock cannot be used. The caller must separately establish the as-of provenance, split consistency and independent checks for prior rows. The function checks their calendar continuity and bar shape.

The strict comparison uses a maximum difference of 0.015 USD **per OHLC field** with decimal subtraction. Passing needs a unique mutually agreeing group with at least two distinct declared families. Multiple views of one source cannot form a quorum by themselves. Source families are caller declarations. If upstream lineage is unavailable, independent publishers do not establish independent exchange feeds. The first member of a verified price group identifies one complete row. A conflicting pair, two groups or an ambiguous bridge cannot be combined. All valid observations, including outliers, enter the sensitivity check.

| Status | Meaning |
| --- | --- |
| verified | A strict group exists, the declared source families and volume history suffice, and no monitored decision state changes. Only this status can pass the price input gate. |
| partial | Coverage is incomplete, repeated, invalid or from a single family. |
| conflict | A strict conflict, outsize price difference or decision sensitivity requires review. |
| blocked | The clock, input history or request is invalid, or no usable current quote remains. |

The gate is `pass`, `diagnostic_only` or `wait`. When the price quorum fails, a stable, complete comparison across publisher families may be labeled diagnostic only. Its actionable flag stays false. The diagnostic limit requires both 5 basis points or less in each price field relative to its lowest quote and an absolute spread at most 10% of the smallest ATR. These conservative experimental limits do not relax the strict threshold. A valid group with a contradictory outlier can also be blocked by monitored decision changes.

## Impact on decisions

Every source is appended separately to the same prior history. The checks include RSI14 with 30/70 thresholds, MACD histogram direction, price relative to 20/50/100/200-session simple averages, prior 20-session extrema, volatility regime, volume burst, VWAP, the native Sniper scores, 5-point grade gates, EMA-cross action, and the native stop and profit targets on a buy or sell. An ATR14 spread changing the 1.5 ATR distance by more than 0.015 USD triggers review. RSI and ATR levels are retained before display rounding. The original Maor technical settings apply without cache reads. This test does not estimate DT probabilities, infer an agent recommendation, or evaluate intraday execution quality.

Optional levels map distinct names to known USD prices. A source-dependent change in opening side, closing side or intraday touch is material. To test an existing long position, provide stop and target prices known before the open. Gaps fill at the open, and an ambiguous dual touch prioritizes the stop. Any change of fill, exit, monitored action, grade score or other checked decision state blocks the gate. Without a position, no actual exit is inferred. Supply separate snapshots if different histories should also be tested.

## Corporate actions

```python
from tradingagents.dataflows.dq_prices import reconcile_action

audit = reconcile_action(previous, current, kind="cash_dividend", cash=dividend)
```

Both inputs have a close and an adjusted close (`adj_close`). Optional dates must be adjacent exchange sessions, and optional symbols must match. Retain the raw close for same-session OHLC agreement. This separate calculation compares the change in adjusted close to supplied terms. It never changes the selected bar.

- `split` expects a ratio of new shares per old share. For a raw prior close, the same-holder price factor is the new price times the ratio divided by the old price. Set prior_basis to `split_normalized` if the old series is already in new-share units. Its nominal old price is then explicitly marked reconstructed.
- `cash_dividend` compares the gross close-plus-distribution factor and the ex-dividend divisor convention. An optional externally motivated fraction of the distribution can be tested. A match to that alternative stays partial. A numeric match cannot identify the provider's tax method.
- `spinoff` expects an unscaled prior parent close, the child shares per parent share, and a contemporaneous child close. The economic mark includes the value of the child. A separate prior child quote can test a divisor-style adjustment. Fractional cash settlement, sale timing and tax basis are outside this calculation.
- `none` tests price-only changes. Simultaneous actions require separate handling. An unsupported event or bad input blocks the calculation.

The 0.05 basis point residual tolerance diagnoses rounding in the supplied examples. More than one matching convention or missing data yields a partial status. Here verified means the figures reconcile arithmetically. Provenance, dates and the issuer terms require separate evidence.

Use Python 3.12, pandas 2.3, exchange-calendars and the native Sniper dependencies. Run `python -m pytest -q tests/test_dq_prices.py tests/test_price_quality.py` from the repository root.
