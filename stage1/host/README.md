# Run driver for an active ChatGPT host

Call `drive({run,call,choose,delegate,inputId,journal})` after collection. Only the pinned run is read. Bind call to the lab's nvda245_research MCP tool. Bind choose to the manager and delegate to an independent specialist selected using state.assignment. Each callback receives a copy of compact state and returns one {reason,choice} or null to pause. These functions propose actions only. The driver owns all writes. Never let the callback advance the same run independently.

The returned {reason,steps,state} reports steps observed in this invocation. Only completed indicates a finished run. Calling again resumes from read. Use live read responses for the current inputId and revision. An optional private journal with get, set and delete stores pending JSON for crash recovery. Keep one writer per journal and expire obsolete entries. After a reserved step, wait for the 60-second lease before resuming with its exact record. On transport loss the driver reads state before retrying once. Server refusals stop the loop. Use a host deadline on the transport and callbacks, plus signal for cancellation between calls. A limit of 1 allows interactive use.

The driver requires a running host with inference callbacks. It contains no embedded model, schedule, inference credentials, data-fetching logic, or default research choices. The Worker and browser do not independently launch ChatGPT. The tests exercise the real local Worker and engine with offline fixtures and injected choices only.

    node --test stage1/host/test.mjs

The research.mjs entry point composes read-before-start, retrieve, start and drive. Provide an open(url, line) callback returning the public search document text, a tool call adapter, and active inference callbacks. The host can instead perform these phases separately as in the acceptance run. Parsers depend on the public table layouts and a pinned quarterly filing. A source change or insufficient corroboration stops automatic intake. An authenticated host can submit observations, so this is a research cross-check and does not attest feed origin. The browser cannot submit host evidence. Usage counts logical lookups and Worker attempts separately from ChatGPT inference and search usage.

For a lost-reply exercise, discard a single successful step response in the host callback and raise a transport error. Verify one revision, one additional attempt and one new evidence record for that calculation. Do not simulate failure at the provider or change a running schedule.
