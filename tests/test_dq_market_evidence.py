"""Falsification cases for independent market receipts and complete adjustment windows."""
from copy import deepcopy

import pytest

from tradingagents.dataflows import dq_market_evidence as m

DATES = ["2026-12-21", "2026-12-22", "2026-12-23"]
CLOSE = "2026-12-23T21:00:00Z"
OBSERVED = "2026-12-24T07:30:00Z"
CRH = dict(symbol="CRH", venue="XNYS", security_kind="ordinary_share", currency="USD")
HASH = "a" * 64
SA = "Stock Analysis"
YF = "Yahoo Finance"
URL = {SA: "https://api.stockanalysis.com/api/symbol/s/CRH/history?range=5Y",
       YF: "https://query1.finance.yahoo.com/v8/finance/chart/CRH",
       "CRH": "https://www.crh.com/investors/shareholder-center/dividends/"}


def price(source, *, rows=None, **kwargs):
    if rows is None:
        rows = [dict(date=day, open=100, high=101, low=99, close=100, volume=1000, adj_close=100)
                for day in DATES]
    return {**CRH, "source": source, "family": source, "url": URL[source], "sha256": HASH,
            "session": "regular", "basis": "raw", "adjusted_basis": "vendor_adjusted_close",
            "rows": rows, "fetched_at": OBSERVED, **kwargs}


def terms(source, records=(), **kwargs):
    return {**CRH, "source": source, "family": source, "url": URL[source], "sha256": HASH,
            "fetched_at": OBSERVED, "role": "issuer" if source == "CRH" else "provider",
            "coverage": dict(start=DATES[0], end=DATES[-1], complete=True),
            "events": list(records), **kwargs}


def event(day, amount, basis="gross", **kwargs):
    return dict(date=day, kind="cash_dividend", cash=amount, amount_basis=basis, **kwargs)


def price_check(prices):
    return m.audit_prices(prices, CRH, DATES, CLOSE, OBSERVED)


def action_check(receipts):
    return m.audit_actions(receipts, CRH, DATES, CLOSE, OBSERVED, issuer_domain="crh.com")


def test_two_complete_direct_receipts_and_independent_empty_action_coverage():
    audit, rows = price_check([price(SA), price(YF)])
    actions = action_check([terms("CRH"), terms(YF)])
    assert actions["status"] == "verified"
    assert m.audit_adjusted(audit, rows, actions, DATES)["status"] == "verified"
    no_issuer = action_check([terms(YF)])
    assert no_issuer["missing_coverage"] == DATES
    assert m.audit_adjusted(audit, rows, no_issuer, DATES)["status"] == "partial"


def test_exact_threshold_and_no_second_vote_for_one_provider():
    a, b, other = price(SA), price(SA, range="2Y"), price(YF)
    b["rows"][-1]["close"] = 100.015
    other["rows"][-1]["close"] = 99.99
    assert price_check([a, b])[0]["days"][DATES[-1]]["status"] == "partial"
    assert price_check([a, b, other])[0]["days"][DATES[-1]]["status"] == "conflict"
    b["rows"][-1]["close"] = 100.015001
    audit, _ = price_check([a, b, other])
    assert audit["days"][DATES[-1]]["excluded_families"] == [SA]
    assert audit["disputed_adjustments"] == [0, 1]


def test_archive_excerpt_is_context_and_adjacent_changes_use_only_adjacent_dates():
    a, b = price(SA, evidence_kind="source_excerpt"), price(YF)
    audit, rows = price_check([a, b])
    assert audit["days"][DATES[-1]]["status"] == "observed_agreement"
    actions = action_check([terms("CRH"), terms(YF, evidence_kind="source_excerpt")])
    assert actions["status"] == "partial"
    assert m.audit_adjusted(audit, rows, actions, DATES)["status"] == "partial"
    b["rows"].pop(1)
    audit, rows = price_check([a, b])
    result = m.audit_adjusted(audit, rows, actions, DATES)["adjusted_return_comparisons"][0]
    assert result["common_sessions"] == 2 and result["prior_close_pairs"] == 0


