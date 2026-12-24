"""Offline v23 annual supplement invariants, using synthetic filings."""
from hashlib import sha256

import pytest

from scripts import v23_annual as a


REPORT = dict(cik="0000000001", form="10-K", accession="0000000001-26-000001", filed="2026-02-01",
              published_at="2026-02-01T18:00:00Z", url="https://example.invalid/f", report_date="2025-12-31")
START = "2025-01-01"
XML = """<html>
<context id="c"><identifier>1</identifier><instant>2025-12-31</instant></context>
<context id="d"><identifier>1</identifier><startDate>2025-01-01</startDate><endDate>2025-12-31</endDate>
<segment><explicitMember dimension="us-gaap:StatementClassOfStockAxis">us-gaap:CommonClassAMember</explicitMember></segment>
</context>
<unit id="u"><measure>iso4217:USD</measure></unit>
<unit id="p"><divide><measure>iso4217:USD</measure><measure>xbrli:shares</measure></divide></unit>
<nonFraction name="us-gaap:Cash" contextRef="c" scale="3" unitRef="u">50</nonFraction>
<nonFraction name="us-gaap:EarningsPerShareDiluted" contextRef="d" unitRef="p">1.75</nonFraction>
</html>"""


def fake(values):
    def get(tag, flow=False, scope=None):
        result = a.sec._evidence(REPORT, tag, START if flow else None, values[tag], "SEC inline XBRL")
        if scope:
            result["dimensions"] = dict([scope])
        return result
    return get


def test_identity_and_fiscal_scope():
    find = a.extra_facts(XML.encode(), REPORT, START, {})
    assert find("Cash")["value"] == 50000
    assert find("EarningsPerShareDiluted", True, a.CLASS_A)["value"] == 1.75
    with pytest.raises(ValueError, match="Missing exact"):
        find("EarningsPerShareDiluted", True)
    with pytest.raises(ValueError, match="Missing exact"):
        find("Cash", True)


@pytest.mark.parametrize(("old", "new"), [
    ("iso4217:USD", "iso4217:EUR"), ("<identifier>1", "<identifier>2"),
    ("2025-12-31", "2024-12-31"), ("scale=\"3\"", "scale=\"500\""),
    ("<instant>", "<scenario/><instant>"), ("50</nonFraction>", "nan</nonFraction>"),
    ("</html>", '<nonFraction name="us-gaap:Cash" contextRef="c" unitRef="u">1</nonFraction></html>'),
])
def test_fail_closed(old, new):
    with pytest.raises(ValueError):
        a.extra_facts(XML.replace(old, new).encode(), REPORT, START, {})("Cash")


def test_peer_conflict_uses_only_same_accession():
    other = dict(accn="different", form=REPORT["form"], end=REPORT["report_date"], filed=REPORT["filed"], val=9)
    peers = {"Cash": {"units": {"USD": [other]}}}
    result = a.extra_facts(XML.encode(), REPORT, START, peers)
    assert result("Cash")["value"] == 50000
    other["accn"] = REPORT["accession"]
    with pytest.raises(ValueError, match="CompanyFacts conflict"):
        result("Cash")


def test_bank_scope_is_not_generic_debt_or_free_cash_flow():
    tags = {"Revenues": 13, "InterestIncomeExpenseNet": 8, "NoninterestIncome": 5,
            "CashAndDueFromBanks": 40, "InterestBearingDepositsInBanks": 2, a.RESTRICTED: 42,
            "OtherShortTermBorrowings": 8, "LongTermDebt": 10, "CommercialPaper": 3}
    fields, scoped, checks = a.expanded("BAC", REPORT, START, {}, fake(tags))
    assert scoped["bank_borrowings"]["value"] == 18
    assert scoped["cash_including_restricted"]["value"] == 42
    assert not fields and len(checks) == 4
    bs = a.summarize(fields, scoped)["get_balance_sheet"]
    assert bs["has_evidence"] and not bs["comparable"]
    tags["Revenues"] = 14
    with pytest.raises(ValueError, match="net bank revenue"):
        a.expanded("BAC", REPORT, START, {}, fake(tags))
    tags["Revenues"], tags[a.RESTRICTED] = 13, 99
    with pytest.raises(ValueError, match="cash and deposits"):
        a.expanded("BAC", REPORT, START, {}, fake(tags))


def test_face_is_not_added_to_carrying_amount():
    values = {a.CARRY: 100, a.DISCOUNT: -5, "CommercialPaper": 0,
              "LongTermDebt": 100, "LongTermDebtCurrent": 10, "LongTermDebtNoncurrent": 85}
    fields, _, _ = a.expanded("GOOGL", REPORT, START, {}, fake(values))
    assert fields["debt"]["value"] == 95
    values[a.DISCOUNT] = 5
    with pytest.raises(ValueError, match="signed debt discount"):
        a.expanded("GOOGL", REPORT, START, {}, fake(values))


def test_inconsistent_revenue_or_negative_debt_blocks():
    values = {"RevenueFromContractWithCustomerExcludingAssessedTax": 11, "OtherIncome": 5, "Revenues": 15}
    with pytest.raises(ValueError, match="total revenue"):
        a.expanded("WMT", REPORT, START, {}, fake(values))
    with pytest.raises(ValueError, match="Negative"):
        a.expanded("CTSH", REPORT, START, {}, fake({"ShortTermBorrowings": -2, "LongTermDebtNoncurrent": 20}))


def test_archive_integrity(tmp_path):
    (tmp_path / "SHA256SUMS").write_bytes(b"unreviewed")
    with pytest.raises(ValueError, match="Unreviewed"):
        a.study(tmp_path)
    (tmp_path / "input").write_bytes(b"replacement")
    with pytest.raises(ValueError, match="mismatch"):
        a.checked(tmp_path, {"input": sha256(b"original").hexdigest()}, "input")


def test_not_a_general_adapter():
    with pytest.raises(ValueError, match="Unreviewed"):
        a.expanded("OTHER", REPORT, START, {}, fake({}))
    with pytest.raises(ValueError, match="Unreviewed"):
        a.expanded("BAC", dict(REPORT, form="10-Q"), START, {}, fake({}))
