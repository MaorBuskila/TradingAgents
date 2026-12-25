# GOV-003-R1 · Independent INT-029 review

**Hold promotion.** The proposed change handles the three reported failures. Two additional contradictory inputs still reach `complete`. ENGINE owns the decision and any repair. No adapter was changed.

## Reproduce offline

Use Node 22+ and Git with these two unmodified local trees, or directories containing just the named files.

| Argument | Commit | Required file |
|---|---|---|
| ENGINE | `55eb7e7d5604dd657ca73bf4ec11eddaeb8bd6fb` | `cloud2432/lib/tauric32/audit.mjs` |
| INT029 | `0a6f52fb4479d7628d41306268876545cc1adaa0` | `integration/p029/engine.patch` |

Run `node governance/verification/engine/check.mjs "$ENGINE" "$INT029"`. The script verifies the two SHA-256 digests, applies the patch in a disposable directory and invokes both versions of reconcile with an in-memory bucket and synthetic transport. Each probe repeats the operation to check for redispatch and changes in the completion verdict. Exit 2 signals unresolved probes. An assertion or input failure exits 1.

## Observed on Node 24.24.0

All three baseline defects reproduced. Nine patched scenarios matched their expected verdicts.

| Scenario | Patched verdict | Simulated requests including replay |
|---|---|---:|
| Positive control | complete | 3 |
| Missing accession everywhere | invalid_accession | 0 |
| AI count increases | stopped | 3 |
| Scaled value overflows | partial | 3 |
| Duplicate matching fact | partial | 3 |
| Wrong accession on one fact | partial | 3 |
| Legacy cache without meters | stopped | 0 |
| Cumulative use reaches 100 | complete | 3 |
| Cumulative use reaches 101 | stopped | 3 |

The overrun is detected after dispatch. This test cannot establish that the provider enforces the cap before billing.

## Open findings

- **Counter rollback** — The finished report ends at 30 data credits. A subsequent preflight at 5 and postflight at 6 passes because comparison starts at the original zero. Require a monotonic chain including the final audit meter and the cached supplement. Stop before the financials request when counters regress or the billing period cannot be reconciled.
- **Issuer mismatch** — A response explicitly labelled `security:MSFT` with matching synthetic NVDA filing identifiers is accepted as complete. Reject conflicting instrument identity before consuming facts. Confirm the actual provider identity fields with ENGINE before deciding how to treat an omitted identifier.

Both probes returned complete after three simulated requests and again on replay. They show adapter behavior under inconsistent inputs. They provide no evidence of such responses in live traffic. A full checkout, actual Worker execution, SOFI mapping and market price validation remain separate checks.

## Candidate for ENGINE review

The script also applies [candidate.patch](candidate.patch) on top of INT-029 in the disposable copy. All 11 probes passed there, including both new failures. The gate still returns 2 for unmodified INT-029. The candidate requires the expected number of stages, monotonic counters and NVDA identity on fresh or cached results. The exact instrument key is a conservative fixture assumption. Confirm availability on the financials endpoint before adoption. Missing identity will stop processing. No change to the shared adapter or cache has been made.
