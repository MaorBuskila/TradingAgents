# Stage 5 · integration candidate

## 26 December 2026 · second checkpoint

Branch integration/stage5 on #16. Return to 51e6cfe1 for the first checkpoint. These changes affect only Stage 5. No release, scheduler, credential, provider, site or live database change.

The [combined verification](verify.sh) exercises the new ledger, price controls, private review store, Worker overlay and v21 server page in temporary directories. Use Node 24, Git, Python 3 with lxml, the verified bridge and both matching read-only checkouts. The local archive and all generated HTML, JS, reports, databases, settings and test logs must stay outside Git.

    export SITE_ROOT WATCH_SETTINGS DEV LAB245_BASE WORKER_REPO
    sh stage5/verify.sh "$PRICES" "$CONTINUITY" "$NEW_PRIVATE_DIR" 2026-12-22 2026-12-23 2026-12-24

SITE_ROOT is v21 at 4c55af6a. DEV is the 69832c11 checkout with its installed dependencies. WORKER_REPO supplies the b57f53d9 Worker sources in the INT-030 manifest. The original upstream submodule stays at d25ed959. See [build](build/README.md) for cache prerequisites and gaps.

| Gate | Result |
|---|---|
| Rebuild | Three consecutive 50 × 300 panels, 15 historical reports, 113 steps, 12 rejected mutations. All three daily briefs matched the original ledger byte for byte. Recorded decisions only. |
| [Core and storage](private/README.md) | 46 checks. Restart, conflict, altered payload, wrong owner, unbound account, disabled, two and five reports. Server identity and D1 bindings were injected locally. |
| [Integration checks](build/README.md) | 167 verified source files, 109 checks passed, one missing authentic SOFI provider capture. 14 paired cases and 2,000 weight cases. Compatibility build only. |
| [PRs 1–7](prs/README.md) | 18 checks and three-process memory replay. Newly assigned parallel features stay separate. |
| [UI PRs 8, 9, 11 and 12](worker/README.md) | 16 file overlay with shared Study edits, strict TypeScript, browser bundle, 23 tests, 15 server-rendered reports, 60 rejected mismatches. Three legacy scanner hits cover the archived format and a negative assertion only. |
| v21 integration | In-memory page overlay and 4C shell. Verified unauthorized requests, historical query isolation, portfolio mode, all 15 research routes and disabling the feature. Disabled and stale shell output matched native HTML in 24 cases each. |
| Chrome | 45 brief-to-detail round trips plus 45 interactive stock chart scenarios at 360, 390 and 1280 CSS pixels across three dates. Tested time windows, candles, line, MA200 toggling, evidence, links and horizontal fit. Desktop Chrome with narrow frames, no physical handset or live SSO. |

The two private QA screens are index.html and dashboard.html in the generated preview/public directory. Serve only in the isolated internal preview. In managed Sites use sites-preview start with the absolute generated preview directory under /workspace. Open the CLI URL, check the first PASS, then open dashboard.html in that same preview and check the second PASS. Stop the preview afterward. The harness uses fixture identities, renders locally authorized snapshots, and must never be deployed. It does not implement a production sign-in flow.

The exact upstream build is still blocked by 154 missing nonoptional npm archives. The compatibility run uses direct registry calls and a different local Zod distribution. It is insufficient for promotion. The bank path remains disabled without matching raw SOFI evidence. No live broker sync, fresh research, site rollout, live account verification or automatic merge was performed.

---


Base and rollback 62a05b7b3937a5408f18c6b8f3435b5483e894dc (#16 on #15, #14 and #10). This stacked branch preserves all existing branches. No changes to deployment, credentials, live schedules, upstream pin, provider collection, trading or the shared site.

## First checkpoint · historical record

- Original lab sources from cac83c3f5efc7a8509f9da921c1e0638c835ce40 (cloud244, cloud245, stages 1–4B). Historical execution uses the checksum-verified private LAB245 bridge, Stage 3 scan and 4A validation and ledger through the 4B continuity host. The earlier stages remain regression targets. Stage 4C source was subsequently imported from c88848e213b7144fa2c0205fd06ce13abb8a84e9.
- Stage 5 reloads a 50 × 300 panel as of each session, verifies the ledger, snapshot, SEC facts, checkpoints, rotation and archived brief, and renders five date-bound reports in one offline HTML page. Archive links preserve the session within each page. Raw prices cannot settle performance. The standalone price predicate is checked against INT-030 source.
- PR #9 (4c540fb3), #11 (2e242205), #12 (3b3e05a4) supply the unmodified chart, coverage and timestamp helpers. This is a standalone view. It does not merge the Worker components or #8. #8 and #9 both touch Study.tsx and require a combined Worker review.
- SM-006.3 at 72a53214 supplies a frozen public Q3 2026 TSV. Partial retrospective context only, with no score, strategy, trade or allocation change. Paper tracking remains separate.

## Reproduce offline

Use Node 24.24, Python 3 with lxml, and a private working directory outside the checkout. Supply the existing verified Worker, stored price files and private 4B dated source and choices files. Do not commit any of those inputs or outputs. The destination must be new. Keep stdout and error logs private.

    node --test stage3/*.test.mjs stage4b/continuity/*.test.mjs stage5/*.test.mjs
    LAB245_BASE="$WORKER" sh stage5/replay.sh "$PRICES" "$INPUT" "$NEW" 2026-12-22 2026-12-23 2026-12-24
    node stage5/index.mjs "$PRICES" "$EXISTING_LEDGER" "$SECOND_OUTPUT" 2026-12-22 2026-12-23 2026-12-24
    diff -qr "$NEW/out" "$SECOND_OUTPUT"
    python3 stage5/browser.py "$NEW/out"

The final command needs Playwright and Chromium. Static checks are explicitly separate.

## Initial evidence before the second checkpoint

Fresh local database, saved host choices, historical prices, recorded portfolio and SEC facts. Three closes, five reports per close across 11 issuers, 113 steps, 15 delegations. Twelve altered inputs rejected. Three HTML pages matched existing-ledger outputs byte for byte. Static navigation, SEC references, charts and colors passed. No new model decisions or live refresh. Zero provider calls.

113 Stage 1/2 checks passed with the existing private lab bridge and LAB_ENGINE=1. 39 Stage 3/4B/5 checks passed. Stage 4B connector injection passed on a private 300-bar extract. The legacy scanner flagged four test-list references inside the archived stage1/dev/bars500.patch, which is never applied by this runner. No hits in Stage 5.

The INT-030 build verified 167 source inputs. Offline npm ci lacks zod-to-json-schema 3.25.2. The full paired INT-027 build and bank provider route remain unverified. A separate subset of 50 tests passed on local sources with Node type transformation and a dates-only contracts re-export for settlement. This does not certify the locked build. No authentic SOFI capture. Chromium was absent and the remote browser could not reach localhost. Rerun those checks before promotion. Full Worker UI, remaining PRS features, real owner checks and live acceptance remain separate.

## 4C extension

Set SITE_ROOT to a read-only v21 checkout at 4c55af6a, WATCH_SETTINGS to a private watch_settings fixture and NODE_PATH to local React, React DOM and esbuild dependencies. replay.sh then runs the original 4C server-rendering acceptance against the newly reconstructed ledger. The offline view and v21 preview share the verified historical inputs. The standalone HTML is not installed in v21.

Three sessions passed, including 15 stock links and eight views outside the watchlist. Disabled and stale views matched the original across 24 route cases each. The simulated owner fixture does not establish real authorization. Default remains off.
