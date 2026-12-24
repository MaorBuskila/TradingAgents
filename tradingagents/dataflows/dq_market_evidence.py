"""Retrospective evidence checks for a single US regular-session close."""
from collections import defaultdict
from datetime import date
from decimal import Decimal
from itertools import combinations, pairwise
import re
from urllib.parse import urlsplit

from . import dq_market, dq_prices
from .price_quality import FIELDS, TOLERANCE, validate_bar

PROVIDERS = {
    "Yahoo Finance": ("finance.yahoo.com", "query1.finance.yahoo.com", "query2.finance.yahoo.com"),
    "Stock Analysis": ("stockanalysis.com", "api.stockanalysis.com"),
    "ChartExchange": ("chartexchange.com",),
    "Investing.com": ("investing.com", "www.investing.com"),
    "Nasdaq": ("nasdaq.com", "www.nasdaq.com", "api.nasdaq.com"),
    "NYSE": ("nyse.com", "www.nyse.com"),
    "DividendMax": ("dividendmax.com", "www.dividendmax.com"),
}
PRICE_BASES = {"raw", "split_normalized"}
ERRORS = (KeyError, TypeError, ValueError, AttributeError, ArithmeticError)


def _require(condition, reason):
    if not condition:
        raise ValueError(reason)


def _date(value):
    _require(date.fromisoformat(value).isoformat() == value, "noncanonical_session")
    return value


def _validate_window(dates, close_at, observed_through):
    close, observed = map(dq_market.instant, (close_at, observed_through))
    _require(bool(dates) and close <= observed, "invalid_evidence_window")
    expected, exchange_close = dq_market.sessions(close, count=len(dates))
    _require(list(dates) == expected and close == dq_market.instant(exchange_close),
             "incomplete_or_nonexchange_chronology")
    return close, observed


def _host(url):
    page = urlsplit(url)
    _require(page.scheme == "https" and page.hostname and not page.username and
             not page.password and page.port in (443, None), "invalid_source_url")
    return page.hostname


def _identity(receipt, instrument):
    _require(all(receipt.get(k) == v for k, v in instrument.items()), "different_security")
    _require(instrument["currency"] == "USD" and instrument["venue"] in ("XNYS", "XNAS") and
             instrument["security_kind"] in ("common_stock", "ordinary_share") and
             re.fullmatch(r"[A-Z]{1,6}", instrument["symbol"]), "unsupported_security")


def _reference(receipt, instrument, *, role="provider", end=None):
    _identity(receipt, instrument)
    source, family = receipt["source"], receipt["family"]
    host = _host(receipt["url"])
    _require(isinstance(source, str) and source.strip(), "missing_source")
    if role == "provider":
        _require(source == family and host in PROVIDERS.get(family, ()), "unrecognized_provider_family")
    else:
        # An issuer's independently established registrable domain is supplied by
        # the caller, never inferred from a receipt's self-described publisher.
        _require(family == instrument["symbol"] and end and
                 (host == end or host == "www." + end), "unrecognized_issuer_family")
    _require(re.fullmatch(r"[0-9a-f]{64}", receipt["sha256"]), "invalid_source_digest")
    _require(receipt.get("evidence_kind", "response") in ("response", "source_excerpt"),
             "invalid_evidence_kind")
    return {key: receipt[key] for key in ("source", "family", "url", "sha256")}


def _positive(value):
    return type(value) in (float, int) and dq_prices._positive(value)


