# NVDA research in the existing private 24.5 lab

The question and symbol are the only research inputs. The client supplies a unique run identifier. A new run attempts four primary public GETs and up to five fallback requests (two when reserving three host observations), records failure or refresh per source, and retains the dated private archive when needed. A missing confirmation or invalid instrument keeps prices historical. The optional host adds three public lookups. It checks 50 closes against the input, checks the last two against another publisher, and confirms two figures from a specific quarterly filing. No guarantee of independent feeds, adjusted bars or most recent filing. Host-only rollover requires 50 consecutive closes, agreement throughout an overlapping archive window and two corroborated closes. It remains unconfirmed. A matching host check preserves Worker verification. SEC Company Facts selects an eligible quarterly filing by accession and period. A pinned fallback cannot override a newer filing. No orders, Tauric, schedule or external inference provider. The zero credit fields exclude ChatGPT host usage. The conservative session calendar supports 2026–27 cutoffs.

## One-call metrics and free-form research

For numeric price change and net margin, submit the dedicated button or use the step action with op=metrics, stage1=true, symbol NVDA, a question label and a fresh run beginning with metrics-. One request drives the pinned calculation engine to completion. The label does not select the calculations. This bounded mode is deterministic and does not provide autonomous language-model inference. Read the pinned state after transport loss. Repeat the same metrics call to resume when the lease expires. The existing start and step operations remain separate.

Without host observations, SEC retrieval may consult issuer submissions and verify the primary document. When the price providers and first fallback are unavailable, require 50 contiguous ChartExchange closes and corroboration of the latest two with Investing.com. These closes remain unconfirmed. A failure never authorizes trading. The nine-request ceiling includes fallback attempts.

## Host protocol

Use nvda245_research with a JSON string in choice_json containing stage1=true, op and run. Unmarked calls preserve the archived tool. With action=step use op=start with symbol NVDA and question. With action=read use op=read for compact context, trace for recorded engine steps or audit for the completed GOV-006 document.

A ChatGPT host reads the state after each action and chooses op=step with revision, actor, reason and choice. The manager can request returns_risk with window or calc with args and source keys in sources. Delegate with name=delegate, agent, task and sources, then give the assigned host specialist the run ID. It reads the run, performs its own calculation, and uses name=submit with text citing its evidence. The adapter carries that response through the pinned engine's run_agent transport. The manager concludes with a text field and evidence citations. No fixed conclusion or route. The actor label is a workflow check, not authentication of a separate model. The Worker does not start an LLM by itself. Submitting a free-form question starts collection only. Host participation is required through completion.

Use the exact same step to retry after interruption. Compare-and-set guards writes and receipts deduplicate completed steps. A reserved step can be reclaimed with the same payload after 60 seconds. Retry an interrupted initial collection after 60 seconds with the same run, symbol and question and fresh proof if required. Blocked input still needs a fresh ID. A run permits 18 step attempts. The latest pointer follows collection completion. Use /?run=ID and /stage1/state?run=ID for stable links. Legacy reads remain under /archive and /state.

## Verification

Follow the parent cloud245 build instructions with the authorized archive at cloud245/private/input.json, Node 24 and offline dependencies. Keep all private inputs and generated build products out of Git.

    bash cloud245/engine/build.sh
    node --test stage1/data/test*.mjs stage1/engine/test*.mjs stage1/host/test*.mjs stage1/integration/test-gate.mjs
    node stage1/verification/accept.mjs stage1/integration/audit.mjs --int030
    esbuild stage1/engine/worker.mjs --platform=node --target=es2022 --format=esm --bundle --outfile=/tmp/research-worker.js --minify --external:node:*

Use the governance validator on the audit response and see verification/README.md for independent integration checks. Provider promotion remains on hold.

## Free-form lab requests

A successful start500 publishes a per-session reference to its verified stored input. The browser submits mode research with an ask- run ID. The equivalent lab MCP operation is research. A missing current session blocks intake. The worker rechecks the digest and dates and attempts a public SEC Company Facts lookup before opening the run. A failed lookup retains explicitly dated context. In start500 the host can supply refreshSec=true or secProof with accession, period, date, canonical url, revenue and income in USD millions, and retrievedAt in UTC within five minutes. Such an observation is not independent attestation or a guarantee of the latest filing.

The browser offers a ChatGPT handoff with the run ID. A user must send the prompt in ChatGPT. The active host reads the existing run and chooses steps until final. The page polls that run while visible. No background model, schedule or provider key is installed by this route.
