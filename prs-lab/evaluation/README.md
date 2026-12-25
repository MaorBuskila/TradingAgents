# PRS-EVAL — opt-in evaluation and audit primitives

These independent ESM modules adapt three older Python PRs to the current
TypeScript/Node/Worker-compatible branch without editing the pinned 1.0.4
submodule, changing Maor's decision logic, placing trades, or affecting live
site and scheduled runs. No credentials, API calls, external services, or npm
dependencies are needed. Node 22+ recommended; run:

```sh
node --test prs-lab/evaluation/evaluation.test.mjs
```

All returns are **decimal fractions** (0.02 means +2%). Import functions from
`index.mjs` (TypeScript declarations in `index.d.mts`).

## #1700 — rating permutation

[Upstream PR](https://github.com/TauricResearch/TradingAgents/pull/1700), actual
`tradingagents/backtest.py` diff reviewed. Map the existing *settled* decision
journal to array entries `{date,ticker,rating,alpha}`. Keep **one fixed model and
strategy revision, horizon, benchmark, scoring rule and sampling universe** per
test. Alpha must come from benchmark and asset returns measured over identical
timestamps; do not treat missing benchmark or outcome as zero. Distinguish
research ratings from executed trade returns.

`ratingShuffleTest(rows,{iterations:2000,seed:42})` measures mean
direction × alpha. Buy/Overweight score +1, Sell/Underweight −1; Hold has no
direction but is shuffled with other ratings; Wait/Review/unknown and unsettled
alpha are excluded. Duplicate eligible date/ticker cells reject. Reassign the
actual mix of ratings within each date; seeded Fisher-Yates and compensated
order-invariant summation make tied nulls reproducible. The right-tail p-value
uses `(1 + count(null >= observed))/(1 + iterations)`, retaining ties and a
finite Monte Carlo lower bound. Returns the observed statistic, null median,
null p95, counts, p, seed, scope and explicit warning.

Fallback when fewer than two dates have at least two eligible observations is
the original PR's across-all-cells shuffle. It is marked **not date-controlled**;
regime timing can confound it, so it must not be used to claim skill. Even the
date-controlled statistic is exploratory: overlapping holding periods, clustered
returns, correlated securities, data snooping, selection/multiple tests and
small samples remain. Run offline/ad hoc, not on every request; the Monte Carlo
cost grows roughly with number of rows × iterations (and sorted sums). Use a
pre-registered out-of-sample test with temporal blocking/robust inference before
changing strategy or agent weights. One selected ticker per daily brief cannot
establish cross-sectional selection skill via this test; a comparable settled
daily evaluation grid is needed. Current tests are synthetic, not evidence of
future alpha.

## #1612 — resume integrity

[Upstream PR](https://github.com/TauricResearch/TradingAgents/pull/1612) checks a
persisted backtest input signature before skipping completed cells. In the
existing journal coordinator, compute SHA-256 digests from canonical, strictly
sanitized JSON snapshots using `digestCanonical`:

- Graph/strategy source (code version or hash; include role routing, tools and
  configuration that can change decisions).
- Prompts and role-specific instructions (including changes to templates).
- Portfolio and positions/cash as seen at the frozen run.
- Exact data snapshot (content or verified content digests, sources, as-of dates,
  adjustment basis, news provenance), not merely the ticker list.
- Decision configuration including thresholds and evaluation/entry conventions.
- Universe including ticker/date grid, benchmark/horizon assumptions and cells
  intended for this frozen run.

Pass those digests, strategy ID, model per-role provider/name/reasoning, data
as-of date, holding period, and benchmark to `createResumeSignature`. Store
**only** its versioned SHA-256 envelope (no plaintext snapshots, prompts,
credentials or holdings). The canonical helper rejects common credential
field names, unsupported JSON values and accessors, but it cannot discover
opaque secrets embedded in arbitrary strings: caller must use strictly
whitelisted decision-relevant data and never pass credentials.

At run acquire/resume, **under the same durable transaction, lock or CAS as the
journal state**:

1. Read the stored signature and whether any existing cells exist.
2. Call `assertResumeSignature(recorded, current, {hasExistingCells})`.
3. For `create`, conditionally persist returned envelope before writing/skipping
   any cells. For `resume`, proceed only if identity matches.
4. Reject drift or a legacy nonempty run with no signature; start a fresh run ID.
   Check the durable revision again before committing results. Never replace old
   signature to make a changed run resume.

The module is pure and does **not** acquire a distributed lock or perform an
atomic storage write; that belongs to ENGINE's coordinator. It requires an
explicit flag from storage, not from the user. Signature binding demonstrates
input equality, not authenticity, authorization, or data correctness.

## #1087 — reflection calibration

[Upstream PR](https://github.com/TauricResearch/TradingAgents/pull/1087) captures
expected return and adds surprise ratio. This port is stricter: write a
**structured ex-ante raw-return forecast** at decision time with ticker, date,
trading-day horizon, ID, expected return and `returnBasis:"raw-return"`.
`recordForecast` validates and returns an immutable metadata copy; persist that
copy atomically with the decision before any outcome exists. A target price by
itself or later-generated text is not a documented expectation.

At settlement, call `calibrateReflection({forecast,outcome,rating})`. Outcome
includes the same decision date, ticker, horizon and raw-return basis, later
settlement date, raw return and optional aligned alpha/benchmark. The ratio
is `abs(rawReturn - expectedReturn) / max(abs(expectedReturn), 0.01)`. One
percentage point floor prevents an unstable near-zero denominator. Missing
forecast, pending outcome and recorded zero expectation are distinct. Mismatch
is rejected rather than compared. The raw forecast sign and directional
alpha score are separate (no confusion between raw return and alpha).

Reflection may cite forecast error, whether the original thesis was supported
by primary evidence, and a falsifiable next lesson. High surprise alone is
not proof of luck; do not rewrite forecasts after the fact or auto-adjust
agents/weights. Caller must prove ex-ante persistence, correct horizon and
settlement timestamps and enforce review/paper-only limits.

## Integration boundaries / status

- Recommended integration: expose these functions in the private research
  journal coordinator as opt-in, read-only evaluation helpers. The
  existing Maor journal should own append-only records and aligned prices.
- No upstream graph, model selection, prompt, live Worker, cloud MCP, task,
  scheduler, or source gitlink was altered by these modules.
- No live market data or LLMs were consumed; no real-agent or live integration
  was run. Use against **frozen** settled data only after the coordinator
  supplies the inputs above and tests transactional persistence.
- These are adaptations, not direct cherry-picks from Python; behavior is
  intentionally stricter for ambiguous forecasts and legacy/resume state.
