# v22.9 | Reproducing the development studies

The panel, historical studies and fictional examples are independent.
No replay places an order, changes a scheduled run, approves a thesis or
applies a weight. Leave the original captures intact. Use a new private
output directory outside the checkout and verify input manifests first.
The repository contains the programs and synthetic examples. A numerical
reproduction of the historical work also needs the corresponding archives.

## Environment and inputs

Use the Python 3.12 environment specified in the
[v22.6 replay guide](maor-replay-v226.md) and the project dependencies.
Run from the repository root with `PYTHONPATH=.` and one thread each for
OpenBLAS, OpenMP and MKL. Paths written in capitals below stand for local
paths. Replace each with its actual value. Use a different output for each
run. A path ending in `.json` denotes a new file in an existing directory.

| Name | Required contents |
| --- | --- |
| BASE | Unmodified v22.8 work archive with cards, market and media, SEC map and packets, audit and tool results |
| SEC | Directory containing `raw/` with submissions, Company Facts and the original primary filing HTML per symbol and accession |
| SUPPLEMENT | Original amended annual filings, successor disclosure, predecessor metadata, older SEC submissions pages and both receipt manifests |
| OLD | v22.7 directory containing original market packets by symbol |
| API | Raw endpoint attempts and matching response bodies from one capture batch |
| PAGES | Stock Analysis dividend pages named `SYMBOL.html` with `SYMBOL.json` receipt files |
| TERMS | A supplemental corporate action evidence file, including sources, currencies, listing and dates |
| DAY1, DAY2, DAY3 | Consecutive close folders containing both `SYMBOL.json` and `SYMBOL.snapshot.json` for each listing |
| PIT | Private v22.6 prices, membership, rate and settlement inputs |
| PANELS, RESULTS | Original v22.6 panels and results with separate year directories |
| EVENTS | `settlements.json` with a `delist/` directory of SEC filings, submissions and historical quote pages |
| HISTORY | Stock Analysis five-year JSON for AAPL, MSFT, NVDA and SPY plus `sources.txt` with URL, retrieval time, SHA-256 and file name |
| SAVED | Complete private handoff archive with pre-decision files, queue and decisions |

The pin for `prices.parquet` is
`d078a56d7b1c36ebe5119023adc65dbce778eabf29304529607d8be417e6b395`.
The pin for `membership_intervals.parquet` is
`c6397dfba383aa5eee97caaf6bed2f4a84d6f94224c1988915651086fbe8dd9a`.
Use the matching rate and settlement files from the verified release.

## Frozen panel and evidence

| Check | Invocation |
| --- | --- |
| Original panel | `python scripts/dq_v228.py --archive BASE --out ORIGINAL` |
| Annual coverage | `python scripts/dq_v228.py --archive BASE --annual-sec-archive SEC --out ANNUAL` |
| Archived tool requests and debt | `python scripts/dq_filing_replay.py --baseline BASE --sec-archive SEC --out filings.json` |
| Price conflicts | `python scripts/dq_v2292_market.py --baseline BASE --api-captures API --earlier-archive OLD --action-evidence TERMS --output MARKET` |
| Published distributions | `python scripts/dq_v2292_dividends.py PAGES API BASE dividends.json --action-evidence TERMS` |
| Overlapping media windows | `python scripts/dq_media_stability.py --archives DAY1 DAY2 DAY3 --out media.json` |
| Three cash acquisitions | `python scripts/delist_v229.py PIT EVENTS PANELS settlements-audit.json` |

Compare the two `panel.json` files. The optional annual section adds a
separate `annual-coverage.json`. Check the issuer identifier, period,
acceptance time and usable fields for each request. A returned statement can
still have missing fields. A combined investment line alone cannot establish
standalone capex or free cash flow. Check each archived response digest
before comparing annual replies. The tool replay runs without a new debate.

For the separate supplemental review, run
`python -m scripts.filing_amendments_v229 --sec-archive SEC --supplement SUPPLEMENT --cutoff 2026-12-23T21:00:00Z --frozen-coverage ANNUAL/annual-coverage.json --out supplement.json`.
Check dates against SEC acceptance and keep collection timestamps distinct.
A change in management discussion or Part III has a different scope from
a correction to reported statements. Preserve the successor and predecessor
as separate issuers. If older filings require archived submissions pages,
retain the original index and the provenance of any derived view. The
supplement leaves the frozen annual panel intact. Check `hypothetical_coverage`
and all three annual requests per issuer. The dated comparison counts AMD
and TSLA separately from the original 28 eligible issuers. Older bank
metadata can establish the fiscal boundaries while particular statement
definitions remain unavailable.

The market audit separates the original capture, later terms and additional
API coverage. The same publisher's two windows count as one publisher.
Check `api-attempts.json` for failures, `matched-impact.json` for the
fixed-history comparison and `summary.json` for denominators. Supplemental
publisher spot checks need their own archived pages and audit results.
Agreement of the two API feeds alone cannot establish full coverage.
The dividend output shows both the older arithmetic test and the stricter
checks. A closest numerical formula within overlapping tolerances cannot
identify a provider convention.
To recheck the six earlier arithmetic examples including FTV and CTSH,
append `--archived-action-cases PRICES/action_inputs.json PRICES/actions.json`
to the dividend command. PRICES denotes the v22.7 prices archive. The
original terms and two price calculations must match their archived results.

