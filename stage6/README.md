# Stage 6 · historical stability

Integration branch only. Base and rollback 9a3f818c9c43dcbf8377b0dcfb823fa4c3c61994. No live schedule or provider access. Use the Node 24 bridge and a trusted private copy of a 4B archive beginning with an empty ledger. Choose five consecutive market dates independently, and use a fresh absolute output path outside the repository. Keep all outputs private.

    LAB245_BASE="$BRIDGE" node stage6/stability.mjs "$PRICES" "$ARCHIVE" "$NEW" 2026-12-18 2026-12-21 2026-12-22 2026-12-23 2026-12-24
    node stage4b/continuity/audit.mjs "$PRICES" "$NEW/run"
    node stage5/private/d1-accept.mjs "$PRICES" "$NEW/run" 2026-12-22 2026-12-23 2026-12-24
    node stage5/private/accept.mjs "$PRICES" "$NEW/run" "$NEW/private" 2026-12-22 2026-12-23 2026-12-24
    NODE_PATH="$MODULES" node stage4c/check.mjs "$SITE_ROOT" "$WATCH_SETTINGS" "$PRICES" "$NEW/run"

The runner loads the original raw prices twice per date, verifies 50 symbols, 300 bars, 299-bar continuity and reproducible ranking, and rejects partial or mismatched panels. Days before the first available dated inputs receive scan coverage only. Gaps after the first full day fail. No later portfolio version or host choices are used to fill earlier dates.

For each archived session the runner interrupts a separate Node process after its first saved engine step while the SQLite guard is held. A partial brief must be unavailable. Two independent processes then attempt recovery, followed by a read-only-in-effect repeat with no new dispatch. Checks cover checkpoint reuse, exact decision counts, database integrity, original reports and byte-identical Stage 5 brief HTML. The repeat is compared with the historical reference. Never point the test at a live ledger.

## 26 December 2026

The initial race hit SQLITE_BUSY on the separate guard connection. The integration copy now sets a bounded 30-second SQLite wait on that connection before BEGIN IMMEDIATE. A longer lock can still time out. This is a cross-process test after the first checkpoint. It does not establish recovery before the first saved step or during a live provider request.

| Observation | Result |
|---|---|
| Historical scans | 18, 21, 22, 23, 24 December. 250 symbol-days. |
| Full historical replay | 22–24 December only. 15 reports, 113 steps, 3 briefs. |
| Fault injection | 3 intentional process exits, 6 recovering processes, 3 clean repeats, zero duplicate dispatches. |
| Follow-up | 12 altered inputs rejected. Local private storage, D1 fixture and v21 server rendering passed. 39 focused regression tests passed. |

## Remaining live evidence

No live days are credited by this test. Five independent consecutive trading sessions must each demonstrate a fresh 50-symbol panel, time-valid portfolio and SEC inputs, five completed reports, a dated brief, no duplicates, no unmarked stale data, no manual recovery and zero extra provider cost. Preserve missing or failed days. A simulated close, historical retry or test of a pending session cannot establish an unattended live run. No new automation was created. Consult the shared governance branch before any further work.
