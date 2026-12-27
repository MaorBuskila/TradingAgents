# Stage 7 RC1 — isolated integration candidate, 27 Dec 2026

Base integration/stage5 19aff283, stacked drafts #10 → #14 → #15 → #16 → #17. Reviewed base/head chain, not a merge approval. No cherry-picks. Engine pin unchanged. Source inventory: central v21 4c55af6a has WatchCenter, watchForScreen, gateway auth and existing portfolio_draft. Dev v27 3d9bbc23 adds a private engine, dated pilot, archive and replay. Do not transplant Dev bindings, sealed inputs, DB, seed scripts, MCP handlers or dates. RC1 consumes the projected daily report contract. It does not move the research host or schedule to production.

The eight-file overlay connects home, morning, portfolio and stock research, using the server market day and linked owner. Explicit historical day URLs retain original behavior. Reader defaults off, sends only the selected cohort, and fails closed. Worker marks enabled responses private/no-store. The browser never receives the key or writer. Existing watch, chart, portfolio, APIs and schedules remain in place. No P027/030 build, bank route, upstream overrides, smart money or new provider calls. These exclusions are not resolutions of B-NPM or B-SOFI.

## Reproduce privately (Node 24, Bash)

Use an authorized private clean v21 checkout as BASE. OUT must be a new directory outside any repository. Only use the Site's own dependency set. Never publish the checkout, fixture bundle or build output to GitHub.

    test "$(git -C "$BASE" rev-parse HEAD)" = 4c55af6a2cf73b7a18b100ae382a727d91cc7cae || exit 1
    mkdir "$OUT" || exit 1
    git -C "$BASE" archive HEAD | tar -x -C "$OUT"
    node stage7/assemble.mjs "$OUT"
    (cd "$OUT" && npm run install:ci && npm run build)
    node --test stage5/private/d1.test.mjs "$OUT"/tests/{portfolio,vault,watch,briefing}.mjs
    NODE_PATH="$OUT/node_modules" node stage7/check.mjs "$BASE" "$OUT" "$OUT/fixture.js"
    python stage7/browser.py "$OUT/fixture.js" "$CHROMIUM" "$OUT"/dist/client/_next/static/css/{index,WatchCenter}.*.css

Results: local Site build passed (large chunk warning and incomplete static route classification). 34 tests passed. Synthetic SQLite D1 simulation: owner check before loading, 50-close map, price mismatch and stale rejection, encrypted write, repeat, readback, draft preserved. Eight SSR views matched v21 when off and stale, five research links, two-report mode. Chromium 131 using a synthetic client mount with built styles, network blocked: 5 transitions each at 360, 390 and 1280, with SEC href checks. No physical device, hosted SSO or production database exercise.

## Handoff and rollback

Keep S5_MODE unset. The separate import.mjs is a trusted host adapter only. It requires an already validated owner-specific projection, fresh independent 50-symbol closes, session date and explicit write enablement. It is not a public endpoint and cannot validate upstream freshness on its own. No DB initialization in the site. Before activation require five consecutive unattended successes per stage6, review stacked changes, verify actual host delivery and ownership against the target gateway, inspect caching, approve the release and separately provision owner, dedicated key and additive stage5_reports table with writerD1.initialize in an authorized environment. Never bind a draft during import. Recheck portfolio edits and existing routes, then verify portfolio-only before five.

Rollback: disable the host writer and unset S5_MODE, reload clients and check the original eight views. Preserve original DB, archive and key. If needed restore the exact prior private Site version after approval. Do not reset the draft, delete reports or rewrite Git history. No activation, schedule change or deployment performed.
