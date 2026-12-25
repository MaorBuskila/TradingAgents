# PRS lab — opt-in upstream improvements

This branch is anchored at Maor commit ce7781ca8e0dffa998feb7044f897234cf57eb8d
and official TradingAgents 1.0.4 (submodule d25ed9596a620534371509bad36966af32d732e0).
Nothing here changes the gitlink, existing Maor logic, cloud engine adapters, sites, schedules or trading.
This is a separate research/test overlay, not a deployment.

## Prepare and test

From the feature branch, with an initialized, clean, pinned upstream submodule:

```sh
node prs-lab/prepare-overlay.mjs upstream ../tradingagents-prs-test
cd ../tradingagents-prs-test
npm ci --ignore-scripts
node node_modules/bun/install.js
npm run lint
npm run typecheck
npm run build
node_modules/.bin/bun test scripts/cftc-current.test.ts tests/news-sources.test.ts
node --test tests/risk.test.mjs
```

The runner checks the Git commit (or explicitly selects a reconstructed fixture
with `--reconstructed`), hash-verifies 215 original files needed by this lab,
and applies patches in a **new** output directory. It refuses changed source
or an existing destination. It never writes to the submodule. The manifest is
a curated verified build/test source subset, not a complete checkout of all 237 files.

From the feature branch:

```sh
node prs-lab/engine-smoke.mjs ../tradingagents-prs-test default
node --test prs-lab/compute/valuation.test.mjs prs-lab/evaluation/evaluation.test.mjs prs-lab/review/timeline.test.mjs
```

The engine smoke runs the actual upstream engine using scripted model and CFTC
fixtures. It sends no live provider or LLM requests. The high-priority patches
are default *within this lab only*; no existing adapters are pointed at the lab.

## What is in the lab

| PR | Status / integration boundary |
|---|---|
| [#1782](https://github.com/TauricResearch/TradingAgents/pull/1782) | Keyless CFTC provider, registered in the original tool catalog; stock-vs-futures explicit proxy; current UTC day only, observed timestamp, estimated release, stale label. Cannot reconstruct historical release vintages. |
| [#1780](https://github.com/TauricResearch/TradingAgents/pull/1780) | Per-article page metadata on evidence completion events; explicitly not claim verification. News provider availability unchanged. |
| [#1810](https://github.com/TauricResearch/TradingAgents/pull/1810) | Floating-point zero-variance correction in the original risk compute tool. |
| [#1406](https://github.com/TauricResearch/TradingAgents/pull/1406) | Pure split-aware valuation helper; TypeScript declarations; callers must supply dated verified fundamentals, prices and split coverage. Not yet wired into an upstream expert. |
| [#1700](https://github.com/TauricResearch/TradingAgents/pull/1700) | Deterministic rating permutation module with within-date controls, explicit exploratory fallback, and p-value correction. Not yet connected to live decision logs. |
| [#1612](https://github.com/TauricResearch/TradingAgents/pull/1612) | Digest-only resume identity; rejects drift; host persistence/CAS integration remains required. |
| [#1087](https://github.com/TauricResearch/TradingAgents/pull/1087) | Forecast surprise/calibration helper; does not infer expected return; no auto-reweighting. |
| [#1816](https://github.com/TauricResearch/TradingAgents/pull/1816) | Optional candle tool patch adapted after CFTC; all patches apply together; dependency/runtime unverified. |
| [#1809](https://github.com/TauricResearch/TradingAgents/pull/1809) | Optional main-agent review hook adapted after article events; explicitly passed callback only, no env/config flag, no raw args emitted in review event; default fully automatic. |
| [#1762](https://github.com/TauricResearch/TradingAgents/pull/1762) | Data-only projection of original run events for a future timeline/graph. No local web server, website, or live UI deployed. |

For optional review, prepare a new directory with `--with-review`, install
and build as above, then run `node prs-lab/engine-smoke.mjs <output> review`.
The host must supply a bounded review callback before using this in production;
specialist gating and durable pause/resume are not implemented. The callback
can receive full tool args; the new review event itself stores names only.
It is intentionally off by default.

For candlesticks, `--with-candles` enables the patch in a fresh directory
(also compatible at patch-application level with `--with-review`).
TA-Lib 0.8.4 requires Node >=22.12; installing offline here returned ENOTCACHED.
No build, runtime test, or Worker compatibility conclusion for that option.
See compute/README.md for installation/test prerequisites.

## Verified here (2026-12-25)

- 215 verified Git blobs including .gitignore; pinned SHA unchanged.
- Base, default and review-option source typecheck/build; default and review lint.
- 12 data fixture tests, 3 original risk regressions, 13 valuation fixtures,
  14 evaluation/resume/reflection fixtures, 3 timeline cases, and 4 engine smoke cases:
  **49 passed checks**, no live market or model access.
- All five combined patches apply together. Candles dependency absent from cache.
- Without Tauric, the CFTC fixture runs successfully in the original main
  engine, but original specialists still have other unserved required tools.
- No daily 50-stock run, no full backtest with genuine decisions, no Site
  deployment, no trading; do not report this as production activation.
