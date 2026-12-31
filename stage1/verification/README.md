# Stage 1 independent verification · 2026-12-26

**PASS** for INT-030 reconciliation in isolation. **HOLD** for engine promotion. The shared integration/int-030 branch now includes INT-031 at 62a05b7b3937a5408f18c6b8f3435b5483e894dc. ENGINE remains unchanged.

| Input | Pinned revision or overlay | Cases passed |
|---|---|---|
| dev/v24-upstream | 55eb7e7d5604dd657ca73bf4ec11eddaeb8bd6fb | 1/11 |
| INT-029 base | 0a6f52fb4479d7628d41306268876545cc1adaa0 · INT-029 patch on ENGINE | 5/11 |
| Local GOV-003-R1 | governance/verification/engine/candidate.patch on INT-029 | 11/11 |
| INT-030 at INT-031 head | audit.mjs blob facf55327bf05fcae284116a019c82534e07ec22 | 11/11 plus 2/2 identity cases |

INT-029 still allowed an incorrect instrument and a data meter rollback on fresh and cached results. It also missed a rollback or AI usage in an intermediate stage. The local overlay passed these cases and the controls for valid replay, missing accession, AI usage change, numeric overflow and contradictory cached AI usage.

The candidate requires the report instrument key. The initial historical fixture lacked this key and failed the positive control. The revised control supplies security:NVDA for all four versions. Two additional candidate checks confirm that missing or conflicting prior identity stops reconciliation before financial data is requested.

INT-031 received source review only. Its system.mjs compares the recorded 244 choices and the first 245 answer. The next two 245 steps are scripted. Full build and private replay were not independently rerun here. This does not verify autonomous model inference or a new lab run.

Run from the governance tree with Node 22 and Git. Inputs are separate local checkouts at the revisions above.

```sh
sh stage1/verification/review.sh /path/to/engine /path/to/integration
```

The script pins the two upstream inputs by SHA-256 and applies patches only to a temporary copy. Its exit status allows expected baseline failures and checks the final local overlay. For a newly assembled, reviewed candidate with the same reconcile interface, run the standalone gate directly.

```sh
node stage1/verification/accept.mjs /path/to/candidate/cloud2432/lib/tauric32/audit.mjs
# For the pinned INT-030 audit module only, include both prior-identity checks
node stage1/verification/accept.mjs /path/to/int030/cloud2432/lib/tauric32/audit.mjs --int030
```

Exit 2 means HOLD. Investigate fixture incompatibility before attributing failures to the engine. These tests use synthetic in-memory records and mock requests. They establish no live provider result, SOFI coverage, adapter approval, final decision or deployment. Recheck both owner revisions before changing status.
