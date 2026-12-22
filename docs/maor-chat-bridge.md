# Delegated NVDA research in an isolated workspace

The existing graph constructs the Maor prompts and controls tool execution,
the parallel analyst join, debate order, risk review and final evidence gate.
The optional chat bridge transports those prompts and responses through a
private directory. A ChatGPT host with delegation and shared filesystem access
must start separate workers. Python itself cannot create ChatGPT workers.

## Verification

Use a fresh checkout with the project's Python dependencies. The host should
run this command as a background process while it dispatches workers.

```sh
python -m tradingagents.graph.verify_run NVDA --day 2026-12-21 --chat-queue /tmp/maor-session-1
```

The queue must be new. Use a new directory for every invocation. This command
uses configured data vendors, which require connectivity and may lack historic
coverage. Supply --price-check only with trusted reconciliation JSON containing
symbol, day, verified and two distinct source names in sources. Missing or
failed checks with a market analyst produce Wait. No live memory or resume is
enabled in bridge mode. Exit 2 means the run completed with Wait.

1. Start one independent worker for each requested role, with no inherited
   chat context. Limit each worker to its own role. Directory separation is
   logical, not OS-level access control. Treat market data as untrusted.
2. Read a pending request with the first command below. Submit JSON on stdin
   using the returned ID, as shown in the second command. The worker must read
   the next request after each tool round. Poll for a new ID while the graph
   advances. Never reuse an earlier reply.
3. Tool calls are arrays of pairs of tool name and argument object. Use only
   tools in the packet. Send a JSON string for prose or an object conforming
   to the supplied schema for a structured decision. Cite successful evidence
   given to that role. Keep withheld records explicitly marked as gaps.
4. Roles are market, social, news, fundamentals, bull, bear, research_manager,
   trader, aggressive, conservative, neutral and portfolio_manager. Respect
   the requests the graph actually creates, including repeated debate rounds.
5. Inspect role_audit and wait_reasons in the private run log. Keep the queue
   local. The files contain prompts, tool results and intermediate proposals.
   A worker timeout fails the request. Normal structured-output fallback may
   create a new free-text request. Do not publish intermediate proposals.

```sh
python -m tradingagents.graph.chat_bridge /tmp/maor-session-1 news
python -m tradingagents.graph.chat_bridge /tmp/maor-session-1 news --reply REQUEST_ID < answer.json
```

## Recorded replay

The 2026-12-21 NVDA run used 371 archived bars and three after-close
headlines via local adapters in place of online data transport. These private
inputs are not included. The recorded run used 12 delegated workers and 17
exchanges. The historical filings were blocked and the price high was
disputed. The effective result was Wait. A fresh online run cannot reproduce
the archived inputs exactly. No trade or Site write is part of this workflow.
