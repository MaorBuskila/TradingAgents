# Worker UI candidate

This is a source overlay for the Dev client at 69832c113cc1dba689d061b9e00642c5f6a111f2. It leaves the checkout unchanged. The v21 owner shell follows the separate stage4c path.

Run from repository root with Node 24, the existing Dev dependencies, private price panel and a completed multi-day 4B ledger.

    node stage5/worker/check.mjs "$DEV_CHECKOUT" "$PRICES" "$PRIVATE_LEDGER"

The verifier copies seven baseline sources and the Alpaca adapter to a new temporary directory. The patch checks all seven baseline files by Git object ID. It also verifies all 16 resulting IDs and the shared UI helpers against the Stage 5 and Stage 4A sources. No API, provider, write to Dev or deployment is required.

## Composition

| PR | Revision | Integration |
|---|---|---|
| #8 | df1d192bc838b8d875f1dd1de735174a064abcf1 | Day-specific legacy archive reads |
| #9 | 4c540fb3d0cc6e25995fb4d17196aa66f098eadb | Trading-day ranges, OHLC mode and moving averages |
| #11 | 2e2422050f477f93c51d474481957bff053d22af | Benchmark coverage |
| #12 | 3b3e05a4fb340ac1a446050ab2da35ff9c3e033b | Source freshness |

The shared Study.tsx changes apply cleanly in #8 then #9 order. The other 14 PR files match their original head blobs. DailyReview.tsx is copied verbatim from stage4a. The named HistoricalStudy export mounts the chart and DailyReview for a single authorized historical projection. The symbol, expected date, report and price series must agree.

The two governance scanner matches for the legacy role count belong to the historical #8 archive schema. They are confined to the legacy surface. HistoricalStudy does not mount the legacy fetch hooks or impose a role count on the v24 engine. Its caller must establish viewer permissions and supply only the permitted symbol's data. The patch does not install a route or create an authentication boundary.

## Local evidence

23 PR tests passed. Strict TypeScript, esbuild browser bundling and React server rendering passed. For 22–24 December, 15 v24 reports rendered matching SEC URLs and charts. All 60 symbol, series, day and duplicate-report mismatches suppressed both chart and report. Browser interaction needs separate acceptance.