def _price_receipt(receipt, instrument, dates, close_at, observed_through):
    ref = _reference(receipt, instrument)
    fetched = dq_market.instant(receipt["fetched_at"])
    _require(close_at <= fetched <= observed_through, "outside_price_capture_window")
    basis = receipt["basis"]
    _require(basis in PRICE_BASES and receipt["session"] == "regular", "incompatible_price_basis")
    _require(receipt.get("adjusted_basis") in (None, "vendor_adjusted_close"),
             "incompatible_adjusted_basis")
    rows = {}
    for row in receipt["rows"]:
        validate_bar(row)
        day = row["date"]
        _require(day in dates and day not in rows and (not rows or day > next(reversed(rows))),
                 "unexpected_duplicate_or_unordered_bar")
        _require(all(row.get(k, v) == v for k, v in instrument.items()) and
                 row.get("session", "regular") == "regular" and row.get("basis", basis) == basis,
                 "mixed_price_identity_or_basis")
        if row.get("adj_close") is not None:
            _require(receipt.get("adjusted_basis") and _positive(row["adj_close"]),
                     "invalid_adjusted_close")
        rows[day] = row
    adjusted = {day for day, row in rows.items() if row.get("adj_close") is not None}
    ref.update(fetched_at=fetched.isoformat(), basis=basis, sessions=len(rows),
               adjusted_sessions=len(adjusted), adjusted_missing=[day for day in dates if day not in adjusted],
               range=receipt.get("range"), evidence_kind=receipt.get("evidence_kind", "response"))
    if receipt.get("limitation"):
        ref["limitation"] = receipt["limitation"]
    return ref, rows


def _comparison(left, right, rows, *, adjusted):
    a, b = (rows[index] for index in (left, right))
    fields = list(FIELDS)
    if adjusted and a.get("adj_close") is not None and b.get("adj_close") is not None:
        fields.append("adj_close")
    difference = {k: abs(Decimal(str(a[k])) - Decimal(str(b[k]))) for k in fields}
    return dict(receipts=[left, right], difference_usd={k: float(v) for k, v in difference.items()},
                conflicts=[k for k, v in difference.items() if v > TOLERANCE],
                volume_difference=abs(a["volume"] - b["volume"]))


def audit_prices(receipts, instrument, dates, close_at, observed_through):
    """Keep disagreements even when another publisher agrees. Never merge rows."""
    close, observed = _validate_window(dates, close_at, observed_through)
    refs, rows, rejected = {}, {}, {}
    for index, receipt in enumerate(receipts):
        try:
            ref, values = _price_receipt(receipt, instrument, dates, close, observed)
            refs[index], rows[index] = ref, values
        except ERRORS as error:
            rejected[index] = str(error)
    days, disputed_adjustments = {}, set()
    for day in dates:
        families = defaultdict(list)
        observations = {index: values[day] for index, values in rows.items() if day in values}
        for index in observations:
            families[refs[index]["family"]].append(index)
        within, adjusted_within, excluded, candidates = [], [], [], {}
        for family, indices in families.items():
            conflicted = False
            for a, b in combinations(indices, 2):
                if refs[a]["basis"] != refs[b]["basis"]:
                    within.append(dict(receipts=[a, b], conflicts=["incompatible_price_basis"]))
                    conflicted = True
                    disputed_adjustments.update((a, b))
                    continue
                comparison = _comparison(a, b, observations, adjusted=True)
                if "adj_close" in comparison["conflicts"]:
                    adjusted_within.append(dict(receipts=[a, b],
                                                difference_usd=comparison["difference_usd"]["adj_close"]))
                    comparison["conflicts"].remove("adj_close")
                    disputed_adjustments.update((a, b))
                if comparison["conflicts"]:
                    conflicted = True
                    disputed_adjustments.update((a, b))
                within.append(comparison)
            if conflicted:
                excluded.append(family)
            else:
                candidates[family] = indices
        pairs, incompatible = [], []
        for left_indices, right_indices in combinations(candidates.values(), 2):
            # Two endpoints are one publisher vote. Retain variant comparisons
            # so the representative cannot hide a dissenting paired result.
            for left in left_indices:
                for right in right_indices:
                    if refs[left]["basis"] != refs[right]["basis"]:
                        incompatible.append([left, right])
                        continue
                    pairs.append(_comparison(left, right, observations, adjusted=False))
        direct_pair = any(all(refs[i]["evidence_kind"] == "response" for i in pair["receipts"])
                          for pair in pairs)
        status = ("conflict" if excluded or any(pair["conflicts"] for pair in pairs) else
                  "verified" if direct_pair and not incompatible else
                  "observed_agreement" if pairs and not incompatible else
                  "partial" if observations else "missing")
        days[day] = dict(status=status, source_families=list(families), within_family=within,
                         adjusted_within_family_conflicts=adjusted_within, between_families=pairs,
                         excluded_families=excluded, incompatible_basis_pairs=incompatible)
    return dict(receipts=refs, rejected=rejected, days=days, tolerance_usd=float(TOLERANCE),
                disputed_adjustments=sorted(disputed_adjustments)), rows


