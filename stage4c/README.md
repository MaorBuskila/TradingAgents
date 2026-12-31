# 4C-01 · Local readiness rehearsal

No deployed routes or scheduler. Run on a trusted workstation with Node 24 and an authorized read-only copy of the v21 Sites sources. Use the React, React DOM and esbuild dependencies of that project.

```sh
NODE_PATH="$MODULES" node stage4c/check.mjs "$SITE" "$SETTINGS_JSON" "$PRICES" "$CONTINUITY"
```

Supply private watch_settings rows, 50 raw Dev price JSON files and the consecutive 4B archive starting with an empty research history (historical.sqlite and YYYY-MM-DD.json source snapshots). Keep these inputs outside git. Only use trusted code with the in-memory compiler.

The harness compares server-rendered home, morning, portfolio and five research views per session. It injects historical bars and watch preferences, with empty native feed entries. It tests default off, two portfolio slots and five reports. The two-slot restriction applies to the serialized review payload. The portfolio screen always lists just the two portfolio slots. New daily appearances require a preceding trading session. MA20 crossings are informational only. Unwatched reports open independently without watch mutations. Conflict or a mismatched watched close hides the affected review. Invalid batches fall back to the native shell. The shell hash must be reviewed again if its source changes.

On 2026-12-22 through 2026-12-24 all 15 report links matched the archived SEC sources. Eight views covered symbols outside the watchlist. Disabled and stale output matched the original HTML across all 24 route cases each. No fresh provider calls, deliveries or trades.

This is a fixture test. Owner status is injected by the harness. Before rollout, implement server-side owner checks and private storage access, isolate caches by viewer, test browser navigation and hydration on mobile, run integration checks including P027 and obtain release authorization. Keep the mode off until then. Roll back by disabling projection and invalidating any cached responses.
