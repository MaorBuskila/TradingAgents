# SEC quarterly evidence · v22.7

This opt-in collector is read-only. No provider settings, application defaults, runs or scheduled jobs are modified. Call it from an isolated research worker with Python 3.12, requests and lxml (tested with lxml 6.1.1). The last package parses earnings exhibits. The primary filings use the Python XML parser.

```python
from tradingagents.dataflows.dq_sec import collect

result = collect("NVDA", cutoff_iso8601, archive=path_to_private_snapshot)
```

With an archive the collector never makes HTTP requests. It reads `raw/<symbol>-submissions.json`, `raw/<symbol>-companyfacts.json` and `raw/<symbol>-<accession>.htm`. The optional 8-K documents use the suffixes `-index.htm` and `-release.htm` after the accession. If present, the manifest's files mapping must contain the expected SHA-256 for each file read. Use a trusted snapshot. Checksums detect accidental alteration but do not authenticate the manifest itself.

For fresh data omit archive and pass the operator's organization and contact email as `user_agent`. The client requests only data.sec.gov and www.sec.gov, rejects redirects, and spaces requests by at least 0.4 seconds in one worker. Coordinate the overall [SEC fair-access limit](https://www.sec.gov/about/developer-resources) across callers. Built-in ticker mappings cover NVDA, MSFT and AAPL. Other US-GAAP issuers require an explicit CIK and may use unsupported disclosures.

## Evidence and missing data

1. Check the ticker, CIK, accession, form, report date, filing day and time of acceptance against [SEC submissions](https://www.sec.gov/search-filings/edgar-application-programming-interfaces). Require a zoned timestamp. SEC acceptance is the availability proxy. A present-day reconstruction of previously accepted filings does not prove historical vendor ingestion time. The recent submissions file limits the historical window. Selected amendments require manual review.
2. Use the most recent accepted 10-Q or 10-K and the preceding quarter if present. Query [CompanyFacts](https://www.sec.gov/search-filings/edgar-application-programming-interfaces) for the exact accession, end, filing date, form and units. Check the primary filing's undimensioned inline US-GAAP disclosures for the same issuer and period. The API and inline document are two representations of the same filing. When one fails, retain the available evidence and report partial coverage. If SEC submissions cannot be checked, withhold all fields. Material conflicts withhold the packet.
3. Balance sheet figures are end-of-period carrying amounts in USD. Debt covers reported borrowings excluding leases. Prefer aggregate current debt plus noncurrent long-term debt. Otherwise combine maturities and noncurrent debt, or the reported term-debt aggregate, with short-term borrowings or commercial paper when identified. A current aggregate is never added to its own component. Issuers with other debt structures need separate mapping.
4. Prefer a quarter reported directly. For additive flows a difference is eligible only with the same concept, fiscal start, unit, adjacent periods, and separate eligible filings. For a 10-K use the year less its first nine months. EPS is diluted USD per share and is never subtracted. The fallback parses a dated Apple quarterly EPS table and an NVIDIA cash-flow reconciliation from the corresponding linked Item 2.02 exhibit. Unknown exhibit layouts can leave fields unavailable.
5. Strict capex means cash paid to acquire PP&E, recorded as a positive amount. Strict FCF is operating cash flow less that standalone amount. Keep combined productive-asset purchases separate. NVIDIA's issuer-defined non-GAAP FCF is a different field, retained only with all three component rows and matching arithmetic. Its quarterly cash-flow figure takes priority over a cumulative difference if the discrepancy is at most one million USD, the published precision of that supported table. The alternate calculation, inputs and discrepancy remain visible.

The packet exposes status, issues, period age and fields. Verified means the required fields are covered and the checks completed. Missing inputs, missing required fields or a report period older than 135 calendar days yield partial coverage. The age rule is a research setting. Optional issuer-specific fields may be null. The tests are offline and can be run via `python -m pytest -q tests/test_dq_sec.py`.
