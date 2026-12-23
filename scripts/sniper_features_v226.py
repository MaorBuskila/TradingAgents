"""Opt-in ablations of the native Sniper DT scores on screened daily bars."""

from __future__ import annotations

import numpy as np
import pandas as pd

VARIANTS = ("baseline", "macd", "weekly", "both")


def previous_week_bias(frame: pd.DataFrame) -> pd.Series:
    """Map the 9/21 EMA comparison from the previous completed calendar week.

    Date is the local session label. The caller screens for missing trading
    sessions. No Friday assumption is made for holidays or shortened weeks.
    """
    dates = pd.DatetimeIndex(frame["Date"]).tz_localize(None).normalize()
    closes = frame["Close"].to_numpy(dtype=float)
    if (dates.empty or dates.hasnans or not dates.is_monotonic_increasing
            or not dates.is_unique or (dates.dayofweek > 4).any()):
        raise ValueError("Expected unique, ordered weekday session labels")
    if not np.isfinite(closes).all() or (closes <= 0).any():
        raise ValueError("Expected finite positive closes")
    weeks = dates.to_period("W-SUN")
    last = pd.Series(closes, index=weeks).groupby(level=0, sort=False).last()
    if (np.diff(last.index.asi8) != 1).any():
        raise ValueError("Missing calendar week")
    fast = last.ewm(span=9, adjust=False).mean()
    slow = last.ewm(span=21, adjust=False, min_periods=21).mean()
    # A partial last week's EMA is never selected for any session of that week.
    bias = (fast > slow).reindex(weeks - 1, fill_value=False)
    return pd.Series(bias.to_numpy(), index=frame.index, name="htf_bias")


def apply_variant(native_frame: pd.DataFrame, variant: str) -> pd.DataFrame:
    """Derive each variant directly from an untouched native feature frame."""
    from tradingagents.quant_ml.composite.sniper_score import (
        DEFAULT_WEIGHTS,
        compute_sniper_score_series,
    )

    if variant not in VARIANTS:
        raise ValueError(f"Unknown Sniper feature variant {variant!r}")
    frame = native_frame.copy()
    if variant == "baseline":
        return frame
    if variant in ("weekly", "both"):
        frame["htf_bias"] = previous_week_bias(frame)
        frame["htf_bias_f"] = frame["htf_bias"].astype(float)
    weights = DEFAULT_WEIGHTS.copy()
    if variant in ("macd", "both"):
        hist = frame["macd_hist"].to_numpy(dtype=float)
        gap = (frame["macd_line"] - frame["macd_signal"]).to_numpy(dtype=float)
        if not np.isfinite(hist).all() or not np.array_equal(hist, gap):
            raise ValueError("MACD histogram must equal line minus signal")
        weights["macd_line_vs_signal"] = 0.0
        # Keep the grade scale and the DT gate at 5 out of 10.
        scale = 10.0 / sum(weights.values())
        weights = {k: w * scale for k, w in weights.items()}
    scores = compute_sniper_score_series(frame, weights=weights)
    frame[scores.columns] = scores
    return frame


def build_features(raw: pd.DataFrame, variant: str = "baseline", *, symbol: str = "") -> pd.DataFrame:
    """Build from the original optimizer. Empty symbol bypasses parameter caches."""
    from tradingagents.quant_ml.optimizers.sniper_dt_optimizer import _build_ml_features

    return apply_variant(_build_ml_features(raw, symbol=symbol), variant)
