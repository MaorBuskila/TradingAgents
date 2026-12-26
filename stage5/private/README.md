# Private historical reports

Node 24 server-side adapter for the Stage 5 review model. No endpoint, account binding, scheduled task or deployment is installed automatically.

- Configure one dedicated private directory on local persistent storage per owner, outside public assets and version control. Require owner-only directory and file permissions. Supply a stable random 32-byte key from private host secrets independently of the database. Back up the key separately. Losing it requires rebuilding the archive.
- Call `openReports({dir, ownerId, key, authenticate})` at service startup. The owner ID comes from trusted configuration. Use `siteIdentity(getChatGPTUser, db)` as the authenticate callback with the v21 server identity helper behind the trusted Sites gateway and the existing portfolio database. It checks the previously linked primary draft without modifying it. Do not expose a generic route that trusts identity headers. For another runtime, supply its verified server-side session resolver.
- Only a trusted import worker may call `ingest({prices, ledger, date, tsv})`. Use that owner's 4B snapshot and reviewed Stage 5 inputs. The day is immutable. Repeating identical content returns zero. Changes require a separate approved rebuild. SQLite stores encrypted report payloads with authenticated owner and day binding. Session dates remain visible to the file owner.
- For reads call `await respond(request,{expected,mode})`. Both parameters are server configuration, never query parameters. Use an independently verified market date or a specific authorized archive date. Disabled, missing, invalid, stale, unauthenticated and unverifiable responses return an empty 404 with private no-store headers. A host may fall back to the ordinary shell. Portfolio mode emits two reports, five mode emits all five. Call `close()` on shutdown.
- This integration targets a Node host with a durable filesystem. The separate Worker adapter below still needs a real private D1 binding before rollout. The test exercises the server identity contract with injected identities, not production sign-in.

From the repository root run these offline tests. The last argument group contains authorized historical trading dates. The acceptance script deliberately corrupts its own throwaway encrypted archive to verify rejection and refuses an existing destination.

    node --test stage5/private/reports.test.mjs
    node stage5/private/accept.mjs "$PRICES" "$LEDGER" "$NEW_PRIVATE_DIR" 2026-12-22 2026-12-23 2026-12-24

## Worker adapter

Import only `d1.mjs` from Worker code. It depends on the Fetch runtime's Web Crypto and the existing D1 binding with a previously linked primary draft. The test fixture and Node archive are separate. Use a private database binding and a dedicated 32-byte Uint8Array decoded from a secret, never client-provided data. Serve only from the trusted gateway with private no-store caching and no shared page cache.

    const archive = openD1({db,ownerId,key,getChatGPTUser})
    const snapshot = await archive.read({expected,mode})

Supply a trusted market date and one of off, portfolio or five on the server. The result is a 4C preview snapshot with 2 or 5 entries, or null for the ordinary shell. Unbound owners are never automatically claimed. Reads check the current draft binding both during identity resolution and at report selection.

Only an isolated importer should create the table or write results. No request handler is included for writes. Validate the complete five-slot projection with stage4c/gate.mjs using the authorized owner's own ledger. Never take the projection from client JSON.

    const writer = writerD1({db,ownerId,key})
    await writer.initialize()
    await writer.put(snapshot)

AES-GCM protects the projected body with authenticated owner and date. The bound user ID and market date are stored as private database metadata. The simulated D1 harness uses real SQLite statements and Web Crypto, with injected identity and D1 method shapes. It does not exercise the hosted database, gateway, sign-in, quotas or deployment.

    node --test stage5/private/*.test.mjs
    node stage5/private/d1-accept.mjs "$PRICES" "$LEDGER" 2026-12-22 2026-12-23 2026-12-24

## 4C integration preflight

Keep the encrypted Stage 5 archive as the only integration reader. The lab's earlier plaintext SQLite fixture is not a deployment path. For read-only inventory checks, call prerequisites in readiness.mjs with complete table names and environment key names only. An empty result means the names exist. It does not verify the values or the gateway. Never infer an owner from site access or create an owner binding during a check.

For trusted server diagnostics call readiness with env, getChatGPTUser and the expected session from market data. Keep the result private. Only readable confirms that the configured viewer can read the selected cohort for that date. The probe never creates tables, claims a draft or writes reports. Keep rollout disabled pending explicit approval. Before a live acceptance run the private environment needs a verified primary portfolio binding, the encrypted archive, server-owned configuration, a validated import and a trusted identity gateway.

    node --test stage5/private/d1.test.mjs
    NODE_PATH="$MODULES" node stage4c/check.mjs "$SITE_ROOT" "$WATCH_SETTINGS" "$PRICES" "$LEDGER" --encrypted

The second command uses the local v21 auth module with synthetic headers and an in-memory SQLite D1 fixture. It checks idempotent import, read-only retrieval and all five report routes for each historical day, then checks two-slot mode, changed identity and rollback. The 22–24 December replay passed for 15 reports with matching SEC links. This is server rendering. Browser testing of the responsive styles was performed separately on the 4C lab branch. No hosted login, database write or release is implied.
