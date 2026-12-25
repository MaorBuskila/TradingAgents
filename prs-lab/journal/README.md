# Read-only v23.20 journal adapter

Run `node prs-lab/journal/cli.mjs 20 SPY < report.json` with a decoded
get_v2320_performance result, MCP text envelope or authenticated
/api/performance20 JSON. Supported windows are 5, 20 and 60 sessions.
SPY and QQQ are processed separately. No HTTP, database, raw record export,
credentials or execution. Tests use synthetic examples.

The MCP aggregate contains counts only. It cannot support a shuffle or
calibration even when its technical replay has many positions.
For row-level evaluation use the private performance20 response generated
by worker/v2312/lib/v20/service.mjs and journal.mjs at b57f53d92fdd.
The adapter trusts that service to provide completed bars and aligned
benchmarks. It checks timing, fees, net excess consistency and paper-only
flags. The ledger permits one selection per day. Any cross-date shuffle
is exploratory, with overlapping outcomes and no same-day controls.

For calibration call inspectJournal(report, {horizon, benchmark, forecasts})
with a separate immutable pre-entry forecast archive containing the
evaluation module's Forecast fields plus a UTC recordedAt timestamp.
The caller must establish the archive's authenticity. No estimates are
inferred from targets or stances. The v23.20 ledger lacks such estimates.
Gross percent becomes raw decimal return. Net percentage-point benchmark
excess becomes decimal alpha. The CLI passes no forecast archive.
