# INT-030 · Integrated research build

Integration-only candidate based on 0a6f52fb4479d7628d41306268876545cc1adaa0. Keep dev/v24-upstream, sites and schedules unchanged. Discard the branch or the local output directory to roll back. No upgrade of the upstream gitlink.

## Build

From the project root, with Node 24, Git, Python 3, populated offline npm cache for the pinned lockfile and a new absolute output path, run

    WORKER_REPO=/absolute/worker-checkout sh integration/p030/build.sh /absolute/new-build

Worker b57f53d92fdd56ffc58f1928da2340a05d6ce3e8 and upstream d25ed9596a620534371509bad36966af32d732e0 are required. The build verifies 167 Git blobs and uses a fresh private directory. It compiles the original and integrated upstream graphs against the same adapter for paired regression, then builds the final engine with the revised risk schema, applies the Worker fix and verifies its output. The two changed cloud2432 inputs override the historical manifest. Run historical P028 and P029 scripts on their own commits. Their old fixtures lack required identity and counter history and their correlation diagnostic intentionally expects zero.

## Runtime

Import integration/p030/index.mjs from the output. It exports the integrated calculation functions, guarded settlement, decision projection, audit and reconciliation. The research function accepts a lab handler, private bucket and read or step request. The caller chooses the operation. It checks the zero-provider budget and input identity and keeps raw bars for historical context only. See INT-031 for the two Worker adapters. No automatic purchasing, provider calls or deployment. Audit and reconciliation are separate capabilities requiring explicit transport and authorization for live use.

The adapter rejects missing or mismatched accession, unexpected AI usage, nonfinite scaled facts, regressing counters and inconsistent instrument identity. Pre-change cached reports lacking identity or counters require review without retry. Account-wide quotas cannot be guaranteed by an after-the-fact counter check. The candidate returns null for undefined correlation and R squared, preserving a genuine zero correlation and zero beta. The SOFI route stays unavailable without authenticated source validation.

## Local verification, 26 December 2026

31 shared and 62 additional checks passed with zero failures. One optional raw SOFI capture was skipped. The 14 paired cases reproduced nine identical and five expected differences. The separate 2,000-case feasibility check went from 276 violations to zero. These are regression fixtures. No inference about portfolio performance follows. Provider tests use simulated transport. No live market finality or full Git worktree certification.
