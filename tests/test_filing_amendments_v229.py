from hashlib import sha256

from lxml import html
import pytest

from scripts import filing_amendments_v229 as review


def test_exact_amendment_metadata_and_cutoff():
    accession = "0000002488-26-000021"
    rows = dict(accessionNumber=[accession], reportDate=["2025-12-27"], filingDate=["2026-02-04"],
                form=["10-K/A"], primaryDocument=["amd-20251227.htm"], acceptanceDateTime=["2026-02-04T20:06:57Z"])
    args = (rows, "0000002488", "10-K/A", accession, "2025-12-27")
    cutoff = review.sec._time("2026-02-04T20:06:57Z")
    receipt = review.identity(*args, cutoff)
    assert receipt["url"].endswith("/2488/000000248826000021/amd-20251227.htm")
    with pytest.raises(ValueError, match="acceptance"):
        review.identity(*args, review.sec._time("2026-02-04T20:06:56.999Z"))
    with pytest.raises(ValueError, match="fiscal period"):
        review.identity(*args[:-1], "2025-12-26", cutoff)
    with pytest.raises(ValueError, match="accession"):
        review.identity(*args[:-2], "0000002488-26-000022", args[-1], cutoff)


def test_supported_scopes_require_specific_primary_text():
    amd = html.fromstring("""<html><body>
    <p>Amendment filed solely for the purpose of correcting inadvertently transposed MD&amp;A percentages:
    15% increase in unit shipments and 31% increase in average selling price.</p>
    <p>This Amendment does not amend, update or change any other items or disclosures in the Original Filing.</p>
    </body></html>""")
    updated = review.amendment_scope(amd, "AMD")
    assert updated["scope"] == "management_discussion" and updated["replaces_statement_facts"] is False
    assert updated["correction"]["average_selling_price_change"] == 0.31
    tesla = html.fromstring("""<html><body>This amendment is being filed solely to: amend Part III, Items 10, 11, 12, 13 and 14,
    and file new certifications of our principal executive officer. This Amendment does not otherwise change or update any of the disclosures.
    TESLA, INC. AMENDMENT NO. 1.</body></html>""")
    assert review.amendment_scope(tesla, "TSLA")["scope"] == "part_iii_and_certifications"
    with pytest.raises(ValueError, match="limited Tesla"):
        review.amendment_scope(amd, "TSLA")


def test_body_cik_and_fiscal_period_cannot_migrate_between_issuers():
    document = html.fromstring('''<html><body><ix:n name="dei:EntityCentralIndexKey">0000002488</ix:n>
    <ix:n name="dei:DocumentType">10-K/A</ix:n><ix:n name="dei:DocumentPeriodEndDate">December 27, 2025</ix:n>
    <ix:n name="dei:TradingSymbol">AMD</ix:n></body></html>''')
    record = dict(cik="0000002488", form="10-K/A", report_date="2025-12-27")
    review.signed_period(document, record, "AMD")
    with pytest.raises(ValueError, match="cover"):
        review.signed_period(document, dict(record, cik="0001318605"), "TSLA")


def test_receipt_hash_and_url_are_both_required(tmp_path):
    path = tmp_path / "filing.htm"
    path.write_bytes(b"original")
    url = "https://www.sec.gov/Archives/example"
    manifest = {path.name: dict(url=url, sha256=sha256(path.read_bytes()).hexdigest(), collected="2026-12-24T00:00:00Z")}
    assert review.load_receipt(tmp_path, path.name, url, manifest)[0] == b"original"
    with pytest.raises(ValueError, match="receipt mismatch"):
        review.load_receipt(tmp_path, path.name, url + "/different", manifest)
    path.write_bytes(b"altered")
    with pytest.raises(ValueError, match="receipt mismatch"):
        review.load_receipt(tmp_path, path.name, url, manifest)


def test_predecessor_is_not_the_current_ticker_mapping():
    former = dict(cik="0000034088", name="EXXON MOBIL CORP", stateOfIncorporation="NJ", tickers=[],
                  filings=dict(recent={"form": ["10-K"]}))
    assert review.predecessor_rows(former) == {"form": ["10-K"]}
    with pytest.raises(ValueError, match="Predecessor"):
        review.predecessor_rows(dict(former, cik="0002115436"))
    with pytest.raises(ValueError, match="Predecessor"):
        review.predecessor_rows(dict(former, tickers=["XOM"]))


@pytest.mark.parametrize("breakage", ["duplicate", "cik", "status"])
def test_frozen_panel_identity_and_tool_readiness_is_verified(breakage):
    cut = "2026-12-23T21:00:00Z"
    rows = [dict(symbol=symbol, cik=review.AMENDMENTS.get(symbol, ("123",))[0], as_of=cut,
                 requests={key: dict(usable=False) for key in review.GROUPS}) for symbol in review.SYMBOLS]
    frozen = dict(rows=rows, symbols=50)
    assert len(review.frozen_annual(frozen, review.sec._time(cut))) == 50
    if breakage == "duplicate":
        rows.append(rows[0])
    elif breakage == "cik":
        next(row for row in rows if row["symbol"] == "AMD")["cik"] = "123"
    else:
        rows[0]["requests"][next(iter(review.GROUPS))]["usable"] = "yes"
    with pytest.raises(ValueError, match="Frozen annual coverage"):
        review.frozen_annual(frozen, review.sec._time(cut))
