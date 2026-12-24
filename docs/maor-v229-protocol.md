# v22.9 | Research protocol fixed on 24 December 2026

This document fixes the comparison before the new experiments. It covers two
independent research questions. Neither experiment can change model defaults,
the active site, scheduled jobs, real holdings, paper orders or broker state.
No live credentials, private records or model replies belong in the repository.

## 1. Which part of trade calibration changes the result?

Use the unchanged development Sniper DT inputs and grade threshold in every
arm. Separate what the model learns from how its probability cutoffs are chosen.

| Arm | Training label | Validation objective |
| --- | --- | --- |
| baseline | Native close-anchored target | Native one-bar Sharpe |
| labels | Positive net round trip | Native one-bar Sharpe |
| ranking | Native close-anchored target | Compounded net round trips |
| execution | Positive net round trip | Compounded net round trips |

Reuse predictions for a given label. Use the same validation dates and grade
gate for all four arms. Compute one-bar close returns separately from trade
payoffs for either label. For each objective, search the 16 ordered pairs from
0.50, 0.55, 0.60 and 0.65. Keep strict probability comparisons, a grade of at
least 5 and the first pair in ascending nested order on ties.

Keep the [v22.6 training convention](maor-optimizer-v226.md), eight calendar
years through the previous year-end close, 210 warm-up rows, 750 training
rows, 20 purged sessions and 60 validation sessions per fold. Exclude the last
20 potential training signals. Each position starts at the next open, uses
the prior close's ATR14, targets 1.5 ATR and risks one ATR. Fill opening gaps
at the open and take the stop first on intraday ties. Exit by the twentieth
close. Net trades pay 5 basis points per side during calibration. Permit one
position per security at a time, including across fold boundaries. The exit
close may signal a new entry. Freeze models and cutoffs before evaluation.

### Historical diagnostic

Use the exact [v22.6.4 sample](maor-v226-protocol.md) for January through
November 2026. Preserve 100 slots including cash. Check baseline and execution
probabilities, cutoffs and daily signals against the earlier panel. Stop the
comparison on unexplained mismatches. The 2025 panel may be run separately as
a sensitivity check. Both periods were previously seen.

Report the effect of switching labels under each objective and switching
objectives under each label. The interaction in terminal net percentage points
equals execution minus labels minus ranking plus baseline. Include eligible
names, trade counts, interest, drawdown, excess Sharpe and the strategy's own
planned-exposure SPY control. A historical result cannot qualify an arm for
use or replace the following prospective test.

### Unseen test

Only the **execution** arm is the candidate. Evaluate once from the first to
the last regular XNYS session of calendar 2027. Use membership known at the
final regular XNYS close of 2026. Keep original listing identifiers and
historical membership intervals, inclusive at entry and exclusive at exit.
Rank eligible listings by ascending SHA-256 of the UTF-8 string
`maor-229/2027/{listing}` with the exact listing replacing the placeholder.
Break ties using the listing itself. Take the first 100 distinct listings.
Freeze and hash the eligible universe, draw, training inputs, cost schedule,
code version and fitted parameters before using any test outcomes. If the
required snapshot or decision-time records are unavailable, record that
limitation and leave prospective qualification pending.

Use USD 100,000 split equally among 100 unlevered slots. Incomplete training
keeps a slot in cash. Missing test bars stop further signals for that listing.
Retain delisted securities and report unresolved exits separately. Use
documented settlement terms when available, avoid duplicate distributions
and show zero-recovery and zero-cash-interest stresses. Use lagged DGS3MO,
adjusted OHLC, raw volume, full SPY, a passive sample and cash under the
[existing accounting design](maor-replay-v226.md). Report costs of 0, 1, 5,
10 and 25 basis points per side. Prior-close planned exposure is an
approximation for intraday risk.

Against both native baseline and execution's exposure-matched SPY, require
higher net terminal return at 5 and 10 basis points per side. At 5 basis
points also require higher excess Sharpe, no deeper closing drawdown and a
strictly positive lower 95% paired bound for the annualized arithmetic daily
spread. Use 10,000 circular block draws with seed 2245 and 20-session blocks.
Report 5- and 60-session blocks as sensitivities. Unknown or incomplete
results cannot pass. Passing warrants only further research. Rule changes
require a separately dated protocol and a new evaluation period.

## 2. Does a prior lesson affect the portfolio manager?

Use the [v22.6 memory design](maor-memory-v226.md) on AAPL, MSFT and NVDA
at the closes of 31 March and 30 September 2025. This yields six planned
pairs. The earlier June exercise is reserved for regression replay. Neither
the historical dates nor model knowledge establish a prospective test.

Validate 31 consecutive adjusted closes through each decision for every
stock and SPY from the research archive and Stock Analysis. Keep the existing
5 basis point limit on rebased levels and daily changes. Exclude an
unverifiable case with an explicit reason. Retain the first six closes for a
simulated previous decision and its fifth-session outcome. Generate a lesson
from those prior data only. Keep prior references in their own namespace.
Use the final 21 closes for current evidence. No subsequent outcome belongs
in a prompt, decision file or lesson.

Keep the upstream debate, research evidence, schema and base prompt identical
within a pair. Assign the control to responder one for AAPL and NVDA and to
responder two for MSFT on the first date. Reverse assignments on the second
date. The other responder receives the memory arm. Present control first on
the first date and memory first on the second. Hide paired replies from the
other responder until both answers are recorded. Report prior project
exposure, any repeated responder, deviations and withheld decisions.

Record the ratings, changed pairs, supported and unsupported references,
elapsed times and measured usage. Identify simulated cases separately.
Provider, billed tokens, cost and provider latency remain unknown unless
independently supplied in matching usage receipts. Never infer billing from
a requested model, token estimate or queue latency.

After both answers are fixed, compare each stock's adjusted close return
through the fifth following XNYS session with SPY on the same six dates.
Require both sources to agree within the same tolerance. Withhold outcomes
on missing, mismatched or invalid observations. Show the spread and the
directional match for each non-neutral rating. A positive spread supports
an overweight or buy rating, a negative spread supports an underweight or
sell rating. Hold, Wait and exactly zero spread are unscored. Report their
counts and denominators. Do not infer probabilities, apply a Brier score to
ratings or infer a causal advantage from six pairs.
