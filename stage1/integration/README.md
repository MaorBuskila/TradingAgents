# S1-06 private lab intake

Source [INT-030/031 at PR 16](https://github.com/MaorBuskila/TradingAgents/tree/62a05b7b3937a5408f18c6b8f3435b5483e894dc/integration). This scoped integration keeps the engine pin and deployment boundaries unchanged.

* audit.mjs is byte-identical to cloud2432/lib/tauric32/audit.mjs at blob facf55327bf05fcae284116a019c82534e07ec22. Keep it entirely outside the Worker import graph. Its period-specific reconciliation is for offline regression only. No private key or live provider access is required or authorized by the test.
* gate.mjs uses the original inspectPrices from integration/p030/data.mjs and adapts the run and terminal guards from integration/p030/index.mjs. Unadjusted prices are always ineligible for settlement. A confirmed vendor close may still support historical research. Input validation does not prove provider authenticity.
* test-gate.mjs adapts input continuity, zero spend and terminal checks from integration/p031/system.mjs. The session tests exercise duplicate suppression and recovery. No scripted specialist responses from INT-031 are used in live research.

Run offline from the project root.

    node stage1/verification/accept.mjs stage1/integration/audit.mjs --int030
    node --test stage1/integration/test-gate.mjs
    node --test stage1/engine/test.mjs

This does not merge the full upstream quant, memory or bank changes. It does not authorize Tauric, SOFI, trades or publication.