def test_rebased_return_agreement_does_not_require_same_adjusted_anchor():
    a, b = price(SA), price(YF)
    for row in b["rows"]:
        row["adj_close"] = 80
    audit, rows = price_check([a, b])
    result = m.audit_adjusted(audit, rows, action_check([terms("CRH"), terms(YF)]), DATES)
    assert result["status"] == "verified" and not result["adjusted_return_comparisons"][0]["conflicts"]
    b["rows"][0]["adj_close"] = 79
    audit, rows = price_check([a, b])
    result = m.audit_adjusted(audit, rows, action_check([terms("CRH"), terms(YF)]), DATES)
    assert result["status"] == "conflict"
    assert result["adjusted_return_comparisons"][0]["conflicts"][DATES[0]]["rebased_level_bp"] > 100


def test_historical_price_dissent_is_separate_from_target_confirmation():
    a, b = price(SA), price(YF)
    b["rows"][0]["open"] = 100.02
    audit, rows = price_check([a, b])
    assert audit["days"][DATES[0]]["status"] == "conflict"
    assert audit["days"][DATES[-1]]["status"] == "verified"
    assert m.audit_adjusted(audit, rows, action_check([terms("CRH"), terms(YF)]), DATES)["status"] == "partial"


@pytest.mark.parametrize("changes", [
    {"symbol": "AAPL"}, {"venue": "XNAS"}, {"security_kind": "ADR"}, {"currency": "EUR"},
    {"basis": "total_return"}, {"session": "extended"}, {"fetched_at": "2026-12-23T20:59:00Z"},
    {"fetched_at": "2026-12-23T21:00:00"}, {"fetched_at": "2026-12-24T07:31:00Z"},
    {"family": YF}, {"url": "https://stockanalysis.com.evil.example/history"}, {"sha256": "missing"},
])
def test_invalid_market_evidence_fails_closed(changes):
    bad = {**price(SA), **changes}
    audit, rows = price_check([bad])
    assert not rows and set(audit["rejected"]) == {0}
    assert audit["days"][DATES[-1]]["status"] == "missing"


def test_invalid_numeric_duplicate_and_nonexchange_day_fail_closed():
    for mutator in (lambda rows: rows.reverse(), lambda rows: rows.append(deepcopy(rows[0])),
                    lambda rows: rows[0].update(adj_close=True), lambda rows: rows[0].update(date="2026-12-20")):
        receipt = price(SA)
        mutator(receipt["rows"])
        assert price_check([receipt])[0]["rejected"]
    with pytest.raises(ValueError, match="chronology"):
        m.audit_prices([], CRH, [DATES[0], DATES[-1]], CLOSE, OBSERVED)
    with pytest.raises(ValueError, match="evidence_window"):
        m.audit_actions([], CRH, [], CLOSE, OBSERVED)


def test_declared_and_vendor_amounts_cannot_infer_tax_policy():
    issuer = terms("CRH", [event(DATES[1], .39), event(DATES[2], .39)])
    vendor = terms(SA, [event(DATES[1], .2925, "unspecified"), event(DATES[2], .39, "unspecified")])
    independent = terms(YF, [event(DATES[1], .39), event(DATES[2], .39)])
    report = action_check([issuer, vendor, independent])
    assert report["events"][DATES[1]]["status"] == "conflict"
    assert report["events"][DATES[1]]["corroborated_cash_amounts"] == [.39]
    assert report["events"][DATES[2]]["status"] == "confirmed"
    net_proved = terms(SA, [event(DATES[1], .2925, "net", gross_cash=.39), event(DATES[2], .39)])
    assert action_check([issuer, net_proved])["events"][DATES[1]]["pairs"][0]["relationship"] == "documented_gross_net"


def test_complete_dissenting_action_coverage_and_missing_pre_event_price():
    prior = event(DATES[0], .39)
    report = action_check([terms("CRH", [prior]), terms(YF)])
    assert report["status"] == "conflict" and report["events"][DATES[0]]["omitted_by_complete_receipts"] == [1]
    audit, rows = price_check([price(SA), price(YF)])
    recorded = action_check([terms("CRH", [prior]), terms(YF, [prior])])
    status = m.audit_adjusted(audit, rows, recorded, DATES)
    assert status["first_action_needs_prior"] and status["status"] == "partial"


def test_future_action_time_and_forged_issuer_domain_are_rejected():
    future = terms("CRH", [event(DATES[-1], .39, published_at="2026-12-24T08:00:00Z")])
    alias = terms("CRH", url="https://finance.yahoo.com/quote/CRH/history/")
    assert set(action_check([future, alias])["rejected"]) == {0, 1}
