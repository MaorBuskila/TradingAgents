# Dividend sensitivity · v22.8.1

Call `assess_adjustments(market, checks, primary, levels=..., position=...)` with the market receipt and unchanged v22.7 action checks. The module recomputes those checks and returns an action-specific result. All current-price, history, freshness, evidence and execution controls still apply.

- **Verified** means the action checks passed without a method ambiguity.
- **Warning** means the only uncertainty was between two full-cash adjustment formulas, both within 0.05 basis points. Every evaluated alternative preserved the tested closing decision and risk states.
- **Blocked** covers any other unresolved issue, a material sensitivity, or insufficient coverage. An inferred fraction of a dividend, a missing adjustment or an unexplained price jump stays blocked. More than six ambiguous events exceed this pilot's enumeration budget and remain blocked.

For previous close P, current close Q and cash D, compare gross returns (Q+D)/P and Q/(P−D). Anchor prices to the last close. For each possible method substitute the ratio of the observed adjusted return to the candidate return into all prior OHLC factors strictly before the ex-date. Keep volume and the current quote unchanged. Apply all substitutions jointly and include the original series. This preserves the other recorded adjustments.

For each target quote separately, run the same technical logic on each path. Compare RSI category, MACD side, moving-average crossings, volatility regime, Sniper score and action, orders, levels and position exits. Block cumulative OHLC differences or 1.5 times the ATR spread above USD 0.015. Return the maximum spread of holding-period returns across all starting sessions. The comparison tests dividend conventions on adjusted histories. It does not establish the vendor's internal algorithm, simulate past execution or certify intraday behavior. The price review separately checks disagreement among publishers.

In the December 22 pilot replay, eight ambiguous events yielded nine paths for NVDA, five for MSFT and nine for AAPL including observed baselines. Three quotes per symbol produced 69 evaluations. No decision state changed. The largest cumulative OHLC spread was USD 0.001884 rounded up. The previous v22.7 receipts and verdicts remain unchanged.

For [CRH](https://www.crh.com/investors/shareholder-center/dividends/) on March 6, 2026 the issuer reports USD 0.39 and [Stock Analysis](https://stockanalysis.com/stocks/crh/dividend/) displays USD 0.2925. The latter amount explains the secondary adjustment to less than 0.000003 basis points under the ex-divisor model. Both list USD 0.39 for May 15. The March discrepancy remains blocked for a consistent gross-return series. There is no general correction or inference about investor taxation.

Run `PYTHONPATH=. python -m pytest -q tests/test_dq_dividends.py` from the development checkout.
