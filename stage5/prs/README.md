# PR disposition for the Stage 5 candidate

Compared the seven open internal PR heads to #17 at 51e6cfe1. Equality below is by Git blob ID, independent of the original PR merge state. No PR is merged or closed by this check.

| PR and reviewed head | Disposition |
|---|---|
| #1 · 6b70c2e7 | Registry remains in governance. The saved registry passes its own validator for 124 entries. This is not a fresh upstream count. Both P025 Worker patch and replay already match integration/p026 byte for byte. |
| #2 · 9be24792 | The numeric risk patch at integration/p027/pr1810.patch matches the PRS compute overlay. Added the five regression cases missing from the Stage 5 branch as risk.inc. |
| #3 · 62931ea3 | Added the 11 missing indicator-window tests as window.inc. No production change needed for these pinned TypeScript cases. |
| #4 · 720527d5 | p0/memory/decisions.mjs already matches. Added memory.inc for the original write, restart and reversed replay checks. |
| #5 · 51a3e0c8 | Peer tests already match. Keep the existing suite in stage5/build/check.sh. |
| #6 · 2ede994e | Correlation tests already match. The combined runner also applies the later derived-return corrections. |
| #7 · ef1b4ee2 | Both weight patch and checks match. The combined runner checks the 2,000-case fixture. No allocation policy change. |

## Offline verification

Run from the repository root with the same prerequisites as stage5/build/check.sh.

    WORKER_REPO="$WORKER_REPO" sh stage5/prs/check.sh

The three .inc files preserve the original PR tests. They are staged in a temporary worktree so general test discovery never loads tests without their required build. The memory test adapts only Bun path syntax and imports to emitted JS. All 18 tests passed (5 risk, 11 indicators and 2 news). The separate three-process memory replay produced five physical records, three distinct decisions and two duplicates. These are offline compatibility checks, not a locked install.

## Parallel PRS work

At feature/upstream-improvements ac581569859cfb3654979bc98f7e0f6dd3f77bd0, the assigned prs-lab/news, prs-lab/candles and prs-lab/history directories are absent. Retain those assignments. Do not infer completion from earlier work in other directories.

- NEWS. Imported the unchanged prs-lab/qa/coverage.mjs and its two tests. The helper rejects future, incomplete and duplicate metadata. It never verifies article claims or enables live news.
- CANDLES. #9 provides OHLC display. The separate optional PRS TA-Lib pattern overlay is still unverified and excluded.
- HISTORY. Seven original prs-lab/journal/adapter.test.mjs tests passed in an isolated checkout at the above revision. Keep the evaluation harness on its source branch. The current raw closes cannot certify settled returns or calibrated forecasts.

No provider adapters, weight changes, new schedules or P1 features are enabled.
