"""Synthetic SEC evidence only. No network, registered company or personal data."""
import json

import pytest

from tradingagents.dataflows import dq_sec as sec

CUT = "2025-08-05T18:00:00Z"
CIK = "0000000123"
A, B = "0000000123-25-000002", "0000000123-25-000001"
CURRENT = dict(form="10-Q", accessionNumber=A, filingDate="2025-08-05", reportDate="2025-06-30",
               acceptanceDateTime=CUT, primaryDocument="sample.htm", items="")
PRIOR = dict(form="10-Q", accessionNumber=B, filingDate="2025-05-02", reportDate="2025-03-31",
             acceptanceDateTime="2025-05-02T12:00:00Z", primaryDocument="old.htm", items="")
CFO = "NetCashProvidedByUsedInOperatingActivities"
PPE = "PaymentsToAcquirePropertyPlantAndEquipment"
EPS = "EarningsPerShareDiluted"


def submissions():
    return dict(cik=CIK, tickers=["SYN"], filings=dict(recent={
        k: [CURRENT[k], PRIOR[k]] for k in CURRENT}))


def report(target=CURRENT):
    return dict(cik=CIK, form="10-Q", accession=target["accessionNumber"],
                filed=target["filingDate"], report_date=target["reportDate"],
                published_at=target["acceptanceDateTime"], url="https://www.sec.gov/")


def inputs():
    f = {}

    def add(tag, value, start=None, filing=CURRENT, unit="USD"):
        row = dict(accn=filing["accessionNumber"], form="10-Q", end=filing["reportDate"],
                   filed=filing["filingDate"], val=value)
        if start:
            row["start"] = start
        f.setdefault(tag, {"units": {}})["units"].setdefault(unit, []).append(row)

    for tag, value in [(sec._CASH, 500), ("LongTermDebtNoncurrent", 90),
                       ("LongTermDebtCurrent", 10), ("LongTermDebt", 100), ("CommercialPaper", 6)]:
        add(tag, value)
    for tag, now, before in [(CFO, 150, 80), (PPE, 27, 7), ("NetIncomeLoss", 48, 20)]:
        add(tag, now, "2025-01-01")
        add(tag, before, "2025-01-01", PRIOR)
    add("Revenues", 1000, "2025-04-01")
    add(EPS, 5., "2025-01-01", unit="USD/shares")
    add(EPS, 2., "2025-01-01", PRIOR, "USD/shares")
    return f


@pytest.fixture
def archive(tmp_path, monkeypatch):
    monkeypatch.setattr(sec.requests, "get", lambda *a, **kw: pytest.fail("Offline request attempted"))
    p = tmp_path / "raw"
    p.mkdir()
    (p / "SYN-submissions.json").write_text(json.dumps(submissions()))

    def run(facts, cutoff=CUT):
        (p / "SYN-companyfacts.json").write_text(json.dumps(dict(cik=123, facts={"us-gaap": facts})))
        return sec.collect("SYN", cutoff, archive=tmp_path, cik=123)
    return run


def test_cumulative_derivation_debt_and_nonadditive_eps(archive):
    packet = archive(inputs())
    assert packet["status"] == "partial"
    f = packet["fields"]
    assert f["eps"]["value"] is None
    assert [f[k]["value"] for k in ("operating_cash_flow", "capex", "fcf", "debt")] == [70, 20, 50, 106]
    assert f["revenue"]["value"] == 1000 and f["net_income"]["value"] == 28
    assert f["fcf"]["period_start"] == "2025-04-01"
    assert [v["accession"] for v in f["fcf"]["sources"]] == [A, B, A, B]
    assert f["debt"]["period_start"] is None


@pytest.mark.parametrize("broken", ["currency", "period", "filing", "accession", "nonfinite", "wrong_form"])
def test_no_mixed_basis_or_wrong_metadata(archive, broken):
    facts = inputs()
    units = facts[PPE]["units"]
    if broken == "currency":
        units["EUR"] = units.pop("USD")
    else:
        units["USD"][1].update({"period": dict(start="2025-01-02"), "filing": dict(filed="2025-05-01"),
                                "accession": dict(accn=A), "nonfinite": dict(val=float("nan")),
                                "wrong_form": dict(form="8-K")}[broken])
    f = archive(facts)["fields"]
    assert f["capex"]["value"] is None and f["fcf"]["value"] is None