Only a separate collection step uses the network. The optional command
`python scripts/dq_v2292_capture.py --output NEW_API` acquires new public
responses. Record the capture time separately from the session being
reviewed. Repeating that command later produces different evidence. Use
the saved API batch for replication and keep failed requests.

Media replay compares common publication windows and counts distinct
items separately from per-symbol appearances. A missing eligible score is
unknown. Check the number of comparable pairs before reading changes or
sign reversals. Retrospective snapshots cannot establish what a live
analyst had on hand. A merger's recognition session, index exit and account
cash receipt can differ. Preserve the original listing and flag any unknown
receipt date.

## Four calibration arms

Follow the [fixed study design](maor-v229-protocol.md). Substitute either
2026 or 2025 for YEAR throughout a single run. Give each year a separate
TAPE and EVAL. Use the original archived panels for the corresponding year.

| Stage | Invocation |
| --- | --- |
| Fit | `python scripts/calibration_v229.py PIT PANELS/YEAR TAPE --year YEAR --workers 4` |
| Replay | `python scripts/replay_calibration_v229.py PIT PANELS/YEAR RESULTS/YEAR TAPE EVAL --year YEAR` |

To run the independent accounting check, append
`--independent CHECKER` to the replay. This executes Python code. Use only
the verified v22.6 `check_tape.py` from a trusted release. Inspect
`third_party_archive_recheck` in `summary.json` before citing any independent
coverage. Its scope excludes the zero-recovery stress.

Inspect `audit.json` for excluded slots and fit boundaries. Unavailable
training keeps capital in cash. Inspect per-cost `metrics.csv`, interaction
effects in `effects.csv`, paired bounds in `bootstrap.csv` and the daily
equity and trade ledgers. Each strategy has its own planned-exposure SPY
control. Keep years separate. Both historical windows were previously seen.
The 2027 evaluation remains prospective.

## Membership, sectors and market regimes

Run `python scripts/coverage_v229.py PIT COVERAGE` for the full membership
audit. The interval begins on 3 January 1995, the first SPY date in these
inputs, and ends on 30 November 2026. The daily panel uses original listing
identifiers and includes the start date of a membership period while
excluding its end. Preserve the suffixes of historical identifiers.
Inspect `yearly.csv` for missing bars, incomplete records, joins, exits,
splits and positive cash distributions. The counts describe observations.
They cannot establish independent confirmation of a payment or split.
The compressed `missing-listing-days.csv.gz` separates complete absence
from a missing field in an observed row. A usable close can coexist with
missing open, high, low or volume. The close-only count overlaps the
usable-close total and the incomplete full-bar total.

The regime on each session uses the prior adjusted SPY close and the
arithmetic means through that same prior close. A close above the 50-day
mean above the 200-day mean is classified as up. The reverse order is
down. Other complete cases are sideways. Gaps in the required history
produce an unavailable regime.

