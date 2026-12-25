# GOV-007 · P1 review order

[ranking.csv](ranking.csv) covers 32 unique TauricResearch PRs from the [pinned registry](https://github.com/MaorBuskila/TradingAgents/blob/6b70c2e7a11b234137046b1cbb3139c23cb1f688/pr-management/planning-prs.md) on 25 December 2026. Of these, 28 were in triage and four had lab work (1780, 1700, 1612, 1406). Check the existing PRS work before proposing further changes. IDs refer to upstream unless prefixed GOV. The risk descriptions are hypotheses from registry metadata. Acceptance criteria are proposed tests.

## Review method

Sort by wave ascending, impact descending, then numeric PR ID descending for stable ties. Wave and impact are reviewer judgments recorded per row. Rank orders investigation. Dependencies take precedence for implementation.

1. Eleven reviews address run integrity, supply chain applicability, input dates, cost controls and traceability. Start with one lockfile comparison for 1801 and 1789, then error cleanup and citation verification.
2. Twelve reviews focus on routing compatibility, data quality and bounded recovery after the first controls are understood.
3. Nine reviews require a conditional code path, a frozen evaluation sample or usage measurements. Check whether local readers exist during initial dependency review. Escalate 1711 or 1627 immediately if an affected route is reachable.

Impact 3 covers potential unsafe access, unusable research, wrong inputs, unsupported conclusions or duplicate charges. Impact 2 covers partial reliability, observability or analytical quality. Impact 1 covers efficiency and optional redundancy. Update these judgments when applicability changes.

## Coordination

Group alternatives 1801/1789, 1806/1805, 1684/1681 and 1656/1649. Compare 1552/1074 on a common recovery fixture. Preserve external overlap references for 1658, 1644, 1636, 1281 and 1136 without adding them to P1. Use one compatible fix per demonstrated defect.

The proposed track is advisory. No ownership, merge, spend, deployment or schedule change is granted. Before implementation recheck the shared plan, existing owners, live heads and applicability to pinned v24 upstream d25ed9596a620534371509bad36966af32d732e0. Reserve work separately. Prefer isolated adapters and offline regressions. Preserve dynamic delegation and user policy. Keep GOV-003 to GOV-005 release conditions in force.

To reproduce the inventory, select rows whose priority is exactly P1 from the pinned Markdown table. Compare PR ID, URL, area, state and overlap with the CSV by ID. Check uniqueness, consecutive ranks and the ordering above.
