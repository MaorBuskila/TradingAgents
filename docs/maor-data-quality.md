# NVDA closing data verification (v22.3.14)

Use a fresh working directory for every run. The collector needs a ChatGPT host with read-only TradingAgents and web connectors. Call the exported function in `scripts/collect-nvda.mjs` with the host tools and the ordered ISO exchange sessions immediately following the snapshot through the packet's expected close. Save the result as live.json beside snapshot.json (ascending NVDA daily USD bars with date, open, high, low, close and volume). The host must supply a complete exchange calendar and refresh the snapshot when older rows leave the web tables. The importer checks supplied sessions, ordering and uniqueness. It cannot detect an omitted session absent from the supplied list.

For the development graph with a ChatGPT worker queue, replace DAY with the closing date in New York and run

    python -m tradingagents.graph.verify_run NVDA --day DAY --live-inputs INPUT_DIR --chat-queue NEW_QUEUE

Use the worker instructions in maor-chat-bridge.md. The CLI creates isolated caches and disables checkpoint and memory writes. A withheld decision exits with code 2. Do not forward verification outputs to the site.

## Interpretation

* Require an after-close packet on the requested NY date. Check the regular OHLC columns, ignoring adjusted close and extended hours. Each new session requires at least two distinct pages within USD 0.015 on **every** price field. Volume differences are logged separately because some pages round. Unlike an exchange feed, separate pages may share an upstream vendor.
* Select one whole row in ChartExchange, Stock Analysis, Investing.com order among matching sources. Accept a single agreeing pair or all three pairs. Two overlapping pairs with inconsistent endpoints are ambiguous. On conflict or insufficient evidence a provisional row can be used for diagnostics only. Any unresolved appended session withholds the decision. No valid row aborts ingestion.
* The run log input_summary and sources.json record parsed rows, pair deltas, rejections and the verdict. The historical snapshot itself is trusted. CSV requests include both endpoints and all available rows. Partial coverage describes outer bounds only.
* Validate 10-Q metadata supplied by the packet and recompute supported differences from consecutive cumulative periods. Keep both references. No independent re-download of the SEC filing occurs. Exclude combined intangible and plant purchases from standalone capex. Search results with dates in URLs are headline context with unverified publication times. Do not treat them as point-in-time evidence for backtesting.
* All input files are trusted local handoffs. The host must retain raw inputs if later replay is needed. No automatic deployment, schedule or publication is included.
