# Sniper DT execution calibration · v22.6.2

The experiment is opt-in. It runs on screened, chronologically ordered, adjusted daily bars in a fresh worker with empty parameter caches. No scheduled, graph or site path imports the calibration script. The full native code remains the baseline.

## Comparisons

| Arm | Feature changes | Labels and threshold objective |
| --- | --- | --- |
| baseline | None | Native |
| macd | Single MACD vote | Native |
| weekly | Last completed calendar week | Native |
| features | Both feature changes | Native |
| execution | None | Net-positive trade and compounded net return |
| combined | Both feature changes | Net-positive trade and compounded net return |

All arms use two XGBoost classifiers, the original 20 ML inputs, the native grade veto at 5/10 and two strict probability cutoffs. The feature variants change scores or the weekly input inside the model as well as the veto where applicable. See [the feature tests](../tests/test_sniper_features_v226.py). The comparison between execution and baseline changes the training labels and the threshold objective together. The separate effects of these two changes cannot be inferred from these arms.

## Training convention

A decision at close *t* enters at the open of *t+1*, using the ATR14 measured at *t*. The target is entry plus 1.5 ATR and the stop is entry minus one ATR. Test the entry bar and up to 19 more sessions. An opening gap through either barrier fills at that open. If both barriers are otherwise touched in a session, take the stop first. Absent a hit, exit at the close of the twentieth session. Include a 0.05% fee at each end. The net return on a fully funded trade is

```
exit_price * (1 - 0.0005) / (entry_price * (1 + 0.0005)) - 1
```

Each eligible training close gets a hypothetical label, one when this return is strictly positive, zero otherwise. A profitable timeout counts. A small gross gain can become a net loss. Exclude the final 20 training closes even if an early exit would already have been observed. The native four arms keep their original close-anchored target labels and ranking by one-bar Sharpe.

After 210 warm-up sessions, each fold trains on 750 eligible closes, skips 20 and predicts the next 60. Advance the start by 60. The final training signal in a fold can see at most the last bar before its validation starts. Model B and its scaler only use the first 750 labeled rows. Model A gets a fresh scaler and fit each fold and a final fit on the most recent 750 mature rows. Both are frozen before scoring the evaluation period. The worker also checks the training prefix against the extended feature history.

For the two execution-aware arms, combine validation predictions in order and evaluate all 16 ordered pairs drawn from 0.50, 0.55, 0.60 and 0.65. Enter at most one position per name at a time. Ignore intervening signals until the exit session, when the close can signal another entry for the next open. Keep positions across validation fold boundaries. All outcomes, including exits after the final validation signal, are fully inside training. Rank pairs by the product of one plus each realized net return. The first pair in ascending nested order wins ties. Zero trades produce zero return. There is no minimum trade count or extra cash alternative. A small number of trades can therefore determine a cutoff.

Idle balances earn no interest in threshold selection. Neither benchmark tracking nor annual liquidation is part of that objective. The outer portfolio test accounts for interest, costs, horizon boundaries and data interruptions separately. It does not feed back into training. Per-symbol returns from threshold selection are in-sample diagnostics for the chosen pair.

## Use and verification

Start a fresh Python process with the repository's scripts directory on the module path. Use the same training dependencies as [v22.4.5](maor-dt-v2245.md). The code expects the caller to screen for complete calendars and pass the contiguous valid prefix of the evaluation bars. Both frames use Date, Open, High, Low, Close and Volume.

```python
from fit_v2244 import setup
from sniper_optimizer_v226 import predict_variants

setup()
by_arm = predict_variants(train, test, symbol)
daily, audit = by_arm["combined"]
```

The capture helper temporarily intercepts native data and model factories. Use a separate process per worker. Daily arrays include probabilities, grade, ATR and final flag. Each audit records the training cutoff, last mature label date, fold geometry, cutoff pair, signal count, actual non-overlapping trades, wins and net validation return as a fraction. For native arms the trade statistics are computed **after** the optimizer has selected its pair. No evaluation return participates in selection.

Run `python -m pytest -q tests/test_sniper_optimizer_v226.py` from the project root. The tests independently replay trades through the v22.4.5 ledger, exercise adverse fills, purging and cross-fold locking, and verify baseline parity and unchanged fitted audits for empty, shortened and full evaluation frames.
