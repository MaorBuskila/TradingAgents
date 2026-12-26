# 4C-01 · Local readiness rehearsal

No deployed routes or scheduler. Run on a trusted workstation with Node 24 and an authorized read-only copy of the v21 Sites sources. Use the React, React DOM and esbuild dependencies of that project.

```sh
NODE_PATH="$MODULES" node stage4c/check.mjs "$SITE" "$SETTINGS_JSON" "$PRICES" "$CONTINUITY"
```

Supply private watch_settings rows, 50 raw Dev price JSON files and the consecutive 4B archive starting with an empty research history (historical.sqlite and YYYY-MM-DD.json source snapshots). Keep these inputs outside git. Only use trusted code with the in-memory compiler.

The harness compares server-rendered home, morning, portfolio and five research views per session. It injects historical bars and watch preferences, with empty native feed entries. It tests default off, two portfolio slots and five reports. The two-slot restriction applies to the serialized review payload. The portfolio screen always lists just the two portfolio slots. New daily appearances require a preceding trading session. MA20 crossings are informational only. Unwatched reports open independently without watch mutations. Conflict or a mismatched watched close hides the affected review. Invalid batches fall back to the native shell. The shell hash must be reviewed again if its source changes.

On 2026-12-22 through 2026-12-24 all 15 report links matched the archived SEC sources. Eight views covered symbols outside the watchlist. Disabled and stale output matched the original HTML across all 24 route cases each. No fresh provider calls, deliveries or trades.

This is a fixture test. Owner status is injected by the harness. Before rollout, implement server-side owner checks and private storage access, isolate caches by viewer, test browser navigation and hydration on mobile, run integration checks including P027 and obtain release authorization. Keep the mode off until then. Roll back by disabling projection and invalidating any cached responses.

## 4C-02 · Private reader and client build

Append `--private` to the command above. The test loads the v21 getChatGPTUser implementation with simulated Next headers. SQLite in memory implements the D1 prepared statements. The fixture saves a validated five-report projection twice, rejects a partial replacement, isolates owner and session, checks that disabled or unauthorized reads never reach SQL, and checks fallback for damaged payloads. It also compiles the hydrated client and renders three initial states per day.

For isolated browser QA only, set QA_ROOT to a fresh private temporary directory outside git. Its public/ directory will contain **private** static fixtures including all five reports. Never deploy, share or commit them. Open index.html in a dedicated preview, exercise report selection, evidence, back, disabled mode and the 390px frame, then discard the directory. The selector is a test harness, not an access boundary.

No production route is installed. For integration, run schema only in a private database. Ingest only trusted validated gate.project output. Bind read to the trusted platform helper behind authenticated ingress with server-owned owner ID, expected market day and rollout config. Apply cacheHeaders to every response containing a projection and disable shared page caches. Never serve the fixture directory to viewers. Live identity, D1, physical mobile devices, P027 and deployment remain unverified.

Chrome QA passed on the private static replay. Opened all five reports for Dec 22 in a 390px frame and all five each for Dec 23 and 24 at desktop width. Also opened the two-slot Dec 23 morning view at 390px. In each set checked report headings, visible SEC links, report section overflow and navigation home. Disabled mode showed zero research buttons for Dec 24 at 390px and Dec 22 at desktop width. The preview blocked backend requests and used archived data only.
