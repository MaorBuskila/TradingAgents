# Offline integration checks

Use the repository root with Node 24.24, Python 3, Git and the pinned upstream and Worker source trees. Set WORKER_REPO to the b57f53d9 Worker checkout. Keep the integration build outputs private.

## Locked build

    node stage5/build/cache.mjs --list
    WORKER_REPO="$WORKER_REPO" sh integration/p030/build.sh "$NEW_DIRECTORY"

The audit checks the pinned lockfile blob and compares exact archive hashes in the local npm content store. Optional and platform packages count separately. Missing nonoptional entries cause a nonzero exit. A populated cache alone does not certify the build. The authoritative check remains the unmodified INT-030 command, with an absolute, previously nonexistent output path.

On 26 December 2026 the original build verified 167 source blobs. Offline npm ci halted at zod-to-json-schema 3.25.2. Of 240 archive entries, 44 were verified and 196 absent, including 154 nonoptional entries. A cache containing the required locked tarballs is still needed. Do not update the lockfile or deploy compatibility outputs.

## Separate compatibility regression

    WORKER_REPO="$WORKER_REPO" sh stage5/build/check.sh

The runner checks all 167 Git blob identities in a fresh temporary tree, including the two INT-030 overrides. It consumes the SHA-512 verified v4 entry point in the locally cached zod 3.25.76 archive. Node transforms TypeScript without type checking. Only the original page-limit and failure-classification helpers are extracted from the Tauric transport. Provider tests receive local fixtures. The registry executes the original P027 choices directly and restores serialized evidence. It never starts the AI host. No installation, external requests or source changes occur. The temporary tree is removed on exit.

For the unpatched baseline, integration patches and final quant revision, all 14 paired cases passed the P028 comparison, including tool payloads, evidence provenance and rendered answers. Nine cases stayed unchanged and five changed as expected. Two Worker metric replays passed. Strict weight constraint failures fell from 276 to zero in 2,000 synthetic cases. The Node suites passed 5 calendar checks and 104 further checks. One additional check needs a real private SOFI response and was skipped. These totals overlap earlier subset tests.

This path does not certify the pinned Zod 4.6.7 dependency, TypeScript compilation, model transport, full engine session handling, real provider connectivity or live banking inputs. Use the locked build before promotion.