def test_combined_purchase_separated(archive):
    facts = inputs()
    facts["PaymentsToAcquireProductiveAssets"] = facts.pop(PPE)
    f = archive(facts)["fields"]
    assert f["combined_capex"]["value"] == 20
    assert f["fcf"]["value"] is None and f["capex"]["value"] is None


def test_zero_debt_is_valid_and_current_rollup_not_double_counted(archive):
    facts = inputs()
    current = facts["LongTermDebtCurrent"]["units"]["USD"][0]
    facts["DebtCurrent"] = dict(units={"USD": [dict(current, val=16)]})
    assert archive(facts)["fields"]["debt"]["value"] == 106
    for tag in sec._DEBT:
        if tag in facts:
            facts[tag]["units"]["USD"][0]["val"] = 0
    assert archive(facts)["fields"]["debt"]["value"] == 0


def test_as_of_uses_exact_acceptance_instant(archive):
    out = archive(inputs(), "2025-08-05T13:59:59-04:00")
    assert out["filing"]["accession"] == B
    assert archive(inputs(), "2025-08-05T14:00:00-04:00")["filing"]["accession"] == A
    assert archive(inputs(), "2025-03-01T00:00:00Z")["status"] == "blocked"
    assert archive(inputs(), "2026-01-01T00:00:00Z")["stale"]
    with pytest.raises(ValueError):
        archive(inputs(), "2025-08-05")


def test_conflicts_withhold_derived_values(archive):
    f = inputs()
    f["LongTermDebt"]["units"]["USD"][0]["val"] = 120
    r = archive(f)
    assert r["status"] == "conflict" and r["fields"]["debt"]["value"] is None
    f = inputs()
    rows = f[PPE]["units"]["USD"]
    rows.append(dict(rows[0], val=999))
    assert archive(f)["status"] == "conflict"


def xml(amount="150", dimension="", measure="iso4217:USD"):
    return f"""<html xmlns:x="uri" xmlns:ix="inline"><x:context id="v"><x:entity>
      <x:identifier>{CIK}</x:identifier>{dimension}</x:entity><x:period>
      <x:startDate>2025-01-01</x:startDate><x:endDate>2025-06-30</x:endDate></x:period></x:context>
      <x:unit id="u"><x:measure>{measure}</x:measure></x:unit>
      <ix:nonFraction name="us-gaap:{CFO}" contextRef="v" unitRef="u"
      scale="6" decimals="-6">{amount}</ix:nonFraction></html>""".encode()


def test_inline_excludes_dimensioned_wrong_units_and_wrong_date():
    assert not sec._inline(xml(dimension="<x:segment/>"), report())
    assert not sec._inline(xml(measure="iso4217:EUR"), report())
    assert not sec._inline(xml(), report(PRIOR))
    assert sec._inline(xml(), report()) == {(CFO, "2025-01-01"): 150_000_000}


def test_inline_fallback_and_conflict(archive, tmp_path):
    raw = tmp_path / "raw"
    (raw / f"SYN-{A}.htm").write_bytes(xml())
    assert archive(inputs())["status"] == "conflict"
    r = archive({})
    assert r["status"] == "partial" and r["filing"]["accession"] == A
    assert any("CompanyFacts unavailable" in x for x in r["issues"])
    (raw / f"SYN-{B}.htm").write_bytes(xml("70").replace(b"2025-06-30", b"2025-03-31"))
    op = archive({})["fields"]["operating_cash_flow"]
    assert op["value"] == 80_000_000 and all(x["source"] == "SEC inline XBRL" for x in op["sources"])


def test_fail_closed_on_bad_manifest_or_identity(archive, tmp_path):
    p = tmp_path / "raw/SYN-submissions.json"
    p.write_text(json.dumps(dict(submissions(), tickers=["OTHER"])))
    assert archive(inputs())["status"] == "conflict"
    (tmp_path / "manifest.json").write_text('{"files":{}}')
    assert "hash mismatch" in archive(inputs())["issues"][0]


def test_no_undeclared_network_user_agent_or_untrusted_symbol():
    with pytest.raises(ValueError):
        sec.collect("NVDA", CUT)
    with pytest.raises(ValueError):
        sec.collect("../x", CUT, cik=123)
