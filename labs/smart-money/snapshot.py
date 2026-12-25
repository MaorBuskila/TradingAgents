"""Offline 13F common-share snapshots. Dates are end-of-day US filing dates."""
from collections import Counter, defaultdict
from dataclasses import dataclass
from datetime import date
from fractions import Fraction
from itertools import groupby


@dataclass(frozen=True)
class Filing:
    cik: str
    quarter: date
    filed: date
    accession: str
    kind: str
    rows: tuple[tuple[str, int], ...]
    complete: bool = True


def snapshot(events, cutoff):
    """Return positions, supporting accessions and quarantined manager-quarters."""
    seen, groups = {}, defaultdict(list)
    for event in events:
        if event.filed > cutoff:
            continue
        if event.accession in seen:
            if seen[event.accession] != event:
                raise ValueError("Conflicting accession")
            continue
        seen[event.accession] = event
        groups[event.cik, event.quarter].append(event)

    positions, sources, rejected = {}, {}, {}
    for key, reports in groups.items():
        counts, ids = Counter(), []
        for day, filings in groupby(sorted(reports, key=lambda f: f.filed),
                                    key=lambda f: f.filed):
            batch = list(filings)
            f = batch[0]
            if len(batch) > 1:
                rejected[key] = "ambiguous order"
                break
            if (not f.complete or day < f.quarter or not f.rows or
                    any(not code or type(n) is not int or n < 0 for code, n in f.rows)):
                rejected[key] = "incomplete or invalid"
                break
            if f.kind == "RESTATEMENT" or (f.kind == "INITIAL" and not ids):
                counts.clear()
                ids.clear()
            elif f.kind != "NEW HOLDINGS" or not ids:
                rejected[key] = "unsupported or missing base"
                break
            for code, n in f.rows:
                counts[code] += n
            ids.append(f.accession)
        else:
            positions[key], sources[key] = counts, tuple(ids)
    return positions, sources, rejected


def compare(positions, previous, current, factors):
    """Explicit verified ratios only. A missing factor suppresses that security."""
    if (previous.month not in (3, 6, 9, 12) or
            (current.year - previous.year)*12 + current.month - previous.month != 3 or
            any(d.day != (30 if d.month in (6, 9) else 31) for d in (previous, current))):
        raise ValueError("Expected consecutive quarter ends")
    matched = {m for m, q in positions if q == previous and (m, current) in positions}
    changes = {}
    for manager in sorted(matched):
        before, after = positions[manager, previous], positions[manager, current]
        for code in sorted(set(before) | set(after)):
            ratio = Fraction(factors.get(code, 0))
            if ratio > 0:
                changes[manager, code] = after.get(code, 0) - before.get(code, 0) * ratio
    return matched, changes
