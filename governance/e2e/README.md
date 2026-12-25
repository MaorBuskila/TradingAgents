# GOV-008 · offline research workflow

Run from the repository root with Python 3.11+ and jsonschema 4.x.

    python -B -m governance.e2e.run

The runner loads the contract, cost and workflow tests, blocks common outbound calls in the runner process and fails on a failed or skipped test. SQLite files live in temporary test directories. The crash test starts a local child process. No credentials or service endpoints are needed.

The synthetic provider uses the GOV-006 example. A scenario selects the simulated path. The budget ledger records each call, the contract checks the resulting snapshot, the journal appends consecutive revisions and the display adapter reads only the requested decision. Timing fields are fixtures.

| Case | Required outcome |
|---|---|
| Quiet | No request, journal or report |
| Simple | One tool, no delegated work |
| Missing, stale or provisional price | Stop after the price read and explain the limitation |
| Complex | Two evidence records with a partial and completed snapshot |
| Later filing revision | Exclude the correction after the cutoff |
| Interrupt after provider commit | Resume from the saved result with the same report and two total simulated calls |
| Competing journal writes | A single winner, no overwritten evidence |
| Unknown cost or provider failure | Hold new work for reconciliation |

The separate recording tests read cloud243/result.json from the base branch. They check price series, return, moving-average distances, volume change, citations and the recorded Wait constraint for auto243a. The stored averages cannot be independently reconstructed from two bars. The recording does not prescribe how future research is routed.

The suite tests local adapters. Live model routing, browser rendering, remote storage semantics, real provider billing and investment performance require separate verification. GOV-003, GOV-004 and INT-029 remain independent release checks.
