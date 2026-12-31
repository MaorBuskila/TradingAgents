# Migration inventory

| Component | Disposition | Acceptance evidence |
|---|---|---|
| v21 active site | Keep unchanged | Separate deployment decision |
| Alpaca daily ingestion, historical OHLCV and benchmarks | Keep running independently | Check fresh eligible sessions, missing bars, provenance and adjustment basis |
| Closing signals and PR monitoring | Keep existing schedules | Verify configuration without invoking jobs |
| Indicators and technical backtests | Reuse behind adapters | Paired fixtures, complete windows, fees, no lookahead, gaps, splits, matched dates |
| Decision history | Preserve original records and IDs | Replay, deduplicate identical records by ID, reject conflicts, retain distinct instruments, validate outcome joins |
| UI | Owned by ui/v24-browser | Show actual evidence and delegates, allow no delegation, no fabricated missing reports |
| Morning briefing | Rebuild for v24 before enabling | Dynamic research on a qualifying event, quiet day, persisted evidence and recovery. No automatic replacement schedule |
| Legacy fixed roster, prompts and ordered debate | Historical evidence only | Never a current pass condition |
| v23.17 brief and v22.3.15 NVDA validation | Paused | Preserve history. Never restart as an implicit fallback |

The v23.20 technical Worker is a separate consumer. Its proposed Sharpe patch is isolated. Legacy data ingestion is independent of the retired research workflows. Historical outcomes are reproducible comparisons only.
