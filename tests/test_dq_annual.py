from copy import deepcopy
import json

import pytest

from tradingagents.dataflows import dq_sec as sec
from tradingagents.dataflows.dq_inputs import QualityInputs


CUT = "2026-12-23T21:00:00Z"
CIK = "0001045810"
START = "2025-01-27"
END = "2026-01-25"
CURRENT = dict(form="10-K", accessionNumber="0001045810-26-000001", filingDate="2026-02-25",
               reportDate=END, acceptanceDateTime="2026-02-25T21:42:19Z", primaryDocument="nvda.htm", items="")
PRIOR = dict(CURRENT, accessionNumber="0001045810-25-000001", filingDate="2025-02-25",
             reportDate="2025-01-26", acceptanceDateTime="2025-02-25T21:42:19Z")
QUARTER = dict(CURRENT, form="10-Q", accessionNumber="0001045810-26-000002", filingDate="2026-08-26",
               reportDate="2026-07-26", acceptanceDateTime="2026-08-26T21:42:19Z")


@pytest.fixture
def archive(tmp_path, monkeypatch):
    monkeypatch.setattr(sec.requests, "get", lambda *args, **kwargs: pytest.fail("Offline request attempted"))
    raw = tmp_path / "raw"
    raw.mkdir()

    def run(broken=None, cutoff=CUT, records=(QUARTER, CURRENT, PRIOR)):
        recent = {key: [record[key] for record in records] for key in CURRENT}
        submissions = dict(cik=CIK, tickers=["NVDA"], filings=dict(recent=recent))
        (raw / "NVDA-submissions.json").write_text(json.dumps(submissions))
        available = [(sec._CASH, 103, None), ("DebtCurrent", 13, None), ("LongTermDebtNoncurrent", 42, None),
                     ("Revenues", 612, START), ("NetIncomeLoss", 26, START),
                     ("EarningsPerShareDiluted", 2.5, START), (sec._FLOWS["operating_cash_flow"][0], 190, START),
                     (sec._FLOWS["capex"][0], 73, START)]
        facts = {}
        for tag, val, start in available:
            unit = "USD/shares" if tag == "EarningsPerShareDiluted" else "USD"
            row = dict(accn=CURRENT["accessionNumber"], form=CURRENT["form"], end=END,
                       filed=CURRENT["filingDate"], val=val)
            if start:
                row["start"] = start
            if tag == "NetIncomeLoss":
                row.update({"duration": {"start": "2025-04-26"}, "accession": {"accn": QUARTER["accessionNumber"]},
                            "form": {"form": "10-Q"}, "period_end": {"end": "2026-01-24"}}.get(broken, {}))
                if broken == "currency":
                    unit = "EUR"
            facts[tag] = dict(units={unit: [row]})
        (raw / "NVDA-companyfacts.json").write_text(json.dumps(dict(cik=CIK, facts={"us-gaap": facts})))
        return sec.collect("NVDA", cutoff, archive=tmp_path, period="annual")

    return run


def adapter(packet):
    graph = QualityInputs.__new__(QualityInputs)
    graph.symbol = "NVDA"
    graph.day = "2026-12-23"
    graph.fields = {"cash": {"value": 321}, "operating_cash_flow": {"value": 99}, "revenue": {"value": 777}}
    graph.annual_issue = None
    graph.annual_fields = sec.annual_fields(packet, graph.symbol, CIK, sec._time(CUT)) if packet else {}
    return graph


def test_annual_tool_requests_keep_the_quarter_and_legacy_receipts(archive):
    packet = archive()
    assert packet["period_start"] == START and packet["period_end"] == END
    assert packet["filing"]["accession"] == CURRENT["accessionNumber"]
    graph, legacy = adapter(packet), adapter(None)
    for name, key, value in [("get_balance_sheet", "cash", 103), ("get_cashflow", "fcf", 117),
                             ("get_income_statement", "eps", 2.5)]:
        arguments = ("NVDA", "annual", "2026-12-23")
        response = json.loads(graph.tool(name, *arguments))
        assert response["period"] == "annual" and response["facts"][key]["value"] == value
        assert response["facts"][key]["sources"][0]["form"] == "10-K"
        assert legacy.tool(name, *arguments) == "Unavailable: quarterly only"
        quarterly = ("NVDA", "quarterly", "2026-12-23")
        assert graph.tool(name, *quarterly) == legacy.tool(name, *quarterly)
        assert graph.tool(name, "NVDA", "annual", "2026-12-22").startswith("Unavailable")
        assert graph.tool(name, "AAPL", "annual", "2026-12-23").startswith("Unavailable")


@pytest.mark.parametrize("broken", ["duration", "accession", "form", "period_end", "currency"])
def test_partial_or_mixed_fiscal_period_is_blocked(archive, broken):
    packet = archive(broken)
    assert packet["status"] == "blocked"
    assert all(field["value"] is None for field in packet["fields"].values())