def _action_receipt(receipt, instrument, dates, observed, issuer_domain):
    role = receipt["role"]
    _require(role in ("issuer", "provider"), "invalid_action_role")
    ref = _reference(receipt, instrument, role=role, end=issuer_domain)
    fetched = dq_market.instant(receipt["fetched_at"])
    _require(fetched <= observed, "future_action_capture")
    expected = set(dates)
    coverage = receipt.get("coverage")
    if coverage is not None:
        start, end = [_date(coverage[k]) for k in ("start", "end")]
        _require(start <= end and end <= fetched.astimezone(dq_market.NY).date().isoformat()
                 and type(coverage["complete"]) is bool, "invalid_action_coverage")
    events = {}
    for event in receipt["events"]:
        day, kind = _date(event["date"]), event["kind"]
        _require(day in expected and day not in events and
                 (not events or day > next(reversed(events))), "unexpected_duplicate_or_unordered_event")
        _require(all(event.get(k, v) == v for k, v in instrument.items()), "mixed_action_identity")
        if coverage is not None and coverage["complete"]:
            _require(start <= day <= end, "event_outside_action_coverage")
        published = event.get("published_at")
        if published is not None:
            _require(dq_market.instant(published) <= fetched, "publication_after_capture")
        if kind == "cash_dividend":
            _require(_positive(event["cash"]) and event["amount_basis"] in ("gross", "net", "unspecified"),
                     "invalid_cash_distribution")
            if event.get("gross_cash") is not None:
                _require(event["amount_basis"] == "net" and _positive(event["gross_cash"]) and
                         event["cash"] <= event["gross_cash"], "invalid_gross_net_terms")
        elif kind == "split":
            _require(_positive(event["ratio"]) and event["ratio"] != 1, "invalid_split_ratio")
        else:
            _require(kind in ("spinoff", "unsupported", "multiple"), "invalid_action_type")
            if kind == "spinoff":
                _require(_positive(event["ratio"]), "invalid_spinoff_ratio")
        record, payable = (_date(event[k]) if event.get(k) else None
                           for k in ("record_date", "payable_date"))
        _require(not payable or (payable >= day and (record is None or payable >= record)),
                 "incompatible_action_dates")
        events[day] = event
    ref.update(role=role, fetched_at=fetched.isoformat(), coverage=coverage,
               evidence_kind=receipt.get("evidence_kind", "response"))
    if receipt.get("limitation"):
        ref["limitation"] = receipt["limitation"]
    return ref, events


def _event_terms(left, right):
    if left["kind"] != right["kind"]:
        return "event_type_conflict"
    if any(left.get(k) and right.get(k) and left[k] != right[k]
           for k in ("payable_date", "record_date")):
        return "event_date_conflict"
    kind = left["kind"]
    if kind == "split":
        return "confirmed" if left["ratio"] == right["ratio"] else "split_ratio_conflict"
    if kind != "cash_dividend":
        return "unsupported_action"
    if left["amount_basis"] == right["amount_basis"] == "gross":
        return "confirmed" if left["cash"] == right["cash"] else "dividend_amount_conflict"
    if {left["amount_basis"], right["amount_basis"]} == {"gross", "net"}:
        gross, net = (left, right) if left["amount_basis"] == "gross" else (right, left)
        if net.get("gross_cash") == gross["cash"] and net["cash"] <= gross["cash"]:
            return "documented_gross_net"
    return "dividend_basis_unresolved" if left["cash"] == right["cash"] else "dividend_amount_conflict"


def _event_cover(ref, day):
    coverage = ref.get("coverage")
    return (ref["evidence_kind"] == "response" and coverage and coverage["complete"] and
            coverage["start"] <= day <= coverage["end"])


