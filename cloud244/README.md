# LAB-244 · NVDA research

The private run, site URL, source metadata and captured result are excluded from this public branch. For the replay, supply an authorized export of the lab's /state response as cloud244/result.json. The public historical fixture already present in cloud243 reproduces the frozen inputs after removing its decision fields.

This independent Worker owns one NVDA run and one private R2 namespace. The manifest binds BUCKET and exposes MCP. The site has one allowed owner. No schedules, order placement, external inference, paid tools or provider credentials are configured.

## Control flow

The host reads nvda244_research, selects a tool and supplies the arguments, revision and purpose. The original TradingAgents engine at d25ed9596a620534371509bad36966af32d732e0 restores its session and EvidenceStore, executes the selected tool and returns the result. The host receives each result before choosing what to ask next. Its free-text synthesis must cite actual evidence. The objective contains no target verdict. The original engine source is unchanged. This is a host-driven session with a new engine instance per turn. It does not test autonomous specialist delegation or continuous model transport.

The Worker implements the zero-credit profile of GOV-009 using conditional R2 writes. A reservation counts before computation. At most 12 attempts including errors and the final response are allowed. Tool attempts stop at 11 to leave room for synthesis. Identical completed operations replay without another charge. Stale or conflicting operations fail. Pending work can be retried after 60 seconds with the same input only. This is safe for pure local calculations. Paid operations need separate provider reconciliation. The usage request count measures successful computations. Elapsed time covers Worker processing around engine turns and excludes host reasoning and network round trips.

The final checkpoint, journal and GOV-006 envelope commit together. The UI reads the same object. A completed report describes a finished analysis, with trading disabled and unconfirmed market finality explicitly marked. There is no independent financial data verification. The input is frozen for reproducibility.

## Reproduce

Use Node 24, Git, the initialized pinned upstream checkout, offline npm cache and esbuild 0.28.2 on PATH. From the root run

    node cloud244/prepare-input.mjs
    bash cloud244/engine/build.sh
    node --test cloud244/test-*.mjs cloud244/engine/smoke.test.mjs
    bash cloud244/build.sh /tmp/nvda244.js
    node cloud244/verify.mjs

The actual build used a scratch copy of the pinned source graph retrieved through GitHub, the locked dependencies and the existing cloud243 engine transport. The Git checkout wrapper is supplied for reproduction. The generated bundle lives in the private Site source repository.
