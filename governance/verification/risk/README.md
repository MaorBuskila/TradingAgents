# GOV-003-R1 · correlation review

From a checkout with the upstream submodule initialized, run the following with Python 3.9+, Git and Node 24. The second argument is the root of the [INT-029 candidate](https://github.com/MaorBuskila/TradingAgents/tree/0a6f52fb4479d7628d41306268876545cc1adaa0).

    python3 governance/verification/risk/verify.py /path/to/int-029

The probe checks five Git blob IDs from the INT-029 manifest, applies the two compute overlays in a temporary directory and uses Node's native TypeScript support. It rewrites only the series import extension. The local run used these five source blobs. It does not attest to a complete Git checkout.

| 120 synthetic returns versus a varying benchmark | Relative correlation | Relative R² | Matrix cell | Proposed correlation and R² |
|---|---:|---:|---:|---|
| Flat | 0 | 0 | null | null, null |
| Constant growth 0.1% | 0 | 0 | null | null, null |
| Orthogonal varying returns | 0 | 0 | approximately −1.3e−15 | 0, 0 |
| Identical | 1 | 1 | 1 | 1, 1 |
| Inverse | −1 | 1 | −1 | −1, 1 |

Five cases passed on Node 24.24.0. The test reproduces the defect and demonstrates a candidate projection only. A constant asset has zero covariance and zero variance, leaving Pearson correlation and its square undefined. Beta remains zero when benchmark variance is positive. Swapping a constant series into the benchmark slot produced the expected error. Use a variance check on the exact aligned unrounded returns at the calculation boundary. The probe uses the null cell for the same two series only. Never infer unavailable correlation from rounded zero, displayed volatility or a matrix computed on a different sample. ENGINE review and consumer acceptance are still required before using these fields for diversification.

## Separate evidence still required

The [INT-029 report](https://github.com/MaorBuskila/TradingAgents/blob/0a6f52fb4479d7628d41306268876545cc1adaa0/integration/p029/README.md) records historical rounded NVDA and SPY data with simulated fees and finality. Obtain matched timestamped final observations, exchange sessions, split and dividend basis and fees from the actual adapters. The SOFI provider fixture is simulated. Verify the original raw response origin and reconcile FY2025 with the same SEC accession, ten-digit CIK, period, USD scale and total revenue before provision. A mapped summary or rounded post-provision series cannot establish that match. No provider was called during this review.
