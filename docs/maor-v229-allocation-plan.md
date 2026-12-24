# v22.9.5 | Historical allocation and additional-capital comparison

Fixed 24 December 2026 before this comparison. Both periods and the four
liquid US listings have been examined previously. This exercise can compare
mechanics and show failures. It cannot validate a forecast on unseen data.
All amounts, cash ratios, payment dates and trading rules below are fictional
test assumptions. They set no user limits, tax policy or trading instructions.

## Common inputs

Run calendar 2025 and January through November 2026 independently, resetting
capital at the beginning of each window. Use SPY, AAPL, MSFT and NVDA on the
exact XNYS schedule, including at least 200 preceding closes. Use the
price archive pinned in the [earlier study](maor-replay-v226.md). Adjust the
opening price by that row's adjusted-close to raw-close ratio. Use adjusted
closes for valuation. Account for distributions once. Require positive,
finite, unique prices and complete aligned dates. Halt on missing observations.
Historical adjustments and today's knowledge of surviving listings limit
interpretation.

Start each path with USD 10,000. Deposit USD 500 before the first opening
each month. A USD 750 payment falls before the first opening in June and
November. At each payment, measure the deficit against liquid cash after
that session's deposit and before any trade. An unpaid obligation makes
that path infeasible. Record the deficit and stop without borrowing or
silently reducing the payment. Repeat under these two separate stresses.

1. Each deposit arrives on the sixth session of its month. Payments keep
   their original dates.
2. Each payment doubles to USD 1,500. Deposits keep their original dates.

Use signals computed only through the previous regular close. Trade at the
first regular open of the month. Cash earns zero, fractional shares are
permitted, and there is no leverage, tax, market impact or short selling.
Charge 5 basis points on each trade and repeat at 10. Include fees in what
can be spent. Use closing marks for the terminal value, with no forced sale.

## A. Monthly portfolio allocations

Rebalance the entire portfolio once a month using these hypotheses. For
the dynamic cash rule, hold 10% cash if the prior SPY close is above its
200-session arithmetic mean, otherwise 25%. A risk-budget approximation
uses weights proportional to the reciprocal of each asset's trailing
60-session sample volatility of daily adjusted returns. Withhold the
calculation if any volatility is undefined or zero.

| Policy | Cash target | Composition of the invested portion |
| --- | --- | --- |
| Core and satellites | 10% | 70% SPY, 10% each AAPL, MSFT and NVDA |
| Fixed weights | 10% | Equal weights in all four |
| Dynamic cash | Dynamic | Equal weights in all four |
| Risk budget | 10% | Inverse volatility in all four |
| Combined | Dynamic | Half equal weights and half inverse volatility |
| Benchmark | 10% | SPY only |

Sell before buying and allow for transaction costs. Report the achieved cash
ratio separately from the target. No result can select a policy for adoption.

## B. Adding to an existing holding

At the initial open spend USD 8,000 inclusive of fees on MSFT. Keep this
opening position unchanged thereafter. The initial USD 2,000 reserve covers
the two ordinary payments. Track the remaining cash and the new shares
separately from the initial holding. Each deposit adds USD 500 to the
uninvested contribution balance. At an eligible monthly opening, spend that
balance, limited to available cash after reserving all remaining payments.
Withheld contributions roll forward. Avoid counting a delayed contribution
before it arrives.

| Rule | Condition for adding the available contribution balance |
| --- | --- |
| Monthly | Every scheduled opening |
| Quarterly | First opening of January, April, July and October |
| Pullback | Prior close below its trailing 20-session arithmetic mean |
| Trend | Prior close above its trailing 20-session arithmetic mean |
| Benchmark | Every scheduled opening, buying SPY with new money |
| Cash control | Leave new money in cash |

## Measurement

Record every dated cash flow, position change, fee, payment deficit and
closing value. For each completed path compute the net time-weighted return
by chaining daily closing wealth divided by prior closing wealth plus that
morning's external flows. Day one starts from USD 10,000. Report net dollar
gain after external flows, benchmark spread, maximum drawdown on the
flow-adjusted path, trough-to-recovery sessions or an unresolved recovery,
annualized volatility, Sharpe and Sortino against zero cash, trade count and
gross turnover. Use 252 sessions per year. Withhold ratios with zero
denominators. Show new-money performance and the opening holding separately.
Do not treat an infeasible path as a high-return candidate or combine the
two years into a single performance record.
