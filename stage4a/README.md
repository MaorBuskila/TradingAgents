# Stage 4A • isolated Dev acceptance, 2026-12-26

Base and rollback: 977e589ba06ec9022acc0c22d6a5ea8b0a73c128. Stage 3 scan, original LAB-245 bridge, private single-host SQLite, Study adapter. No migration of shared infrastructure. No schedule, network provider, trading, deployment or merge. Do not publish input data, rendered files, database or Worker.

Use Node 24 and a private folder. Collect the 50 Stage 3 symbols with stage3/collect.mjs and the read-only stored bars tool. Save one SYMBOL.json per issuer. Use private LAB-245 read with stage3:true and op status then op read per completed symbol. ARCHIVE is the array of original reports. BASE is the trusted private Stage 2 source accepted by the checksum in replay.mjs. STUDY is worker/v2312/app/Study.tsx at UI commit 667819c576ea5c8d6373a31de964b1d9f6c5c849.

    node stage4a/dev.mjs PANEL ARCHIVE PRIVATE.sqlite PRIVATE.html
    LAB245_BASE=BASE node stage4a/accept.mjs PANEL ARCHIVE
    node stage4a/dom.cjs PRIVATE.html
    NODE_PATH=WORKER/node_modules node stage4a/study-test.mjs STUDY PRIVATE.html PANEL
    python stage4a/browser.py PRIVATE.html

One persistent ledger per Dev environment. Pass only trusted snapshots, server clock, issuer registry and zero-cost host to ledger.run. Reconcile any already completed jobs first. Frozen selection consumes up to five slots per US market date and one session per New York execution date. A lost response holds its slot until a validated saved result is supplied. Never reset the ledger to retry. Newly selected unregistered issuers stay pending. Default reviewed registry covers the five current lab issuers. Supply a trusted symbol-to-numeric-CIK map to ledger for another cohort. Two held names, two others, then least recently covered by session with rank as tie-breaker. Missing groups backfill by rank. Scores use Stage 3 events only when provided.

For a private copy of Study, apply bindStudy in memory, place DailyReview.tsx beside it and pass the validated day and reports as the daily prop. Keep the existing private access boundary. No reports are loaded from public assets. The exported HTML is an independent private inspection view.

## Initial replay evidence
- Stored Dev raw data through 2026-12-24, 50 x 300 bars. Technical ranking matched all five already completed LAB-245 reports. No personal portfolio input. The 2+2+1 split was tested with fixture holdings.
- Five actual engine replays over 32 turns, with 14 market recalculations, 8 archived SEC scalar values, 5 recorded specialist responses and 5 conclusions. No fresh model decision, news collection or independent filing refresh. No credits. Replaying tool dispatch does not prove autonomous operation.
- Two concurrent connections, restart, interruption, recovery, changed snapshot, excess slots, second session and 40 invalid reports tested. DOM simulation exercised 50 selections. React SSR tested 50 matching dates and 50 mismatches, plus 50 Study charts with injected loaded state and unrelated panels stubbed.
- This first replay did not include real browser testing. See the subsequent acceptance below.

## Fresh host acceptance • 2026-12-26

    LAB245_BASE=BASE node stage4a/batch.mjs PANEL PRIVATE_WORK

Use one private workspace per acceptance environment and retain host.sqlite across invocations. Do not mix replay fixtures into the live ledger. Run one host writer per workspace. The supplied private config.json has holdings (symbols), history (prior symbol/day pairs), and jobs keyed by the exact frozen selection. Each job contains a question, fact (trusted numeric cik, SEC url, filed, period, value and priorYearValue in millions USD), and an append-only decisions array. The host selects tools, reviews evidence, appends decisions with citations and runs the same command to resume. A null response holds the claimed slot. Only validated reports enter the final private review.html. Checkpoints and portfolio data must stay private. Reconcile a missing checkpoint before resuming. The worker checksum pins the original host, adapting only the input validation gate to Dev. No external model service.

A one-time active ChatGPT host selected tools and supplied fresh specialist interpretations and conclusions. The saved portfolio snapshot was used for membership only. Two portfolio names, two ranked non-holdings and one least recently covered name selected from 50. The latest stored raw session was Dec 24. Checked five SEC filing sources with year-over-year comparisons. Five new jobs, 26 calculations, five delegations, five finishes, 36 engine turns in total. No extra jobs after reopening. Zero provider credits.

Chrome tested the private Dev review, all five issuer links and evidence counts, filtering, technical-only navigation, refresh and a decision trace. Rendered the five symbol headings and source links at 360 and 1280 CSS pixels. Study was verified separately via server rendering with injected data for all 50. This acceptance does not certify unattended scheduling, live broker synchronization, the complete deployed Worker, or production promotion. No site, provider collection or automation changes.
