# 4B historical continuity acceptance

Isolated Dev only. Base and rollback c4f2897a6d253d4167ca21885f69ac71bce5fc73. This module uses the existing 4A engine bridge and ledger and the 4B renderer. Never point a historical process at a live ledger. Each simulated close supplies the ledger clock. The test exercises multiple historical sessions in a single execution environment.

## Host contract

Use Node 24, a private run directory, and LAB245_BASE set to the checksum-pinned private bridge. Keep all input files, raw connector results, databases and HTML private.

- Call runClose from session.mjs with dir, cutoff (UTC ISO close from the exchange calendar), refreshPanel, readPortfolio, read, search, registry and choose. Submit closes chronologically. The host provides the issuer registry and chooses tools, specialist notes and conclusions after reading evidence. There is no scheduler or remote write in this directory.
- refreshPanel returns 50 raw daily rows with sufficient common history. Revalidate immutable IDs with stored bars offset 0. On change, refetch offsets 100 through 400 against the same ID. The runner discards bars after the close, requires 300 per symbol and checks the previous session boundary.
- readPortfolio accepts table_name, limit and offset scoped to the owner's project. A single saved draft with complete positions and no edits is supported. Reject ambiguous versions, edits, omitted account data or a draft saved after cutoff. This verifies the recorded membership, not a broker position history.
- read(url,tokenBudget) returns visible web text from the SEC including URL, line labels and link titles. search(query) returns search results including EDGAR links. Prefer submissions, otherwise discover filings through two archive queries. Validate the filing index, issuer, date, units, reporting period and prior-year column. The archive search is best effort and cannot prove completeness. This parser covers the tested quarterly layouts, including two Q4 earnings exhibits. Same-day filings are excluded. Amendments or unknown formats require review.
- The host can also call refreshSources and session separately. For private file handoff save the source object as DAY.json, and append host decisions to DAY.choices.json by ticker and revision. host.mjs PANEL DIR DAY supports this two-phase flow. A pending host can resume only from its matching checkpoint. A crash before the first checkpoint requires reconciliation. Backdated source changes are rejected on completed sessions.

## Verification

    node --test stage4b/continuity/*.test.mjs
    node stage4b/continuity/audit.mjs PANEL DIR
    node stage4b/continuity/export.mjs DIR PRIVATE.html

Dec 22, 23 and 24 2026 used 21:00, 21:00 and 18:00 UTC cutoffs. Inputs were refreshed from 50 stored Dev snapshots with 400 bars each. The same recorded portfolio version was available for all three dates. No new filing or portfolio revision occurred in that interval. All 15 symbol-days had refreshed comparative SEC inputs. The first pass used two-phase host decisions. The connected runClose repeat refreshed prices by ID, read the portfolio tables, rediscovered SEC documents and returned 5/5 completed reports per day without further dispatch. A stale search result initially stopped the refresh. The targeted second query fixed the observed miss.

SQLite integrity, 299-bar overlap, ordered 2+2+1 selections, checkpoints, SEC arithmetic, rendered links and stable retries passed. 15 reports across 11 issuers, 113 engine turns, 83 calculations, 15 host-supplied delegations, 15 finishes and zero external credits. Twelve adversarial source changes were rejected. The rotating fifth name was the highest-ranked remaining name each day. A separate fixture checks rotation under unchanged scores. This is historical acceptance, not three independent scheduled days or production approval.
