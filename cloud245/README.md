# LAB-245 · multisource research Worker

This isolated successor to LAB-244 uses a separate owner-only deployment, storage namespace and research key. The existing site and schedules remain independent. No external API key, trade endpoint, automated publication or portfolio mutation is configured.

## Architecture

The original engine at d25ed9596a620534371509bad36966af32d732e0 handles state restoration, calculations, run_agent, handoff validation and evidence. A host model selects the calls and synthesizes a conclusion. The specialist text is supplied by the host from separately prepared analyses. The transport injects the selected response at the child context boundary. Specialists have no network tools. This checks actual upstream delegation and storage while leaving autonomous child inference and live collection unproven.

The frozen snapshot combines a second 50-session price window, raw SIP checks, filing facts, a policy release, one company announcement and manager disclosures. Historical price returns use unadjusted closes. A 50-observation series has 49 daily returns. The 13F change is delayed and subject to selection bias. Source dates are distinct from computation times. See the private report for inputs and caveats.

The private MCP tool accepts read and step requests. The returns_risk window parameter expands to recorded raw closes. A delegate choice includes args.agent, args.task, args.evidence, a sources array of registered keys and a report citing only passed evidence IDs. A final text must cite evidence. No verdict is forced. A compact read shows closing dates and prices. The private /state endpoint returns the full snapshot and contract. Evidence summaries point to primary source records where possible. The complete input carries the source list.

One conditional R2 reservation precedes each computation. A maximum of 12 attempts includes failures and finalization. Retries of already committed identical steps do not consume the budget again. The Worker calls only local tools, with zero provider credits. Reported time excludes host reasoning, agent preparation and most network latency. There is no account-wide spend authority.

## Reproduction with authorized private inputs

Private data, reports, generated bundles and deployment identifiers are intentionally excluded from Git. Use Node 24 with esbuild 0.28.2 on PATH, Python 3.11+, jsonschema and a populated offline dependency cache. Place the frozen input from the owner's /state response under cloud245/private/input.json. The optional prepare.py assembles it from technical.json, bars.json, holdings.json and sources.json within that same private directory. Run from the repository root.

    bash cloud245/engine/build.sh
    node --test cloud245/engine/smoke.test.mjs cloud245/test-*.mjs
    bash cloud245/build.sh /tmp/worker.js

The lab build used the pinned source graph in scratch with the offline lockfile. A clean checkout build uses the initialized upstream submodule. Configure a private Worker with an isolated BUCKET binding and MCP capability. For offline verification supply the exact MCP readback and original step arguments as private/result.json and private/actions.json. They must come from the same run.

    node cloud245/verify.mjs > cloud245/private/envelope.json
    python -B governance/contract/validate.py cloud245/private/envelope.json
