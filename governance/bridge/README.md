# GOV-004-R1 · isolated cloud verification

On 25 December 2026 UTC the ChatGPT host used the private NVDA dynamic lab with a new run key gov34eb3a. The existing cloud243 Worker invokes the original engine per step. Its snapshot covers 23–24 December. No other run was modified.

From the repository root with Python 3.11+ and jsonschema 4.x, run these offline checks.

    python -B -m governance.bridge.verify
    python -B -m unittest governance.bridge.test_adapter
    python -B -m governance.e2e.run

## Observed path

1. A local GOV-009 SQLite ledger reserved each dispatch before the host forwarded the request to nvda243_research. The relay accepted only this run with ten maximum attempts and zero provider units. The host supplied the reply atomically through a private scratch directory. The ledger stored each receipt. An overlapping read was locally blocked while a reservation was pending and was issued after settlement.
2. The initial read returned revision zero. The host chose returns_risk, attempted a stale step at revision zero, then reopened revision one. The Worker rejected the stale step and the original history was identical. The host next requested a calculation against the supplied 50-session average and submitted a cited Wait response.
3. The final independent read matched revision three, two evidence IDs and the submitted result. The seven dispatched calls took 48,057 ms in aggregate including relay overhead. The lab uses no Tauric endpoints. Zero credits reflect the data-only lab design. There is no provider balance measurement or ChatGPT token accounting.
4. The local adapter imported the final view through GOV-006, GOV-008 journal delivery and display projection. Duplicate delivery inserted no new revision. The captured result is partial because price finality and market publication times were unavailable. Replaying the recording also checks the calculation inputs, results and citations.

The file capture.json preserves the final view and compact receipt trace. The relay is a host boundary for this experiment. It has no credentials or standalone live transport. Never reissue this run. Original intermediate views were checked at collection. Offline verification checks the retained trace and cannot independently attest to remote storage.

## Release limits

This proves host-directed cloud tools and recovery between requests. The Worker supplies a fixed Wait constraint and a stored snapshot. The ledger and journal ran locally. A continuous ModelClient session with fresh inputs, actual optional delegation, interruption during tool execution, shared durable accounting and browser readback remains unverified. No production wiring or deployment is included.
