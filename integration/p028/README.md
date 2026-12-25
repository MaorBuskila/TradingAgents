# INT-028 · Draft 10 verification

Hold promotion. This change adds offline tests and review material only. Discard this branch to return to f0bfed99fc9f884a6b25adf9143a1e478121a69c. No runtime changes.

## Reproduce

From the project root with Node 24 and the submodule initialized, run

    (cd upstream && npm ci --ignore-scripts)
    WORKER_REPO=/absolute/path/to/worker-checkout sh integration/p028/verify.sh

For offline review without rebuilding, run `node --test integration/p028/*.test.mjs`. Set SOFI_PERIOD_JSON to a private path containing a mapped FY2025 StatementPeriod to check an actual capture. Inspect the capture's origin separately. Never commit credentials or private responses.

## 25 December 2026

The GitHub connector supplied the relevant source graph at d25ed959 and Worker modules at b57f53d9. Used Node 24.24.0 and offline npm ci with the upstream lockfile and install scripts disabled. Ran P027 directly and checked its fresh output with replay.mjs. The connector supplied files without Git metadata, so checkout checks in the new wrapper could only be tested for rejection. The submodule pointer itself needs confirmation in a full checkout.

- Both builds passed 31 shared checks each. The overlapping P026 runs passed 55 and 9 tests. Three integrated risk tests passed. Both Worker replays and engine evidence restoration passed.
- 14 pairs reproduced the reviewed baseline and exactly five changes. The optimizer produced 276 strict feasibility failures before and zero after across 2,000 synthetic inputs.
- 20 local P028 checks passed. One provider capture test was skipped. The audit test exercises an acceptance condition local to this suite. The live ENGINE adapter still accepts the three invalid fixture responses described in review.md.
- For SOFI the public series agrees with rounded post-provision values in all three periods. The SEC filing reports total net revenue before this provision. Do not substitute a differently defined metric. No live Tauric capture, autonomous cloud run, portfolio policy certification or real adjusted-price comparison was performed.
