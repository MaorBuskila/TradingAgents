# P027 · Original and integrated engine comparison

Reproduce with Node 24, Git and the pinned TradingAgents d25ed9596a620534371509bad36966af32d732e0. Install dependencies in upstream with npm ci --ignore-scripts. From the project root run

    WORKER_REPO=/absolute/path/to/b57f53d9-checkout sh integration/p027/run.sh

The runner builds two temporary copies from identical sources. It applies the isolated P0 overlays in the second copy only. The risk overlay is copied from PRS commit ac581569859cfb3654979bc98f7e0f6dd3f77bd0. No changes to the upstream pointer. The Worker replay runs separately. The original engine is the unpatched release pinned by dev/v24-upstream 55eb7e7d. This exercise uses its engine dependency graph, local model transport, fixed provider fixtures and synthetic prices. No production calls, live bank reconciliation or testing of investment profitability.

## Results

31 shared checks per side passed without skips (4 engine, 7 provider audit, 20 P027). Some regression fixtures construct both module versions inside each run. The separate paired comparison uses the actual compiled version on each side. Eight engine calls across all four exposed tools include evidence recovery. Six more cases exercise settlement, estimates and weights. See results.json for before/after answers, payloads and provenance. Non-finite numbers in the log are encoded as strings.

Nine paired cases matched. Five changed as expected. Constant geometric growth now has undefined Sharpe and return correlation. Infinite settlement price becomes a gap. An overflowing analyst target is omitted with an explanatory warning. The one-third cap is respected without the extra floating-point step. The corresponding baseline risk and correlation defects are synthetic reproductions. The optimizer stress test also passed 2,000 scenarios. P026 suites overlap these checks and are not additive.

#1661 and #1479 are historical Python paths. The current provider was exercised with quarterly and annual fixtures. For retention, the real TS log and fold and the Worker summary were exercised, with simulated cap and resume selection. The legacy Python grid was not run. #1638 is an adaptation to analyst targets, since decision fields already strip the obsolete inputs. #1635 preserves session alignment. No deployment. Live provider and end-to-end portfolio agent runs remain unverified.
