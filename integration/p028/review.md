# INT-028 · Independent review of draft 10

Hold promotion. Reviewed integration/v24 at f0bfed99fc9f884a6b25adf9143a1e478121a69c against dev/v24-upstream at 55eb7e7d5604dd657ca73bf4ec11eddaeb8bd6fb. All line references use that integration snapshot. The overlays run in temporary copies. This review made no live provider calls.

## Evidence and metering

The following issues belong to the inherited ENGINE adapter in cloud2432/lib/tauric32/audit.mjs. Draft 10 does not change that file. Transfer fixes to its owner. Its SEC supplement targets NVDA (lines 10, 135–140). It cannot establish a bank statement match.

I ran the exported reconcile function on Node 24.24.0 with an in-memory store, a finished 30-attempt report, an injected transport and three quarterly facts. The synthetic meter reported 30 used data credits with 3,000 allowed and none held. The original report started at zero. I used an end date of 2026-10-25, a 2026-07-27 start for flows and no start for assets, USD amounts of 10 and a multiplier of 10. Each row changes one condition.

| Independent probe | Observed JSON result | Required check |
|---|---|---|
| Omit accession from the report filing and all returned values | complete with three 100s and no accession | Lines 140–144 compare two missing identifiers as equal. Require a valid nonempty filing ID before the request and exact matching IDs on facts. |
| Increase the AI meter from 0 to 1 at the final read | complete with aiDelta 1 | Lines 136–144 record deltas without checking them. Flag an unexpected change for investigation and block acceptance. A shared meter alone cannot attribute usage. |
| Set each unscaled amount to 1e308 | complete with three nulls after JSON serialization | Lines 141–144 count keys even when multiplication overflows. Validate the scaled product and require finite stored values. |

Bank tests in p0/banks/banks.test.mjs lines 2–6 and 29–40 begin with normalized synthetic lines. A second public source can corroborate an issuer filing. To verify the production mapping, compare a captured provider statement with that exact accession, CIK, period start and end, currency, scale and total revenue definition. Keep component revenue separate.

## Replay and data compatibility

- integration/p027/compare.mjs lines 5–15 accept a case removed on both sides and two absent provenance fields. Require the expected case set and explicit evidence on engine cases. integration/p027/cases.mjs lines 24–30 check recovery of payloads after serialization. Check the restored evidence identity and provenance too.
- integration/p027/pr1810.patch lines 30 and 83–86 encode zero correlation for a constant asset relative to a varying benchmark. integration/p027/compare.mjs line 12 expects null matrix cells for constant returns. Before displaying these together, test the same constant and varying pair through both APIs and prevent an undefined correlation from being interpreted as evidence of diversification.
- integration/p027/cases.mjs lines 4–12 and 32–35 use synthetic weekdays and closes. Confirm exchange dates, split and dividend basis, fees, timestamps and finality on matched source records before inferring real portfolio behavior.

## Rollout

integration/p027/run.sh lines 9–24 copies source and dependencies without checking their revision. integration/p026/verify.sh lines 17–26 skips Worker replay successfully when WORKER_REPO is unset. A passing exit code alone is insufficient. Record clean checkouts, the upstream pin d25ed9596a620534371509bad36966af32d732e0, the matching Worker revision b57f53d9, locked dependencies, both Worker passes and a fresh compiled comparison. Require separate review of the actual runtime wiring and interrupted requests before rollout. The baseline for discarding these review additions is f0bfed99fc9f884a6b25adf9143a1e478121a69c. No deployment requires rollback.
