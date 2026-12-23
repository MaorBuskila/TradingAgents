# v22.6 | Frozen comparison before the new replay

Base 5f1ea4e. This protocol is fixed before evaluating the new panel. It is an offline retrospective experiment. It cannot establish prospective performance. No changes to the active site, scheduled runs, default optimizer or broker.

## Sample

Use the December 2026 [research snapshot](https://github.com/Johnbrick123/sp500-data/releases/tag/snapshot-2026-12) and [DGS3MO](https://fred.stlouisfed.org/series/DGS3MO) from v22.5 with the same SHA-256 checks. Use the previous year's last XNYS close, start inclusive and end exclusive for index membership. Keep the original ticker with suffix for joins.

* The primary test covers the first session of 2026 through 2026-11-30, the archive endpoint. Exclude the v22.5 fixed 40, all names drawn in its 2025 annual sample, AMD, IONQ, RKLB and LEU. Compare base symbols after dropping a trailing dash and six digits. This avoids previously studied 2026 stocks and excludes last year's panel. It does not imply ignorance of market conditions or that issuers never appeared in older years.
* Pick the first 100 eligible membership labels sorted by SHA-256 of maor-226/2026/{base-symbol} with the full ticker breaking ties. Do not replace missing histories. For context, replay the same v22.5 annual selections for 2008, 2020, 2022 and 2025 separately. These four diagnostic years have already been studied. Restart each year from cash and never concatenate across gaps.
* Retain the eight-year training window through the previous close, purged by 20 sessions. As before, incomplete training data leave a slot in cash. Stop new signals at the first invalid test bar. Use prior settlement data when applicable. For new permanent gaps, include documented consideration if available and otherwise show the last mark explicitly. Stress unresolved positions at zero. Exceptionally corrected prices or mappings require separate disclosures. Use raw volume and adjusted OHLC as before. No historical sentiment.

## Six arms

1. baseline uses the untouched Maor development Sniper DT.
2. macd counts only one of the two equivalent MACD votes in each score, scaling nine votes to ten. The numeric inputs outside the composite remain unchanged.
3. weekly uses the last completed calendar week, including shortened weeks, without the extra shift.
4. features combines both score corrections.
5. execution keeps the native features and fits binary labels to profitable round trips after costs. Rank the existing 4 by 4 threshold grid by compounded non-overlapping net trade returns on successive purged training validation folds. Keep the first grid pair on ties.
6. combined uses both corrected features and the execution calibration. This is the only primary candidate.

Preserve the native dual XGBoost learners, training and validation geometry, strict probability cutoffs and score veto of at least 5. Use prior-close ATR14, next-open entry, target +1.5 ATR, stop -1 ATR, open on gaps, adverse intraday ties, close after at most 20 sessions. Trades may close on the entry session. Use 5 bp on each leg for execution calibration. No retuning after observing the test.

## Evaluation

Use USD 100,000 split equally, no leverage, lagged cash interest, closing drawdown, excess Sharpe and planned-exposure SPY as defined in [the earlier protocol](maor-dt-v2245.md). Compare full SPY, a passive sample and cash separately. Report 0, 1, 5, 10 and 25 bp per side and zero interest at 5 bp. Mark-to-market and approximate exposure matching have limitations. No tax, minimum commission or market impact.

For combined to warrant more testing it must beat **both** baseline and its own SPY control on net terminal return at 5 and 10 bp, have higher excess Sharpe and no deeper drawdown at 5 bp, and have positive lower 95% paired bounds for annualized arithmetic daily spread against both at 5 bp. Use 10,000 circular 20-session block draws, seed 2245, with 5 and 60 sessions for sensitivity. All other arms and dates are diagnostic. Unknown results fail closed. Even a pass does not enable deployment.

## Memory

In parallel, run paired research exercises on AAPL, MSFT and NVDA with matching pre-2026 evidence. Require five subsequent matched XNYS closes and an as-of time. Change only the presence of the scoped experimental memory in each pair. Record decisions, citation coverage, elapsed time and available usage metadata. Disclose any hypothetical decision, missing receipts or non-independent responders. No live order or journal write.
