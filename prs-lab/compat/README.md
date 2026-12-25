# ENGINE adapter compatibility

Use the cloud243 directory from MaorBuskila/TradingAgents commit
[a42b62e7](https://github.com/MaorBuskila/TradingAgents/tree/a42b62e7001d9d84836bfd2dc08ab6dc0cc4d717/cloud243)
and build both the unmodified 1.0.4 source and the default PRS overlay.
Supply paths to their roots containing dist/. Use Node 24 and a writable
workspace with directory symlink support.

```sh
node prs-lab/compat/check-engine.mjs /path/to/cloud243 /path/to/baseline /path/to/overlay
```

The runner verifies the four input Git blob IDs before execution. Temporary
staging directories preserve the adapter's original imports without any
changes to the supplied builds or cloud243. Each child runs with only TZ=UTC
in the environment. The pinned tests use a scripted model transport, a
stored NVDA snapshot and in-memory conditional writes.

On 2026-12-25 Node 24.24.0 passed the same four tests on each build.
Both tool orders, one successful write in a race, and evidence reuse after
serialization passed. Eight executions cover four distinct scenarios. The
race only checks committed writes. Duplicate computation may still occur.
This test exercises cloud243. Live R2, Tauric and cloud2431 are outside its
scope. The optional candle dependency ta-lib@0.8.4 was unavailable from
the offline npm cache (ENOTCACHED). Its runtime remains unverified.
