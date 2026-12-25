# GOV-009 · local research cost control

A single SQLite file is the accounting boundary. Each stable run ID has immutable integer data and request limits. Supply approved caps explicitly. The fixture values of 5 data units and 3 attempts are synthetic. No live allowance is implied.

    from governance.cost.ledger import Ledger
    ledger = Ledger(private_path, "fixture-1", data_limit=5, request_limit=3)
    answer = ledger.execute("close-1", {"source":"fixture","input_id":"frozen-1"},
                            1, lambda: ({"close":100}, 1, 0))
    print(ledger.usage())

Use one key per logical operation and bind source, instrument, endpoint, cutoff, normalized arguments and frozen input identity in the payload. Only sanitized JSON results may be cached. Protect the database directory and keep credentials out of it. Keep the path, run ID and request keys stable across workers and retries.

| State | Action |
|---|---|
| New | Under a write lock, compare the maximum cost and request count to the remaining run budget. Commit one pending reservation before invoking the adapter. |
| Pending | Block new calls for this run, including after a process crash. A busy worker may read again after the first settles. |
| Complete | Count actual usage. Reuse identical results without another request. A changed payload or ceiling with the same key is a conflict. |
| Quarantined | Refuse further dispatch. Preserve known overages. Unknown amounts stay unresolved. Inspect the provider receipt and reconcile independently before any resumption. No automatic reset. |

The callback must be a trusted data-only adapter with a provider-enforced ceiling, no hidden retries, one request and zero AI access. It returns (JSON result, actual data units, actual AI units). The ledger detects invalid receipts after dispatch and cannot reverse charges. A pending reservation counts toward attempts even if a crash occurred before dispatch. When unknown is true, totals represent known amounts only. Never export those as final usage.

This is per-run protection. A new run or a separate file has its own budget. Account-wide limits, durable cloud coordination, authenticated provider reconciliation, token pricing and deployment are outside this local implementation.
