# P026 isolated integration

Base 55eb7e7d5604dd657ca73bf4ec11eddaeb8bd6fb (v24.3.2). From the repository root with Node 24, Git, and upstream d25ed9596a620534371509bad36966af32d732e0, run:

    WORKER_REPO=/absolute/path/to/b57f53d9-checkout sh integration/p026/verify.sh

The separate v23.20 checkout is optional. Only the scratch tree receives the patches. No deployment or changes to the submodule, production settings, provider calls or active jobs.

The three P026 branches and the file changes from #5–7 are included. decisions.mjs is the read-only projection from #4. No unrelated engine, UI, PRS3 or automation changes. The suite covers source-level fixtures and mocked v24.3.2 transport, not a full agent run or live provider reconciliation.

35 baseline tests passed, including 7 engine audit tests, and 9 correlation checks on the patched copy (8 reruns). All three upstream overlays applied together. The optimizer probe ran 2,000 cases. The separate Worker replay verified null Sharpe for constant returns and retained tiny genuine moves. See REVIEW.md for the original findings.

The correlation candidate applies a four-epsilon range guard only to derived returns. The geometric regression failed on baseline and passed with the overlay. The missing-price candidate reports omitted closes and never infers holidays. FCF and bank tests use synthetic prevalidated inputs. Bank XBRL selection occurs outside this provider wrapper and remains unverified. Review interest warnings with a directly supplied discount rate before promotion. Verify full build, real provider data, agent recovery and policy regressions before deployment.
