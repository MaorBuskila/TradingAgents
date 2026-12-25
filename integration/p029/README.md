# INT-029 · ENGINE handoff and integration results

Review candidate only, 25 December 2026. Integration base and rollback point a3d469694d1ea1b31f3156ac379ef05c268f1239. No deployment or migration.

## ENGINE review requested under GOV-003

The ENGINE owner retains control over dev/v24-upstream at 55eb7e7d5604dd657ca73bf4ec11eddaeb8bd6fb. The proposed engine.patch targets only cloud2432/lib/tauric32/audit.mjs (Git blob 6d775ce27410ba18bf00673b410358d2b74a19db). Check that blob before applying in a separate review checkout. The patch is applied only to temporary files by this suite.

| Injected defect | Prior result | Candidate behavior |
|---|---|---|
| Missing report and value accessions | complete | invalid_accession before reserving the request |
| AI counter increases by one | complete | stopped, empty facts |
| Scaled value overflows | complete with null after serialization | partial, invalid fact omitted |

Only complete results with verified provenance and counters should be consumed. Duplicate or mismatched quarterly facts cannot satisfy the check. Historical cached supplements lacking the new meter fields return stopped with unverified_cache. Do not invalidate the lock or recharge automatically. A changed account counter cannot establish which caller used credits. The meter checks detect unexpected usage but cannot reserve an account-wide quota.

Requested ENGINE follow-up is to review cache compatibility and the proposed patch, run the adapter suite in the owner checkout and record its decision and SHA in the shared plan. Owner acceptance is pending.

## Reproduce locally

From the repository root on Node 24 with Python 3, Git and the locked npm packages already cached, run

    WORKER_REPO=/absolute/path/to/worker-checkout sh integration/p029/verify.sh

The script copies only the listed inputs into an empty directory after comparing Git blob IDs with sources.json. The 167 IDs were checked against GitHub at the integration base, TauricResearch/TradingAgents d25ed9596a620534371509bad36966af32d732e0 and Worker b57f53d92fdd56ffc58f1928da2340a05d6ce3e8. This is a verified source subset. Full Git checkout metadata was unavailable, so the clean worktree and gitlink checks remain separate. No credentials are needed.

- P027 built both variants, 31 shared checks per side. Both Worker replays passed. The separately built candidate with the ENGINE patch passed those 31 checks and 16 P028 audit and replay checks. All 14 paired outputs matched the allowed baseline and five expected changes.
- P029 passed 31 tests with one skipped. Includes 19 adapter tests, six settlement tests, four bank tests, one correlation diagnostic and one local MCP recovery test. These suites overlap. The scripted transport does not validate autonomous cloud routing or live spend.
- Recovery lost the reply after storage committed, then rejected a stale retry, preserved evidence and admitted one competing write. Decision deduplication is a separate read projection. This does not prove exactly-once external requests before persistence.
- Rounded historical NVDA and SPY inputs cover a split. Finality and fees are simulated. Basis checks run in the harness. Live finality remains unverified.
- The correlation diagnostic reproduces a zero relative correlation versus an undefined matrix cell for constant returns. Treat the correlation as unavailable for diversification. Runtime normalization requires owner review.
- The SOFI test uses SEC facts in a simulated transport through the compiled provider and statements tool. It rejects 22 mutations. A private absolute SOFI_RAW_JSON path enables the additional raw response test. Use the ten-digit CIK and check provenance before mapping. The older P028 mapped-only comparison assumes an unpadded CIK and omits raw fields, so it is excluded here. Validate actual capture origin separately.

Hold promotion pending owner review, an authentic SOFI response, real adjusted-price and finality evidence, correlation handling and full checkout verification.
