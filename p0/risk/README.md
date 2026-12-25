# Risk regression tests for upstream #1810

The dev baseline at `a42b62e7001d9d84836bfd2dc08ab6dc0cc4d717` documents upstream `d25ed9596a620534371509bad36966af32d732e0`. Use the existing PRS overlay at `ac581569859cfb3654979bc98f7e0f6dd3f77bd0`. Its `prs-lab/compute/pr1810.patch` matches both GitHub patch hunks for the source and tests. This directory adds only independent tests.

Run from the repository root with Node 24, Git, an upstream checkout at the pinned revision and an installed TypeScript compiler. Set PRS to the PRS checkout root and UPSTREAM to the upstream checkout root. If the overlay already exists, set BUILD to its compiled root and run just the final command.

```sh
set -eu
: "${PRS:?set PRS}" "${UPSTREAM:?set UPSTREAM}"
BUILD="$(mktemp -d)/overlay"
node "$PRS/prs-lab/prepare-overlay.mjs" "$UPSTREAM" "$BUILD"
"$UPSTREAM/node_modules/.bin/tsc" --target es2022 --module nodenext --strict --skipLibCheck \
  --rootDir "$BUILD/src" --outDir "$BUILD/dist" "$BUILD/src/compute/risk.ts"
RISK_BUILD="$BUILD" node --test p0/risk/regression.test.mjs "$BUILD/tests/risk.test.mjs"
```

Local reproduction used the overlay's `--reconstructed` mode with all 237 source blobs verified, Node 24.24.0 and TypeScript 7.0.2. The baseline passed 2/5 independent checks. Constant decline, one-step floating-point noise and constant negative active returns reproduced the bug. The overlay passed 5/5 and all 3 upstream tests. A genuine 1e-11 price move remained measurable. These checks cover the compiled risk module with synthetic data. They do not exercise a deployed Worker or assess strategy performance.