def audit_actions(receipts, instrument, dates, close_at, observed_through, *,
                  issuer_domain=None, price_rows=None):
    """Require issuer and independent provider terms for every transition."""
    close, observed = _validate_window(dates, close_at, observed_through)
    refs, events, rejected = {}, {}, {}
    for index, receipt in enumerate(receipts):
        try:
            refs[index], events[index] = _action_receipt(receipt, instrument, dates, observed, issuer_domain)
        except ERRORS as error:
            rejected[index] = str(error)
    checks, missing, conflicts, dated_confirmations = {}, [], [], 0
    for day in dates:
        items = {index: rows[day] for index, rows in events.items() if day in rows}
        issuer_coverage = {ref["family"] for ref in refs.values()
                           if _event_cover(ref, day) and ref["role"] == "issuer"}
        provider_coverage = {ref["family"] for ref in refs.values()
                             if _event_cover(ref, day) and ref["role"] == "provider"}
        if not items:
            if not any(a != b for a in issuer_coverage for b in provider_coverage):
                missing.append(day)
            continue
        pair_checks = []
        for a, b in combinations(items, 2):
            relationship = _event_terms(items[a], items[b])
            independent = refs[a]["role"] != refs[b]["role"] and refs[a]["family"] != refs[b]["family"]
            pair_checks.append(dict(receipts=[a, b], relationship=relationship, independent=independent))
        absent = [index for index, ref in refs.items()
                  if index not in items and _event_cover(ref, day)]
        hard_conflict = absent or any(p["relationship"].endswith("_conflict") for p in pair_checks)
        matching = [p for p in pair_checks if p["independent"] and
                    all(refs[i]["evidence_kind"] == "response" for i in p["receipts"]) and
                    p["relationship"] in ("confirmed", "documented_gross_net")]
        corroborated_cash = sorted({
            items[a]["cash"] for a, b in (p["receipts"] for p in pair_checks if p["independent"])
            if items[a]["kind"] == items[b]["kind"] == "cash_dividend" and
            items[a]["cash"] == items[b]["cash"]
        })
        status = "conflict" if hard_conflict else "confirmed" if matching else "unconfirmed"
        # Mark publication through the close separately from retrieval afterwards.
        # No close-time visibility is inferred from retrospective receipt times.
        publication_dated = any(all(items[i].get("published_at") and
                                    dq_market.instant(items[i]["published_at"]) <= close
                                    for i in p["receipts"]) for p in matching)
        dated_confirmations += status == "confirmed" and publication_dated
        detail = dict(status=status, observations=list(items.items()), pairs=pair_checks,
                      omitted_by_complete_receipts=absent, dated_by_close=publication_dated,
                      corroborated_cash_amounts=corroborated_cash)
        if day in (price_rows or {}) and any(event["kind"] == "cash_dividend" for event in items.values()):
            previous, current = price_rows[day]
            detail["gross_or_net_diagnostics"] = [
                dict(receipt=i, amount_basis=event["amount_basis"], cash=event["cash"],
                     calculation=dq_prices.reconcile_action(previous, current, kind="cash_dividend",
                                                            cash=event["cash"]))
                for i, event in items.items() if event["kind"] == "cash_dividend"
            ]
        checks[day] = detail
        if status == "conflict":
            conflicts.append(day)
        if not any(a != b for a in issuer_coverage for b in provider_coverage):
            missing.append(day)
    status = ("conflict" if conflicts else "partial" if rejected or missing or
              any(item["status"] != "confirmed" for item in checks.values()) else "verified")
    return dict(status=status, receipts=refs, rejected=rejected, events=checks,
                missing_coverage=missing, conflicts=conflicts, dated_confirmations=dated_confirmations)


