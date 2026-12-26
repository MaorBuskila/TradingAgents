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
