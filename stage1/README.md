# NVDA research in the existing private 24.5 lab

The question and symbol are the only research inputs. The client supplies a unique run identifier. A new run attempts four fixed public GETs, records failure or refresh per source, and retains the dated private archive when needed. A missing confirmation or invalid instrument keeps prices historical. Only the latest two vendor closes are cross-checked on a successful refresh. No orders, Tauric, schedule or external inference provider. The zero credit fields exclude ChatGPT host usage. The conservative session calendar supports 2026–27 cutoffs.

## Host protocol

Use nvda245_research with a JSON string in choice_json containing stage1=true, op and run. Unmarked calls preserve the archived tool. With action=step use op=start with symbol NVDA and question. With action=read use op=read for compact context, trace for recorded engine steps or audit for the completed GOV-006 document.

A ChatGPT host reads the state after each action and chooses op=step with revision, actor, reason and choice. The manager can request returns_risk with window or calc with args and source keys in sources. Delegate with name=delegate, agent, task and sources, then give the assigned host specialist the run ID. It reads the run, performs its own calculation, and uses name=submit with text citing its evidence. The adapter carries that response through the pinned engine's run_agent transport. The manager concludes with a text field and evidence citations. No fixed conclusion or route. The actor label is a workflow check, not authentication of a separate model. The Worker does not start an LLM by itself. Opening the form starts collection only. Host participation is required through completion.

Use the exact same step to retry after interruption. Compare-and-set guards writes and receipts deduplicate completed steps. A reserved step can be reclaimed with the same payload after 60 seconds. Interrupted initial collection or blocked input needs a fresh run ID. A run permits 18 step attempts. The latest pointer follows collection completion. Use /?run=ID and /stage1/state?run=ID for stable links. Legacy reads remain under /archive and /state.

## Verification

Follow the parent cloud245 build instructions with the authorized archive at cloud245/private/input.json, Node 24 and offline dependencies. Keep all private inputs and generated build products out of Git.

    bash cloud245/engine/build.sh
    node --test stage1/data/test-collect.mjs stage1/engine/test.mjs
    esbuild stage1/engine/worker.mjs --platform=node --target=es2022 --format=esm --bundle --outfile=/tmp/research-worker.js --minify --external:node:*

Use the governance validator on the audit response and see verification/README.md for independent integration checks. Provider promotion remains on hold.
