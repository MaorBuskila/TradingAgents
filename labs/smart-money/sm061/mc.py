"""Paired circular moving-block bootstrap for aligned daily NAVs.

The one-sided test centers paired log returns under zero growth advantage.
Intervals instead describe cumulative strategy minus index return in points.
Drawdown frequencies use uncentered strategy paths over the input horizon.
All are conditional on this sample and block choice, without model-selection
or multiple-testing correction.
"""
import numpy as np

REPS = 5000
BLOCK = 21
SEED = 61006


def _blocks(x, y, length):
    """Precompute log path summaries including the start of every block."""
    def paths(r):
        windows = np.lib.stride_tricks.sliding_window_view(
            np.pad(r, (0, length - 1), mode="wrap"), length)
        return windows.cumsum(axis=1)

    nav = np.pad(paths(x), ((0, 0), (1, 0)))
    draw = (nav - np.maximum.accumulate(nav, axis=1)).min(axis=1)
    return (nav[:, -1], paths(y)[:, -1], nav.max(axis=1), nav.min(axis=1), draw)


def run(nav, benchmark):
    """Use the same seed and block starts for all equal-length comparisons."""
    a, b = (np.asarray(x, dtype=float) for x in (nav, benchmark))
    if (a.ndim != 1 or a.shape != b.shape or a.size < 2
            or not all(np.isfinite(x).all() and (x > 0).all() for x in (a, b))):
        raise ValueError("Expected aligned, finite positive 1-D NAVs with >=2 values")
    x, y = (np.diff(np.log(v)) for v in (a, b))
    n = len(x)
    observed = (x - y).sum()
    rng = np.random.default_rng(SEED)
    total, index, high, worst = np.zeros((4, REPS))
    full = _blocks(x, y, min(n, BLOCK))
    for offset in range(0, n, BLOCK):
        length = min(BLOCK, n - offset)
        stats = full if length == BLOCK else _blocks(x, y, length)
        starts = rng.integers(n, size=REPS)
        dx, dy, top, bottom, draw = (s[starts] for s in stats)
        # Losses can start at a peak in a preceding block or within this one.
        worst = np.minimum(worst, np.minimum(total + bottom - high, draw))
        high = np.maximum(high, total + top)
        total += dx
        index += dy
    lo, hi = np.quantile(100 * (np.exp(total) - np.exp(index)), [.025, .975])
    null = (total - index) - observed
    p = (1 + np.count_nonzero(null >= observed - 1e-12)) / (REPS + 1)
    return dict(lo=float(lo), hi=float(hi), p=float(p),
                breach=float(np.mean(worst < np.log(.70) - 1e-12)))
