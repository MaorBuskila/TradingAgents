# PRS-DATA — optional data evidence overlays

Pinned upstream: TauricResearch/TradingAgents `d25ed9596a620534371509bad36966af32d732e0` (1.0.4).

These are source overlays, not changes to the pinned gitlink or running services. Apply only to a disposable copy of the pinned upstream source, never to the active site/worker or shared ENGINE worktree.

## CFTC positioning (#1782)

Original: <https://github.com/TauricResearch/TradingAgents/pull/1782>. The overlay preserves the provider/router/catalog integration, public Socrata endpoint, report-family position calculations, bounded cache, and macro tool. It has no API key or new package dependency and makes no external calls unless the tool is invoked. An unsupported ticker is not silently replaced with the broad-market default; mapped funds are labeled as proxies. Data about a futures proxy are not a ticker-level holder-position report.

Safety adaptation: the current CFTC data are not verified historical vintages. A snapshot date plus three days estimates publication only. The provider rejects past and future as-of dates before calling the source, records the actual fetched/cached `observedAt`, labels the release date `estimated` and explicitly says `historicalUseAllowed:false`. It distinguishes stale observations via the expected-versus-older freshness flag. A request crossing midnight cannot record next-day data as prior-day evidence. Missing latest lead-position inputs do not borrow a prior row. Holidays, actual release times, delayed publication, revisions, and market-specific coverage still require a source of verified release/vintage data before historical use. A natural-language historical question asked in a current-day session still requires the host/agent to respect the tool's no-backtest contract; a current-day tool call does not validate a historical claim. Do not enable it as a per-equity scanner for the 50-name watchlist.

## News article provenance (#1780)

Original: <https://github.com/TauricResearch/TradingAgents/pull/1780>. Adapted one patch context to the pinned cursor pagination implementation. The completion event includes metadata for all stored article rows, not only the preview, with evidence-relative paths, provider article ID, reported timestamp/time kind, title, URL and publisher. No article text, summaries, cursors or local-only/oversize records are newly copied. The extra optional event field `articleSourcesScope:"page-metadata-only"` makes the distinction machine-readable: a page citation remains a page citation, and claim-level attribution needs a separately read/cited article or an explicit metadata-only claim. A listing timestamp is not a publication timestamp. It does **not** add a keyless news source or unlock the existing Tauric-only news/article capability.

## Apply and test

From the disposable pinned upstream copy, with the feature repository path in `LAB`:

```sh
git apply --check "$LAB/data/pr1782.patch"
git apply "$LAB/data/pr1782.patch"
git apply --check "$LAB/data/pr1780.patch"
git apply "$LAB/data/pr1780.patch"
npm run typecheck
# Bun 1.4.5 if installed through npm:
node_modules/.bin/bun test scripts/cftc-current.test.ts tests/news-sources.test.ts
# Or when npm ci --ignore-scripts left the wrapper uninitialized:
node_modules/@oven/bun-linux-x64/bin/bun test scripts/cftc-current.test.ts tests/news-sources.test.ts
```

The news regression test is in `tests/`, rather than the original PR's `scripts/`, to run under Bun without forcing the full engine's Node fetch types into the Bun-specific script typecheck. The CFTC mocks include Bun's typed `fetch.preconnect`. The final patches apply sequentially to pinned files and were tested in the complete upstream copy: 12 fixture tests passed, 0 failed, 63 assertions; `npm run typecheck` passed. No live CFTC, live Tauric, model, paid API, site, or cloud deployment was run. Offline fixtures verify the metadata and the failure modes, not production data availability. The existing four agents cannot be claimed available solely from these changes; macro and other capabilities still need their respective sources.

Original source additions under Apache-2.0 retain original source copyright headers; tests/adaptations are documented here. To re-evaluate historical data later, require archived exact publication timestamps and as-of vintages, not a guessed three-day lag.
