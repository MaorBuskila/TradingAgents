# PRS-COMPUTE — optional overlays and standalone valuation

Base: TauricResearch/TradingAgents commit `d25ed9596a620534371509bad36966af32d732e0` (v1.0.4).
The locked upstream submodule and original engine are unchanged. No deployment, scheduled runs, live data, or trades.

| Artifact | Source | Status |
|---|---|---|
| `pr1810.patch` | [PR #1810](https://github.com/TauricResearch/TradingAgents/pull/1810) exact GitHub file patches (added unified headers) | Applied cleanly to pinned source; 3/3 original regression tests pass |
| `valuation.mjs` + `valuation.d.mts` + `valuation.test.mjs` | New dependency-free TypeScript-compatible adapter inspired by Python [PR #1406](https://github.com/TauricResearch/TradingAgents/pull/1406) | 13/13 offline tests pass; not yet registered as an upstream tool |
| `pr1816.patch` | [PR #1816](https://github.com/TauricResearch/TradingAgents/pull/1816) exact file patches (added unified headers) | Applied cleanly after #1810 in pinned-source disposable validation. Actual TA-Lib and bundled Worker execution **not verified**. |
| `candlesticks-runtime-check.mjs` | New smoke check for optional patched build | Run only once real TA-Lib is installed and built; not executed here. |

## Verified locally
Fetched the pinned versions of all old files touched by #1810 and #1816 through GitHub, including the dependency `src/compute/series.ts`. In a disposable folder, `git apply --check` then `git apply` succeeded for both upstream patches. With Node v24.24.0's `node:module.stripTypeScriptTypes` transformed `risk.ts` and `series.ts` to the original test's `dist/compute` import paths. Baseline: 1/3 tests pass, 2/3 fail (spurious Sharpe and information ratios). Patched: 3/3 pass. This is a targeted runtime verification, not a full typecheck/build. `node --test valuation.test.mjs` passed all 13 synthetic tests.

## Application
From a disposable checkout at that exact upstream revision, not the locked submodule:
- `git apply --check /absolute/path/prs-lab/compute/pr1810.patch`
- `git apply /absolute/path/prs-lab/compute/pr1810.patch`
- Build and run `node --test tests/risk.test.mjs` in the disposable checkout.
- Apply #1816 separately, and only after `git apply --check` succeeds; this PR touches catalog, limits and index files that other PRs may also touch. Do not overwrite others' changes by using a fuzzy/forced patch.
- For #1816 only: the PR pins npm `ta-lib` 0.8.4 (BSD-3-Clause, Node >=22.12), not the unrelated native module with a similar name. It adds a dependency and modifies the lockfile. The available cache did not contain the package, and no online npm installation was attempted. A standalone Node smoke test can be run with `node /absolute/path/prs-lab/compute/candlesticks-runtime-check.mjs /absolute/path/built-upstream-copy` after a permitted install/build. This is not yet a Worker-compatible or live research tool. Node/Bun/Worker dependencies and bundled size/startup need independent validation; reported 61 patterns come from the PR, not our execution. These are candle shapes, not independently validated buy/sell signals.

## Valuation interface and limitations
Call `valuationSnapshot({asOf, prices, shareFacts, splits, splitCoverage})`. Inspect `status` and only use marketCap when `ok`. The input requires source identifiers and explicit price basis. Historical settled quotes use as-traded closing prices, or a split-only adjusted close with the adjustment cutoff (`adjustedThrough`) and complete split-coverage metadata. All input dates are exchange-local YYYY-MM-DD; the evaluation date means end-of-day and cannot establish intraday filing availability. Share counts must be filed by asOf and measured no later than the quote date. Rescale shares only for splits on (cover, quote], and undo the provider's split normalization only for splits on (quote, adjustment cutoff]. No synthetic forward signal from future split events is intended. Withhold valuation when coverage, dates, basis, positive finite values or age bounds cannot be established. Enterprise value remains null. Default 200-calendar-day age guard is conservative against the chosen asOf date. No key or paid API is used; source data injection and validation remain the caller's responsibility. Same economic share class, currency consistency, completed sessions, genuine split-only (not dividend-adjusted) data and provider coverage must be ensured upstream. No SEC or Yahoo calls, live valuation, backtest returns or cloud integration claimed here.
