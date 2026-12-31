# Run driver for an active ChatGPT host

Call `drive({run,call,choose,delegate,inputId,journal})` after collection. Only the pinned run is read. Bind call to the lab's nvda245_research MCP tool. Bind choose to the manager and delegate to an independent specialist selected using state.assignment. Each callback receives a copy of compact state and returns one {reason,choice} or null to pause. These functions propose actions only. The driver owns all writes. Never let the callback advance the same run independently.

The returned {reason,steps,state} reports steps observed in this invocation. Only completed indicates a finished run. Calling again resumes from read. Use live read responses for the current inputId and revision. An optional private journal with get, set and delete stores pending JSON for crash recovery. Keep one writer per journal and expire obsolete entries. After a reserved step, wait for the 60-second lease before resuming with its exact record. On transport loss the driver reads state before retrying once. Server refusals stop the loop. Use a host deadline on the transport and callbacks, plus signal for cancellation between calls. A limit of 1 allows interactive use.

The driver requires a running host with inference callbacks. It contains no embedded model, schedule, inference credentials, data-fetching logic, or default research choices. The Worker and browser do not independently launch ChatGPT. The tests exercise the real local Worker and engine with offline fixtures and injected choices only.

    node --test stage1/host/test*.mjs

The research.mjs entry point composes read-before-start, retrieve, start and drive. Provide an open(url, line) callback returning the public search document text, a tool call adapter, and active inference callbacks. The host can instead perform these phases separately as in the acceptance run. Supply getFacts(url) returning NVDA Company Facts JSON, or make open return raw JSON for that endpoint. Host and Worker must agree on the selected quarterly filing. Both use SEC facts, so this is not independent validation of the document. The host still depends on the public price table layouts. A source change or insufficient corroboration stops automatic intake. An authenticated host can submit observations, so this is a research cross-check and does not attest feed origin. The browser cannot submit host evidence. Usage counts logical lookups and Worker attempts separately from ChatGPT inference and search usage.

For a lost-reply exercise, discard a single successful step response in the host callback and raise a transport error. Verify one revision, one additional attempt and one new evidence record for that calculation. Do not simulate failure at the provider or change a running schedule.

## Optional read-only Alpaca context

Use storedResearch from stored.mjs with getInputs bound to TradingAgents Dev get_v2312_agent_inputs, call bound to the private lab nvda245_research, and the same choose/delegate callbacks as drive. No Alpaca keys, collect endpoints, remote writes to Dev or legacy agent roles are needed. The host exposes storedAlpaca to callbacks only after matching the raw SIP snapshot ID, date, OHLCV and all nine indicators against the lab input. A mismatch stops before a research step. This compares a single daily bar and a summary of historical inputs. It does not import the entire series or imply independent price confirmation. No changes to the deployed worker are required.

For a completed free-form run, verifyStoredRun({run,call,getInputs}) checks stable state, trace, cited evidence, budget and the current Dev snapshot. Run it before Dev rolls forward. Verify the scheduler execution separately. Never let the observer write steps into the run under test.
