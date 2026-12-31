# Dev50 technical research replay

Node 24 with the upstream submodule initialized at d25ed9596a620534371509bad36966af32d732e0.
The local adapter uses the original arithmetic evaluator and the Stage 2
lease pattern. The Stage 2 engine requires five registered issuers, a specific
price source and matched filings. Never relabel Dev data to satisfy that gate.

    node --test stage3/*.test.mjs
    node --experimental-transform-types stage3/accept.mjs /private/panel
    node --experimental-transform-types stage3/dev.mjs /private/panel /private/dev.sqlite

Use a private directory containing SYMBOL.json for each ticker in dev.mjs.
Use collect(symbol, read) from collect.mjs with a decoded Dev reader. Read stored Dev bars at offset 0 to pin priceId. Request 200, 300, 400
against that ID, check each symbol, offset and length, then concatenate
those three pages in order into bars and retain source, basis, currency,
timeframe, symbol and priceId. No new collection. Keep the database,
questions and market data outside Git. Only open the printed loopback URL.
Restart with a new aligned snapshot for another session. Polling processes
the local queue only. Stop with Ctrl+C.

Dev acceptance on 2026-12-26 used 15,000 stored raw daily bars ending Dec 24.
The Dec 23 replay removes the last bar from the same vintage. Revisions and
splits may affect results. These are not point-in-time archived snapshots.
50 requests per session plus 5 selected on Dec 24 yielded 105 technical
reports with six arithmetic comparisons each. HTTP and simulated DOM tests
cover selection, repeat submissions, history and restart. No browser layout
or deployed Dev worker was tested. Nine unit tests passed.

Research priority uses transparent experimental weights in scan.mjs.
The demo selects at most five scoring at least two, with no automatic
trade or notification. Relative return compares with the panel median.
Raw volume comparisons do not normalize early closes. Optional supplied
events are hints only. No news or filing feed is attached. No generated
investment thesis, semantic verification, provider calls, recurring cloud
trigger, site changes or production deployment. Next integrate the model
host with a validated Dev source adapter and issuer-specific SEC data,
then verify the private worker, real browser and scheduled recovery.

## Private Worker acceptance, 26 Dec 2026

The preceding limitations describe the local baseline. This separate build adds
a private MCP path on the existing LAB-245 bridge. It preserves Stage 2 and
reuses its host loop, tool catalog, citation checks and v24 checkpoints. Only
the price and filing gate is adapted to the Dev source contract. Inspect the
bundled bridge bindings before rebuilding against a different Worker version.

    node --experimental-transform-types stage3/build-lab.mjs BASE.mjs PANEL FACTS.json LINKS.json OUT.mjs UNIQUE-RUN
    node stage3/probe.mjs OUT.mjs
    node --experimental-transform-types stage3/audit-lab.mjs PANEL PRIVATE-DIR

Keep all arguments and outputs private. BASE is the unmodified Stage 2 Worker.
FACTS is the selected issuer array with symbol, period, secUrl, newsUrl,
unit (USD millions), revenue, prior, insight and risk. LINKS is the full
panel of symbol, period, title, secUrl and newsUrl. PRIVATE-DIR contains
facts.json and report-SYMBOL.json retrieved by MCP. Never reuse a run key
with changed inputs. The probe uses in-memory storage. The audit independently
recomputes each numeric step, checks citations and compares delegated notes
against the supplied research. Human or model review of meaning remains needed.

At /stage3, 50 issuers have source links and metrics. The five highest ranked
have research and one current custom request slot per issuer. Older custom
requests are stored by digest but the page only shows the latest and the
original. MCP uses the Stage 2 decision schema with stage3:true instead of
stage2:true. Read status, read a symbol, then advance with revision-checked
decisions. Use custom:true for an existing browser request. No background
model runs inside the Worker. The ChatGPT host chooses tools and supplies
specialist interpretations. Site storage uses conditional writes.

Live private acceptance returned five persisted reports with 22 calculations,
five specialist notes and five conclusions. The browser displayed all five.
Sources are a dated host snapshot, not an automatic news/filing refresh.
Two news items (UNH, CVX) relied on search excerpts. UNH and CAT link to
SEC filing indexes. MA and V use SEC earnings exhibits. No recurring job,
provider billing, production changes, execution or automated signals.
