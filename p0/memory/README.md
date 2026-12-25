# #1781 · Multi-instrument memory regression

The pinned upstream commit `d25ed9596a620534371509bad36966af32d732e0` already stages the latest decision per normalized instrument in a Map. Its IDs include the symbol. [PR #1781](https://github.com/TauricResearch/TradingAgents/pull/1781) instead assigns order-dependent IDs. Keep the pinned implementation and skip that patch.

Run from the repository root after initializing the pinned submodule and installing its dependencies with `(cd upstream && npm run ci:install)`.

```sh
upstream/node_modules/.bin/bun p0/memory/check.mjs
```

All three phases passed locally using Bun 1.4.5 and the original Memory and JSONL storage. The first process stages two symbols, replaces a case/space variant, checks pre-commit invisibility, commits twice, verifies rows and events, and leaves a third symbol uncommitted. A second Bun process reopens the directory, recalls both ratings independently, confirms the abandoned rating is absent and adds another turn. The test uses a fixed clock, no model or network calls, and a temporary directory.

A third process replays the first turn with MSFT before AAPL. Recall correctly returns three decisions across two turns. The append-only file contains five rows for three unique IDs, including **two physical duplicates**. Replay is logically idempotent for this case, but storage is not. The test reports excess rows separately and accepts future physical deduplication. Raw consumers must deduplicate by decision ID before counting observations.

This covers replay of the same ratings after restart. It does not test conflicting replay values, a crash during a write, full agent recovery or cloud persistence.

The optional decisionSample(entries) helper in decisions.mjs returns the unique decision rows and a duplicate count for offline metrics. It skips other entry kinds and rejects missing identifiers and conflicting replays, including differences in metadata. The test checks this projection on the actual log and synthetic conflict cases. It is not connected to the engine or any journal consumer.