To attribute existing calibration results, append
`--sectors SECTORS --calibration CALIBRATION`. SECTORS contains the
original CSV and commit metadata JSON named for 2024-12-31 and 2025-12-31.
The actual commits are dated
[27 December 2024](https://github.com/datasets/s-and-p-500-companies/commit/f455575f4e89aebf51dab5c91a470b41b68a4234)
and
[12 August 2025](https://github.com/datasets/s-and-p-500-companies/commit/b61fb6f07286691ee86971cab9956182094aca1f).
The latter may already be stale at the 2026 starting point. A missing
exact symbol remains unclassified. No sector is inferred for earlier years.
CALIBRATION holds the two preceding EVAL outputs under `replay-2025/`
and `replay/` for 2025 and 2026 respectively.

Sector comparisons use paired eligible sleeves at the central cost.
Untrained cash slots remain outside those pairs. Trade attribution uses the
entry session. Daily differences use each complete equity path before
grouping by regime. Keep day counts with the estimates. An absent regime
has no measured outcome. Neither the sector grouping nor the regime
grouping changes the earlier strategy or selects a new one.

For a descriptive concentration check, pair `sleeves.csv` by year and
exact symbol. Subtract the baseline terminal value from the execution
terminal value for each pair with identical initial capital. Sum all
differences and repeat after excluding the five largest positive or five
largest negative contributions. This is a post-hoc decomposition. There
is no replacement holding, reallocation, threshold search or new backtest.

## Paired memory replay

Use the same [fixed protocol](maor-v229-protocol.md) and run measurement
before scoring. The second step reads the first step's output directory.

| Stage | Invocation |
| --- | --- |
| Replay handoffs | `python -m scripts.memory_ab_v229 measure --parquet PIT/prices.parquet --stockanalysis HISTORY --out PAIRS --replay SAVED` |
| Score | `python -m scripts.memory_ab_v229 score --parquet PIT/prices.parquet --stockanalysis HISTORY --out PAIRS` |

Omitting `--replay` starts a new handoff queue requiring model responses.
Preserve recorded requests, responses and lessons privately. Inspect
`coverage.json`, `decisions.json` and `score.json` in order. The fifth
following close is measured against SPY. Hold, Wait, exact ties and missing
outcomes do not contribute directional hits. A simulated prior lesson,
knowledge of historical dates and repeated responders limit inference.
Unknown billing and provider latency remain unmeasured.

## Fictional portfolio and research controls

Use the [operational review plan](maor-v229-operational-review.md).
The following inputs are fictional fixtures included in the repository.
Keep the answer key separate from the evidence. No user account file or
network access is needed.

| Study | Invocation |
| --- | --- |
| Valuation and liquidity | `python scripts/portfolio_review_v229.py tests/fixtures/portfolio-v229.json portfolio.json` |
| Equal research budgets | `python scripts/research_audit_v229.py tests/fixtures/research-v229-inputs.json tests/fixtures/research-v229-expected.json research.json` |
| Reserve timing and decision records | `python scripts/planning_controls_v229.py tests/fixtures/planning-controls-v1.json CONTROLS` |
| Thesis review | `python -m scripts.thesis_review_v229 tests/fixtures/thesis-v229.json thesis.json` |

For portfolio returns, the fixture books external flows at the ending
valuation. Compare the flow-adjusted path to the aligned total-return
benchmark. The wrapper appears once in total wealth. Look-through rows
allocate the known portion of its value. Themes can overlap. Use the
reported denominator and retain the unknown amount. The liquidity examples
have their own dated assumptions about fees, taxes and sale proceeds.
They are arithmetic checks on fictional values.

For research, check the eight case identities per approach, the five-step
ceiling, missing inputs, supported claims, missed alerts, false alerts and
changed decisions. A deterministic challenge can improve one measure while
adding false positives. Timings reflect the local computation only. Brier
scores require explicit probabilities and exactly aligned outcomes. Inspect
the scored count and withheld reasons by origin. Proposed changes and
notification delivery remain simulations.

In `CONTROLS/summary.json`, the cash requirement is the largest positive
running difference between liabilities and savings available by that time.
Same-time entries use their explicit ordering. The fictional reference
case starts at ILS 200,000 with ILS 30,000 protected. Payments at months
one and six leave ILS 20,000 available. Moving the second payment to month
three produces an ILS 10,000 shortfall. Compare indexed costs, extra
expenses and delayed availability separately.

The monthly alternatives show the direct and fund components, cap checks
and remaining cash for each hypothetical purchase. Their scores and limits
are fixture assumptions. The journal keeps corrections alongside earlier
observations and applies them at the appropriate cutoff. Repeated evidence
can prompt a review. It cannot establish personal bias. The discovery
queue screens publication dates, duplicate receipts, issuer overlap and
the investigation budget. The admission ledger records attempts, including
late decisions, duplicate attempts and conflicting changes. Its scope is
one offline simulation. It does not create a paper account or place an order.

The fictional thesis review preserves a technical entry note separately
from later research. Read each review at its own cutoff. Inspect the active
approval, version links, required conditions, alternative conditions,
stopping conditions, missing evidence and remaining cash. A request for
more facts and a bounded challenge to conflicting claims take different
paths. A review cannot authorize an order or apply a proposed weight.

## Historical allocations and additions

Run `python scripts/allocation_v229.py --prices PIT/prices.parquet --out ALLOCATION`
using the [dated comparison plan](maor-v229-allocation-plan.md). Verify
the priced dates, prior signal dates, deposit and payment times, achieved
cash fractions, gross turnover and costs in `ledger.csv`. Daily external
flows here occur before the opening trade. This timing differs from the
ending-flow convention in the synthetic valuation example.

In `summary.json`, compare one family, year, cash-flow scenario and cost
at a time. The allocation control rebalances to 90% SPY and 10% cash.
The addition control retains the opening MSFT shares and directs available
contributions to SPY. Its total return includes the opening holding.
Use `additional_capital` to isolate dollar gains on new funds. An incomplete
path has no performance ranking. An unrecovered drawdown has no measured
recovery time. Completing either study confers no approval on a policy.

## Verification

Run `python -m pytest -q tests/test_dq*.py tests/test_review_v228.py tests/test_*229*.py`
for the panel and v22.9 unit checks. The offline tests use local fixtures.
For an archived execution also check these relationships.

- The frozen gate and nonannual response hashes stay unchanged.
- Distinct media items do not exceed their appearances across symbols.
  Adjacent scores require eligibility on both dates.
- Valid full bars, incomplete observations and absent bars together account
  for every expected listing-session. Paired sector outcomes and excluded
  cash slots account for the full draw.
- Allocations retain each scheduled deposit and obligation. Check opening
  cash before payment, ledger fees against gross turnover, daily signals
  against the previous session and terminal wealth against net external
  flows. A separate stress scenario starts from fresh capital.
- Test notification records retain a false sent flag, weight proposals
  remain unapplied and simulation admission leaves account opening disabled.
