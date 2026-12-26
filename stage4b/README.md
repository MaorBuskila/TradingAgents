# Stage 4B • private Dev scheduled acceptance

Base a0fb643553cb3d4957a4905d43bd57b1f87561e4. Node 24. Preserve the 4A host and upstream pin. No site or recurring job changes. All reports, jobs, holdings, checkpoints, SQLite files and issuer inputs stay outside the repository.

## Input and lifecycle

1. Read the saved holdings snapshot available by the session date. Match ticker membership only. Load the prior sessions' history and the 50-symbol universe. Never include later observation dates in a historical test.
2. The host supplies the read-only stored bars connector to refresh.mjs. For a historical session, request at most 400 recent rows plus the identity page and take 300 through the cutoff. An existing immutable 300-bar panel can instead be validated by checking all 50 first-page price IDs via verify.mjs. On change, refresh all pages with the new pins. Stop on mixed sessions, missing bars or mismatched IDs. No provider fallback.
3. Keep the panel in PANEL as SYMBOL.json and the matching verification record in WORK/refresh.json. The record holds ids, day, at (UTC), historical and portfolioAsOf. A one-hour freshness guard applies to the verification time, not to the age of a market holiday. A private host chooses its question, tools and analysis based on available evidence. Use the stage4a config contract and verified facts for the selected issuers.
4. Run the commands below from the project root. Use the same workspace when resuming a historical job. Exit 2 indicates a pending host decision. Append decisions to the private config and resume. A stale writer lock requires inspection. Do not retry against a new ledger.

    LAB245_BASE=BASE node stage4b/run.mjs PANEL WORK historical
    node stage4b/run.mjs PANEL WORK current
    node stage4b/test.mjs PANEL WORK
    node stage4b/checks.mjs PANEL WORK

Historical acceptance uses a separate test ledger. Current mode reads an already completed 4A day and renders a brief without a new decision or slot. The existing scheduled data collection is not changed. A new current-day write path requires an explicit rollout decision and persistent host storage. The runner is invoked by the active host. It does not independently wake a model or schedule a recurring task.

## Checks

- Current session reuse, identical ledger bytes and zero new decisions. Test adverse cases with a private copy of a closed SQLite file via checks.mjs.
- test.mjs exercises the renderer, injected pages, identity changes and cutoff handling. Those fixtures cannot establish live coverage. Verify actual Dev inputs separately.
- A completed brief has a 50-symbol breadth count, five links in 2+2+1 order, source and session dates, usage and the underlying reports. It is a private HTML output. No trading action.