def test_fiscal_acceptance_is_exact_and_requires_unambiguous_snapshot(archive):
    assert archive(cutoff=CURRENT["acceptanceDateTime"])["fields"]["eps"]["value"] == 2.5
    assert archive(cutoff="2026-02-25T21:42:18.999Z")["status"] == "blocked"
    amended = dict(CURRENT, form="10-K/A", accessionNumber="0001045810-26-000005")
    assert archive(records=(amended, CURRENT, PRIOR))["status"] == "conflict"
    undated = dict(CURRENT, acceptanceDateTime="")
    assert archive(records=(undated, PRIOR))["status"] == "conflict"
    old = archive(cutoff="2027-06-01T21:00:00Z")
    assert old["stale"] and "ended more than" in old["issues"][-1]
    with pytest.raises(ValueError, match="stale"):
        sec.annual_fields(old, "NVDA", CIK, sec._time(old["as_of"]))


@pytest.mark.parametrize("change", [
    lambda packet: packet.update(symbol="OTHER"),
    lambda packet: packet.update(cik="0009999999"),
    lambda packet: packet.update(period_start="2025-01-01"),
    lambda packet: packet.update(as_of="2026-12-23T21:00:00.001Z"),
    lambda packet: packet["filing"].update(published_at="2026-12-23T21:00:00.001Z"),
    lambda packet: packet["fields"]["eps"].update(basis="estimated"),
    lambda packet: packet["fields"]["eps"].update(value=99),
    lambda packet: packet["fields"]["eps"].update(sources=[]),
    lambda packet: packet["fields"]["eps"].update(unit="EUR/shares"),
    lambda packet: packet["fields"]["eps"]["sources"][0].update(accession=PRIOR["accessionNumber"]),
    lambda packet: packet["fields"]["fcf"].update(value=50),
    lambda packet: packet["fields"]["debt"]["sources"].append(deepcopy(packet["fields"]["debt"]["sources"][0])),
])
def test_frozen_adapter_rejects_invalid_annual_provenance(archive, change):
    packet = archive()
    change(packet)
    with pytest.raises(ValueError):
        adapter(packet)


@pytest.mark.parametrize("cik", [sec._AMZN, sec._QCOM])
def test_reviewed_debt_withholds_when_bridge_components_are_missing(cik):
    report = dict(cik=cik, accession=sec._REVIEWED_DEBT_ACCESSIONS[cik])
    current = {("LongTermDebt", None): dict(value=100, source="SEC CompanyFacts", **report)}
    with pytest.raises(sec._Conflict, match="Missing term-debt"):
        sec._debt(current, report)


@pytest.mark.parametrize("cik,standard,footnotes,expected,bad", [
    (sec._AMZN, {"LongTermDebtNoncurrent": 90, "LongTermDebtCurrent": 10, "ShortTermBorrowings": 5,
                "LongTermDebt": 102}, {sec._CARRYING: 90, sec._DISCOUNT: 2}, 105, sec._DISCOUNT),
    (sec._QCOM, {"LongTermDebtNoncurrent": 90, "LongTermDebtCurrent": 10, "DebtCurrent": 15,
                "LongTermDebt": 90}, {sec._TERM_DEBT: 100, sec._FACE: 104, sec._COSTS: 1,
                                      sec._HEDGE: 3, sec._PAPER: 5}, 105, sec._PAPER),
])
def test_debt_bridges_keep_gross_amounts_only_as_diagnostics(cik, standard, footnotes, expected, bad):
    report = dict(cik=cik, accession=sec._REVIEWED_DEBT_ACCESSIONS[cik], report_date=END,
                  url="https://www.sec.gov/test.htm", published_at=CUT)
    entries = {(tag, None): sec._evidence(report, tag, None, amount, "SEC inline XBRL")
               for tag, amount in (standard | footnotes).items()}
    field = sec._debt(entries, report)
    assert field["value"] == expected
    assert {part["tag"] for part in field["sources"]} == (set(standard) - {"LongTermDebt", "LongTermDebtCurrent"}
                                                        if cik == sec._QCOM else set(standard) - {"LongTermDebt"})
    assert {part["tag"] for part in field["diagnostics"]["components"]} == set(standard | footnotes)
    entries[(bad, None)]["value"] += 1
    with pytest.raises(sec._Conflict, match="do not reconcile"):
        sec._debt(entries, report)


@pytest.mark.parametrize("cik,tag", [(sec._AMZN, sec._DISCOUNT), (sec._QCOM, sec._PAPER)])
def test_debt_note_admits_only_the_exact_dimension(cik, tag):
    axis, member = sec._DEBT_NOTES[cik][tag]
    filing = dict(cik=cik, report_date=END)
    template = '''<html xmlns:x="uri" xmlns:ix="inline">
      <x:context id="v"><x:entity><x:identifier>{cik}</x:identifier>
        <x:segment><x:explicitMember dimension="{axis}">{member}</x:explicitMember></x:segment>
      </x:entity><x:period><x:instant>{end}</x:instant></x:period></x:context>
      <x:unit id="u"><x:measure>iso4217:USD</x:measure></x:unit>
      <ix:nonFraction name="{tag}" contextRef="v" unitRef="u" decimals="0">35</ix:nonFraction></html>'''
    xml = template.format(cik=cik, axis=axis, member=member, end=END, tag=tag).encode()
    assert sec._inline(xml, filing) == {(tag, None): 35}
    assert sec._inline(xml.replace(member.encode(), b"us-gaap:OtherMember"), filing) == {}
