# GOV-006 · v24 research interchange, revision 1

Review draft based on ENGINE 55eb7e7d, integration a3d46969 and governance a24e7270. The schema version identifies this interchange independently of engine releases. No adapter is enabled. Only a synthetic example is included.

## Boundary

One snapshot represents one instrument and one decision at a UTC information cutoff. A quiet day may have no envelopes. Completed means the research response is finished, including a possible decision to wait. It gives no trading permission. Partial means work or measurement is missing. Blocked explains why research cannot proceed. Unknown counters are null. No new spend is authorized. A missing source must never become a synthetic observation.

| Producer or consumer | Mapping and acceptance |
|---|---|
| ENGINE and ModelClient | Keep the external run_id distinct from the MCP run alias. Bind input_id to a frozen manifest of priceId, run alias, calendar, sources, units, adjustment method, upstream version, policy and model settings. Record each actual call with its original ID, reason and allowlisted scalar arguments. Store complex inputs only by sanitized reference. Omit credentials, private URLs and model reasoning. |
| Market data and PRS | Use exchange session dates and finality from the source. price.as_of is the observation time or attempted cutoff for unavailable data. Currency is the requested quote currency. For unavailable data use final=false. Gate signals separately on a fresh final bar and compatible adjustment basis. Match sessions, splits, benchmark, currency and fees before comparisons. |
| Evidence and Smart Money | Cite immutable source records via URI and local evidence ID. Retain accession, CIK, units, scale, amendments and metric definitions in the referenced record. A holdings period is distinct from its SEC publication time. Filter corrections by availability at cutoff. Quarantine unmatched identifiers or nonfinite values. |
| Journal and integration | Index by run_id, input_id and decision_id. Preserve distinct instruments. CAS on revision, append immutable evidence and routing. Bind each operation key to its normalized payload before any side effect. A durable ledger must return the saved result for identical retries and reject changed payloads or stale revisions. Reconcile uncertain effects before retry. |
| UI and briefing | Render actual steps and decision references, including zero delegates. Show timestamps, basis, limitations and usage. The legacy archive keeps its own reader. Never substitute the latest decision when a requested ID is missing. |

## Checks

Use Python 3.11+ and jsonschema 4.x from the project environment.

    python -B governance/contract/test_contract.py
    python -B governance/contract/validate.py governance/contract/example.json

Pass the previous snapshot as a second file to validate an adjacent transition. This conservative profile requires retrieval by cutoff. Historical backfills retrieved later need a separate point-in-time review. Treat stale or uncertain observations as context only. Each provider must define freshness thresholds. Unsupported versions must be quarantined.

The offline checks cover structure, timestamps, references, zero AI credits and adjacent transitions. They cannot establish claim accuracy, sanitize inputs, guarantee durable deduplication, authorize costs or verify the live provider. Before adoption require a no-delegation case, multi-tool serialization, interrupted write with retry, duplicate journal delivery, revised filing, nonfinal bar, quiet day and a linked UI readback. Release remains subject to GOV-003 through GOV-005.
