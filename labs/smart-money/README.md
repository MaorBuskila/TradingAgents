# Smart Money | SM-001 through SM-003

Isolated research only. Run `python -B -m unittest -v` here with Python 3.10+.
No dependencies, network, credentials, storage writes, production hooks or trading.
The test uses an explicit two-security scope. Never treat its omissions as exits
from the full portfolio.

## Evidence and replay

Coatue Management, CIK 1135730. Common shares only, summed across reported
manager rows. The input preserves each selected quantity. Index dates govern
end-of-day visibility. Ratios of one are test assumptions.

| Period | Filing date and index | Source | MSFT | NVDA |
|---|---|---|---:|---:|
| 2026 Q2 | [Aug 14](https://www.sec.gov/Archives/edgar/data/1135730/000091957426005478/0000919574-26-005478-index.htm) | [Table](https://www.sec.gov/Archives/edgar/data/1135730/000091957426005478/xslForm13F_X02/infotable.xml) | 2,936,409 | 6,055,197 |
| 2026 Q3 | [Nov 16](https://www.sec.gov/Archives/edgar/data/1135730/000091957426007862/0000919574-26-007862-index.htm) | [Table](https://www.sec.gov/Archives/edgar/data/1135730/000091957426007862/xslForm13F_X02/infotable.xml) | 6,458,119 | 6,252,100 |

Q3 was accepted late Nov 13. Nov 13 replay excludes it. Differences are
reported share changes. They cannot identify trade times, cash spent, net
exposure, manager intent or current holdings.

## SM-001 | Source review

Original implementation. Three MIT references, retain notices if reusing code.
Data redistribution and identifier mapping rights require separate review.

- [13f_analysis](https://github.com/joflay/13f_analysis/blob/main/src/sec_13f/sql/warehouse.sql)
  separates reported versions from resolved positions. Apply the cutoff before resolution.
  Its [screen](https://github.com/joflay/13f_analysis/blob/main/src/sec_13f/insights.py)
  estimates splits. Require independent corporate-action checks here.
- [EdgarTools](https://github.com/dgunning/edgartools/blob/main/edgar/thirteenf/models.py)
  exposes amendment type in the inspected model. Contract-test a pinned version before use.
- [13F.info](https://github.com/toddwschneider/sec-13f-filings)
  supports history by manager and security. Keep unknown identifiers unresolved.
  Never infer a ticker from issuer text alone.

## SM-002 | Compatibility and ingestion design

Base 55eb7e7d5604dd657ca73bf4ec11eddaeb8bd6fb. cloud2432 price windows
and indicator bundles do not supply this history. cloud243 dynamic selection and
evidence replay remain untouched. No fixed agent count, catalog change or API call.
Any future read-only evidence adapter must carry CIK, security, period,
accessions, source links, availability, cutoff, matched coverage and exclusions.

Use [SEC bulk files](https://www.sec.gov/data-research/sec-markets-data/form-13f-data-sets)
for history by filing window, then [submissions](https://www.sec.gov/search-filings/edgar-application-programming-interfaces)
by zero-padded CIK and accession primary XML plus information table.
Identify the client, cache immutable originals and back off at 429/403.
Budget two requests per second globally under [SEC guidance](https://www.sec.gov/search-filings/edgar-search-assistance/accessing-edgar-data).
Validate cover totals, units, XML version, instrument class, notices, shared managers
and completeness before emitting Filing. Quarantine unknowns.
[SEC FAQ](https://www.sec.gov/rules-regulations/staff-guidance/frequently-asked-questions-about-form-13f).

## SM-003 | Input contract

Normalized common shares in one fixed universe per run. Require full scope coverage
on initial filings and restatements. For additive amendments require the entire
increment. Separate put/call and principal amounts upstream. No valuation input.
Only include verified public filings through cutoff. With day precision use
official filing date at day end, simulate no earlier than the following session.
Same-day ambiguity, orphan additions and incomplete groups block comparisons.
A full restatement supplies a complete base. A late addition applies prospectively.
Caller supplies verified current/prior share multipliers by security, including 1.
Missing factors suppress changes. Use matched manager count plus rejected groups
and factor omissions to assess coverage.

## Next gates

- SM-004. Build and verify importer, freeze 30 managers with documented selection
  and historical eligibility. Include former managers before making claims about performance.
- SM-005. Count independent increases less decreases divided by matched eligible
  managers. Report entries, exits, denominator and passive cohort separately.
- SM-006. Walk forward with matured training labels only. Test 30/90/180/365
  calendar days, delisting returns, turnover, costs, drawdown, market and sector
  excess returns. Compare shuffled manager scores and size/sector matched controls.
- SM-007 through SM-010. ETF flows, optional evidence tool, stock page and Israel
  remain proposals. No scheduled collection or performance claims.
