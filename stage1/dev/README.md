# Stored daily bars in the private Dev and NVDA lab

The Dev change is in bars500.patch. Apply to the root of the corresponding unmodified Dev source with git apply --check, then git apply. A checkout already containing get_stored_alpaca_bars needs no patch. No migration, secret, schedule, order or provider request is required. Use the same read-only D1 projection as the chart. Only symbols in the existing universe are eligible.

In the lab checkout, with the existing private archive and built engine, run:

    node stage1/dev/accept500.mjs /absolute/path/to/patched-dev

This offline test uses the Dev and lab MCP handlers, synthetic D1 and R2 storage, and the real calculation engine. The simulated Monday follows a Thursday early close and the Christmas weekend. It exercises five page reads, 500 bars, 499 returns, replay and zero provider usage.

## Cloud host

Bind research500 from stage1/host/bars500.mjs to the read-only Dev get_stored_alpaca_bars (getBars) and lab nvda245_research (call). Supply a unique bars- run ID, question, choose and optionally delegate. Preserve the ID across retries. The MCP-only equivalent reads offsets 0, 100, 200, 300 and 400 in sequence. Include the initial priceId after offset zero. Decode each response text into an object before passing the array to start500 via choice_json. After that, continue with standard step and read actions. No price payload belongs in a prompt, log or Git.

Use the last expected US session after the existing nightly Dev collection. Missing data, changes of snapshot, mixed symbols and invalid dates must stop the run. Do not trigger a collection or substitute old bars. The lab verifies consistency and recomputes MA20/50/100/200. This is a raw, single-feed research window. Price finality and trade eligibility remain false. Non-price context is archival.