def _adjusted_pair(rows, dates):
    a, b = rows
    common = [day for day in dates if a.get(day, {}).get("adj_close") is not None and
              b.get(day, {}).get("adj_close") is not None]
    if len(common) < 2:
        return dict(common_sessions=len(common), anchor=None, prior_close_pairs=0, conflicts={})
    anchor = common[-1]
    basis = [values[anchor]["adj_close"] for values in rows]
    levels = {day: (a[day]["adj_close"] / basis[0], b[day]["adj_close"] / basis[1]) for day in common}
    conflicts, adjacencies = {}, 0
    for previous, day in pairwise([None, *dates]):
        if day not in levels:
            continue
        x, y = levels[day]
        level = abs(x - y) * 1e4
        daily = None
        if previous in levels:
            px, py = levels[previous]
            daily = abs(x / px - y / py) * 1e4
            adjacencies += 1
        if max(level, daily or 0) > dq_prices.ACTION_TOL_BP:
            conflicts[day] = dict(rebased_level_bp=level, daily_return_bp=daily)
    return dict(common_sessions=len(common), anchor=anchor, prior_close_pairs=adjacencies,
                conflicts=conflicts, tolerance_bp=dq_prices.ACTION_TOL_BP)


def audit_adjusted(prices, rows, actions, dates):
    """Check complete single-receipt chronologies with documented event terms."""
    complete, observed_complete, diagnostics, conflicts, family_series = {}, {}, {}, [], {}
    for index, ref in prices["receipts"].items():
        # Choose one unmerged response per family for each pairwise comparison.
        # Retain the other ranges in the within-family checks above.
        family = ref["family"]
        previous = family_series.get(family)
        if previous is None or ref["adjusted_sessions"] > prices["receipts"][previous]["adjusted_sessions"]:
            family_series[family] = index
        if ref["adjusted_missing"]:
            continue
        observed_complete[index] = family
        if index in prices["disputed_adjustments"]:
            continue
        if ref["evidence_kind"] == "response":
            complete[index] = family
        per_receipt = {}
        for previous, day in pairwise(dates):
            earlier, current = rows[index][previous], rows[index][day]
            known = actions["events"].get(day)
            changes = (current["adj_close"] / earlier["adj_close"] - current["close"] / earlier["close"])
            if not known and abs(changes) * 1e4 <= dq_prices.ACTION_TOL_BP:
                continue
            terms = dict(kind="none")
            if known and known["status"] != "confirmed":
                continue
            if known:
                options = [event for _, event in known["observations"]
                           if event.get("amount_basis") == "gross" or event["kind"] == "split"]
                if not options:
                    continue
                event = options[0]
                terms = {k: event[k] for k in ("kind", "cash", "ratio") if k in event}
                if terms["kind"] == "split":
                    terms["prior_basis"] = ref["basis"]
                if any(p["relationship"] == "documented_gross_net" for p in known["pairs"]):
                    net_options = [e for _, e in known["observations"] if e.get("gross_cash") == event["cash"]]
                    if len({item["cash"] for item in net_options}) == 1:
                        fraction = net_options[0]["cash"] / event["cash"]
                        terms["cash_fraction"] = fraction
            result = dq_prices.reconcile_action(earlier, current, **terms)
            per_receipt[day] = result
            if result["status"] in ("conflict", "blocked"):
                conflicts.append([index, day])
        diagnostics[index] = per_receipt
    comparisons = [
        dict(receipts=[left, right], **_adjusted_pair((rows[left], rows[right]), dates))
        for left, right in combinations(family_series.values(), 2)
        if prices["receipts"][left]["adjusted_sessions"] and prices["receipts"][right]["adjusted_sessions"]
    ]
    enough = (len(set(complete.values())) >= 2 and any(
              set(pair["receipts"]) <= set(complete) and pair["common_sessions"] == len(dates)
              for pair in comparisons))
    methods_complete = all(result["status"] == "verified" for checks in diagnostics.values()
                           for result in checks.values())
    first_action_needs_prior = dates[0] in actions["events"]
    status = ("conflict" if actions["status"] == "conflict" or conflicts or
              any(pair["conflicts"] for pair in comparisons) else
              "verified" if enough and methods_complete and not first_action_needs_prior
              and actions["status"] == "verified"
              and all(item["status"] == "verified" for item in prices["days"].values())
              and not prices["rejected"]
              else "partial")
    return dict(status=status, complete_receipts=complete, observed_complete_receipts=observed_complete,
                conflicts=conflicts, adjusted_return_comparisons=comparisons,
                checks=diagnostics, first_action_needs_prior=first_action_needs_prior,
                retrospective_only=True)
