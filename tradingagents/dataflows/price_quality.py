"""Daily USD bars for US equities. Reconcile whole rows, never mixed fields."""
from datetime import date
from decimal import Decimal, InvalidOperation
from itertools import combinations
import math
import re

FIELDS = ("open", "high", "low", "close")
TOLERANCE = Decimal("0.015")
# Positions include the date column. Ignore adjusted close and after-hours text.
LAYOUTS = {
    "ChartExchange": (1, 2, 3, 4, 6),
    "Stock Analysis": (1, 2, 3, 4, 7),
    "Investing.com": (3, 4, 5, 1, 6),
}


def validate_bar(bar):
    if date.fromisoformat(bar["date"]).isoformat() != bar["date"]:
        raise ValueError("Use ISO session dates")
    o, h, low, c, volume = (bar[k] for k in (*FIELDS, "volume"))
    if not all(type(x) in (float, int) and math.isfinite(x) and x > 0
               for x in (o, h, low, c, volume)):
        raise ValueError("Missing or invalid price/volume")
    if not low <= min(o, c) <= max(o, c) <= h or int(volume) != volume:
        raise ValueError("Inconsistent bar")


def parse_row(source, lines, day):
    label = day if source == "ChartExchange" else date.fromisoformat(day).strftime("%b %d, %Y")
    matches = []
    for line in lines:
        cells = [x.strip() for x in re.sub(r"^L\d+:\s*", "", line).split("|")]
        if len(cells) == 1 or cells[0] not in (label, label.replace(" 0", " ")):
            continue
        *prices, vol = [cells[i].replace(",", "") for i in LAYOUTS[source]]
        factor = {"K": 1000, "M": 1000000, "B": 1000000000}.get(vol[-1].upper(), 1)
        volume = Decimal(vol[:-1] if factor != 1 else vol) * factor
        bar = dict(zip(FIELDS, map(float, prices)), date=day, volume=float(volume))
        validate_bar(bar)
        if bar not in matches:
            matches.append(bar)
    if len(matches) != 1:
        raise ValueError("Missing or conflicting rows for requested date")
    return matches[0]


def reconcile(symbol, day, pages):
    quotes, rejected, pairs, agree = {}, {}, [], []
    for source in LAYOUTS:
        if source not in pages:
            continue
        try:
            quotes[source] = parse_row(source, pages[source], day)
        except (ValueError, IndexError, InvalidOperation, TypeError, OverflowError) as error:
            rejected[source] = str(error)
    for left, right in combinations(quotes, 2):
        a, b = quotes[left], quotes[right]
        delta = {k: abs(Decimal(str(a[k])) - Decimal(str(b[k]))) for k in FIELDS}
        conflicts = [k for k, v in delta.items() if v > TOLERANCE]
        pairs.append(dict(sources=[left, right], differences={k: float(v) for k, v in delta.items()},
                          conflicts=conflicts, volume_delta=abs(a["volume"] - b["volume"])))
        if not conflicts:
            agree.append((left, right))

    # A bridging value can be close to both extremes while they disagree.
    # In that case do not choose between two incompatible pairs.
    verified = None if len(quotes) < 2 else len(agree) in (1, 3)
    sources = list(agree[0]) if verified and len(agree) == 1 else list(quotes)
    selected = sources[0] if sources else None
    return dict(symbol=symbol, day=day, verified=verified, sources=sources, selected=selected,
                excluded=[n for n in quotes if n not in sources], quotes=quotes, rejected=rejected,
                pairs=pairs, tolerance_usd=float(TOLERANCE))


def price_csv(frame, start, end, check):
    if start > end:
        return "Unavailable: invalid price range"
    rows = frame.loc[frame.Date.between(start, end)]
    if rows.empty:
        return "No data for requested price range"
    bounds = (rows.Date.iloc[0], rows.Date.iloc[-1])
    coverage = "partial" if start < frame.Date.iloc[0] or end > frame.Date.iloc[-1] else "within bounds"
    info = "# No per-session cross-check for this end date"
    if check and check["day"] == end:
        conflicts = sorted({k for pair in check["pairs"] for k in pair["conflicts"]})
        info = (f"# Session {end}: {check['selected']}; verified={check['verified']}; "
                f"excluded={check['excluded']}; conflicts={conflicts}")
    return (f"# Requested {start}..{end}; returned {bounds[0]}..{bounds[1]}; "
            f"rows={len(rows)}; coverage={coverage}; truncated=false\n{info}\n"
            + rows.to_csv(index=False))
