# TradingAgents · v24

Read the current /Stocks/planning.md in ChatGPT Library before taking ownership. This file governs architecture. The shared plan governs ownership and active work. Follow explicit user decisions. When working from a branch without this file, read it from MaorBuskila/TradingAgents at ops/v24-governance until merged.

## Research engine

- v24 is the sole target. Follow the original TradingAgents engine pinned in upstream. The reviewed baseline is d25ed9596a620534371509bad36966af32d732e0. Coordinate changes to this pin.
- Let the model and engine select tools and delegate by need. Equity Research, Macro Strategy, Quant Research and Risk Analysis are available specialists subject to provider access. Sixteen skills are catalog entries. Never require a fixed research roster, a report count, a fixed delegation order or one call per specialist.
- Developer subagents implement and review code. Their number has no bearing on financial research. Fixed sequences are acceptable as explicit test fixtures only.
- v22 and v23 research orchestration is retired. Do not restore legacy prompts, scoring or schedules by default. Preserve user policy, portfolio preferences and previously recorded evidence. Legacy data infrastructure remains in service. See governance/migration.md.
- Use governance/planning-validation.md and governance/planning-integration.md. Record any deliberate exception in the shared plan with rationale, scope, owner and user decision.

## Concurrent work

Reserve a unique task in the latest shared plan with owner, branch, base SHA, paths, status and timestamp. Verify the save before edits. Use separate worktrees or isolated branches. Preserve other owners, even while idle. Recheck HEAD before writing. No force-push or rebasing shared history. Update only owned rows using expected_current_version. On conflict reread and merge only disjoint changes. Do not infer work from archived checkboxes.
No trades, disclosure of secrets, paid calls, live site, schedule or shared deployment changes without explicit authorization. Keep experiments private and separate from production data. Preserve the independent Alpaca collector and closing signals.

## Branch lifecycle

- Reuse one long-lived branch per workstream. Check the shared plan for the current owner and branch. A new task number or version alone does not require a new branch. Use a local worktree for isolated work or a short-lived branch when parallel changes or independent review require one. Record its base, owner, destination and retirement condition.
- The integration lead checks cleanup after review and merge. Keep existing PR chains intact. Never merge or close a PR just to reduce the branch count. Prefer tags for retained releases when publication is authorized and tag triggers are checked.
- Before removing a temporary branch, record the full tip SHA and a retained descendant in planning.md. Verify ancestry, no active owner, no open PR using either side, and no dependency from deployments, workflows, schedules or other workstreams. Preserve default, protected and active branches. Defer uncertain cases.
- Recheck the remote tip immediately before deletion. Abort on drift. Use an exact SHA lease where supported. Verify the remote inventory and retained commits afterwards, then record the outcome. Restore by recreating the original branch at the recorded SHA.
