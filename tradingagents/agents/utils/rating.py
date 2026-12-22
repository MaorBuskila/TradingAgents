"""Shared 5-tier rating vocabulary and a deterministic heuristic parser.

The same five-tier scale (Buy, Overweight, Hold, Underweight, Sell) is used by:
- The Research Manager (investment plan recommendation)
- The Portfolio Manager (final position decision)
- The signal processor (rating extracted for downstream consumers)
- The memory log (rating tag stored alongside each decision entry)

Centralising it here avoids drift between those call sites.
"""

from __future__ import annotations

import re
from typing import Tuple


# Canonical, ordered 5-tier scale (most bullish to most bearish).
RATINGS_5_TIER: Tuple[str, ...] = (
    "Buy", "Overweight", "Hold", "Underweight", "Sell",
)

_RATING_SET = {r.lower() for r in RATINGS_5_TIER}

# An abstention is a workflow outcome outside the five investment ratings.
_LABEL = re.compile(r"^\s*(?:\d+\.\s*|[-#*]+\s*)?rating\s*[:\-]\s*(.*)$", re.I)
_VALUES = _RATING_SET | {"wait"}


def parse_rating(text: str, default: str = "Wait") -> str:
    """Accept a single explicit rating or a bare canonical value."""
    if not isinstance(text, str) or not text.strip():
        return default
    lines = text.replace("*", "").strip().splitlines()
    labels = [m[1].strip().lower() for line in lines if (m := _LABEL.match(line))]
    if len(labels) > 1:
        return "Wait"
    value = labels[0] if labels else text.replace("*", "").strip().lower()
    if value in _VALUES:
        return value.title()
    return default
