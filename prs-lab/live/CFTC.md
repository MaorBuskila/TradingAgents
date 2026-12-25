# CFTC TFF smoke test

Run from the feature branch root after preparing and compiling a PRS overlay.
Substitute its directory for the example path.

```sh
PRS_OVERLAY=upstream-verified-test node --test prs-lab/live/cftc-probe.test.mjs
node prs-lab/live/cftc-replay.mjs upstream-verified-test
node prs-lab/live/cftc-probe.mjs upstream-verified-test --live
```

The CLI makes an explicit, keyless, read-only request to the
[CFTC TFF combined dataset](https://publicreporting.cftc.gov/Commitments-of-Traders/TFF-Combined/yw9f-hn96).
It compares the two most recent observations for contract 13874A with
the result of the compiled provider using the same response. It suppresses
other report families and fallback searches. No LLM is called. Exit 0
requires matching positions, dates and change since the previous report.
The SPY proxy measures E-mini S&P 500 futures and options positioning.
It does not measure holdings in SPY. A match establishes numeric agreement
only. This diagnostic does not authorize decisions or backtests.

The 2026-12-25 19:00 UTC TFF request returned HTTP 200. The replay preserves
the two matching public observations from that response. Its HTTP status
is simulated. Report dates were December 21 and 16, and the leveraged funds
net change was -189,115 contracts on a futures-equivalent basis. An earlier
attempt across all three report families timed out. The two other families
remain unverified.

The original PRS weekly estimate marked the December 21 observation as
older than expected. The [CFTC release schedule](https://www.cftc.gov/MarketReports/CommitmentsofTraders/ReleaseSchedule/index.htm?page=1)
now lists semiweekly reports, with holiday exceptions. Actual publication
time cannot be established from a current snapshot. Always retain the
observation timestamp and distinguish report-to-report changes from weekly
changes.
