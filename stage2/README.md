# Stage 2 · isolated five-stock research

Based on stage 1 at 35c0304c. No deployed code, MCP registration, scheduler,
account data, orders or paid provider calls. Revert by dropping the isolated
stage2 directory. Keep outputs and SQLite databases outside the repository.

Use Node 24 with the initialized upstream submodule at
d25ed9596a620534371509bad36966af32d732e0. For the engine and host modes,
first build the existing LAB-245 bridge with its offline dependency cache.

    node --experimental-transform-types stage2/run.mjs /tmp/metrics metrics
    bash cloud245/engine/build.sh
    LAB_ENGINE=1 node --experimental-transform-types --test stage2/{test,data/test,ui/test-render}.mjs
    node --experimental-transform-types stage2/run.mjs /tmp/engine engine
    node --experimental-transform-types stage2/run.mjs /tmp/host host
    python stage2/ui/test.py /tmp/host.html

A fresh prefix starts an independent batch. Append a symbol and a quoted
question to run a single case. The metrics and engine CLIs compute all
available metrics in fixed order, with the original evaluator and full
bridge respectively. Only host mode interprets a question through caller
decisions. The CLI prompts for JSON choices with name and reason. A finish
can include a summary citing all evidence IDs in square brackets. Delegate
requires agent, task and a host-provided report citing the evidence.
The specialist transport validates the handoff, without a separate model.

For programmatic operation use batch({file,requests,choose,read}) in batch.mjs.
Supply unique {id,symbol,question} requests, one per ticker in a view, and
a free read-only choose(context) returning a decision. A rendered-page read
callback enables rechecking the pinned historical quarter. Without read the
source is the frozen dataset. Keep distinct environments, inputs and modes in
separate DBs. Retries restore the snapshot and replay accepted decisions
against the same evidence. Up to three attempts and a 60-second lease per
step. After process loss call again following lease expiry. No background
poller or external side effects. IDs are immutable, use new IDs for new data.

## Acceptance on 2026-12-26

* NVDA, MSFT, SOFI, TSLA and XOM each have 50 Stock Analysis daily Close
  observations for 2026-10-15 through 2026-12-24, excluding dividends.
  The internal unadjusted-close label distinguishes Close from Adj. Close.
  No finality or total-return claim. Historical snapshots link each issuer's
  10-Q and use its quarterly and prior-year columns, in USD. SOFI uses
  Total net revenue (GAAP) in thousands. This checks that line only.
* All five source sets were rechecked with public host observations.
  Prices for the four covered symbols matched 200 Dev closes within half a
  cent. No Dev bars are included. No automatic discovery of newer filings.
* Local stage 1 cached bridge exposing createEngine (bundle SHA256
  158121e43435d21ad06c09d4ef854d5e701c4f5ddbda24c3bcf9a723a41c2526).
  No clean rebuild in this environment. All 30 metrics agreed with the
  evaluator. Interactive ChatGPT host selected return/yoy/equity for
  NVDA, close/ma20 for MSFT, filing/yoy for SOFI, return/risk/risk
  specialist for TSLA and yoy/return/macro for XOM. All five finished.
  No news or commodity feed was provided. Zero data and AI provider credits,
  excluding ChatGPT host usage. Fixture tests do not certify autonomy.
* Standalone HTML reuses the stage 1 theme. HTML tests passed. Browser
  navigation still requires Chromium. No integration with the active UI.
  A live autonomous host, new-quarter discovery and browser acceptance are
  outstanding. No production approval.

## Private lab extension · 2026-12-26

The notes above describe the initial local milestone at 6512ec69. The
following path is separate from the interactive CLI and SQLite runner.

1. In a free research host, use data/latest.mjs refreshLatest for each symbol
   with a public rendered-page reader, SEC submissions JSON and optional
   index search. Supply the UTC observation date. This finds the latest
   published price window and an eligible 10-Q before the closing day.
   It excludes same-day filings, amendments and annual forms. A missing
   submissions feed requires a public filing calendar and SEC verification.
   The statistical comparison is one quarterly line, not full valuation.
2. Keep the normalized array private. With a clean copy of the private v9
   Worker source, pass its entry file, input array path and fresh batch key
   to node stage2/lab/assemble.mjs. This isolated adapter reuses the exact
   compiled engine and legacy handler. It checks the bridge bindings before
   assembly. Review bindings again on any change to the base artifact.
   Do not commit the assembled bundle, site IDs, batch keys or user outputs.
3. Run node stage2/lab/probe.mjs WORKER_FILE offline. This uses a memory
   bucket and checks read/write separation, stale rejection, five completions,
   dashboard and legacy route. The hosted service uses conditional R2 writes
   under a separate namespace. A decision list is atomic per symbol.
4. A single cloud host reads the Stage 2 status, requests context per
   symbol and submits revisioned decisions via the existing research tool.
   It chooses tools and supplies interpretations. The Worker evaluates them,
   persists evidence and checks citations. Read status before retrying.
   A completed job is immutable. The private development dashboard at
   /stage2 renders only finished jobs. The legacy root stays unchanged.
5. Save the five MCP report objects locally in an array and run
   node --experimental-transform-types stage2/lab/audit.mjs INPUTS REPORTS.
   Separately review prose against the evidence. To test all modules run
   LAB_ENGINE=1 node --experimental-transform-types --test stage2/{test,data/test,data/latest.test,host/test,ui/test-render}.mjs

Scope is one independent research run over a newly collected snapshot.
Collection runs in the host before packaging. Worker input is fixed for
that batch. No unattended recurring ingestion, trading, external model,
production release or automatic schedule changes. To roll back the lab,
restore its previous private version, retaining the separate R2 records.

### Acceptance outcome

The one-time cloud job completed on 2026-12-26 from 09:06:55 to 09:09:31
UTC. All five were initially empty. Final revisions were 5, 6, 4, 4 and 5
in dashboard order. There were 14 numeric results, five specialist handoffs
and five terminal summaries. All five persisted reports passed audit.mjs.
The scheduled ChatGPT host provided both routing and specialist text, with
no manual decisions during the run. This does not imply separate inference
providers or independent specialist models. The price date was 2026-12-24.
The private dashboard was checked in managed preview with the returned
reports at widths 360 and 1280. A two-pixel list overflow was corrected.
The full local suite passed 51 tests, plus the assembled Worker probe.
