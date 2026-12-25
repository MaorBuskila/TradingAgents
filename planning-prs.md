# PRS track — implementation milestone

2026-12-25 · feature/upstream-improvements · base ce7781ca8e0dffa998feb7044f897234cf57eb8d

Three subagents implemented disjoint folders; the coordinator verified hashes,
applied combined patches, tested the original engine and reviewed overlap.
See [prs-lab/README.md](prs-lab/README.md) for commands, source PRs and results.

- [x] PRS-DATA — #1782 and #1780 actual optional engine overlay, combined typecheck/build/lint, 12 fixture tests and CFTC engine smoke.
- [x] PRS-COMPUTE — #1810 original risk regression (3), #1406 pure valuation helper (13). #1816 optional patch applies, pending dependency/runtime testing.
- [x] PRS-EVAL — #1700, #1612, #1087 implemented as independently tested helpers (14); not connected to live journal/host state.
- [x] Coordinator: #1809 main review callback optional (three smoke modes), #1762 event projection (3). No new server.
- [ ] Real CFTC source and news provider test when authorized; check actual release date, freshness, rate limits, and no-key original expert coverage.
- [ ] Integrate valuation and evaluation via explicit adapters; test against real dated data and archived decisions; no automatic weight changes.
- [ ] Install TA-Lib 0.8.4 in approved lab; test build, runtime, Worker.
- [ ] Coordinate integration with ENGINE branch owner, review interfaces and run cross-branch regressions before any deployment.

No modification to upstream gitlink, active Site, private Dev site, schedules or live research. No paid API.

## PRS2 · 2026-12-25 · read-only integration checks

- Live CFTC TFF combined 13874A matched the latest two raw observations.
  The default runner now applies qa/cadence.patch after the data patch.
  The tentative Wednesday/Friday publication schedule from Dec 16 2026
  includes the Dec 25 omission and listed delayed 2027 releases. Recheck
  exceptions for later years. The legacy weeks argument counts reports.
  See [public replay and limitations](prs-lab/live/CFTC.md).
- [Journal adapter](prs-lab/journal/README.md) handled the real Dev aggregate.
  No settled decisions. Detailed rows and frozen forecasts are still needed.
  A single pick per day cannot support a within-day permutation control.
- qa/coverage.mjs checks article metadata separately from source availability.
  Never promote context to claim verification. Snapshots remain private.
- [Compatibility](prs-lab/compat/README.md) checked ENGINE a42b62e7 locally.
  Four scenarios passed on both builds. No cloud state was written.
- Reproduce the lab using the existing README, then run
  PRS_OVERLAY=/path/to/build node --test prs-lab/*/*.test.mjs
  (43 tests), 13 Bun fixture tests, 3 risk tests and the default engine smoke.
  Lint, typecheck and build passed. Both optional patches apply together.
  TA-Lib runtime is still unverified. No merge or deployment.
