"""Reconcile the frozen 22.9.5 annual gaps offline. No writes to existing evidence.

Only the reviewed archive is eligible. Sector and issuer-specific metrics are
scoped views, never substitutes for the legacy graph's strict field names.
"""
import argparse
from datetime import date
from decimal import Decimal
from hashlib import sha256
import json
from pathlib import Path
import re
from xml.etree import ElementTree as ET

from lxml import html

from scripts import filing_amendments_v229 as previous
from tradingagents.dataflows import dq_sec as sec
from tradingagents.dataflows.dq_inputs import GROUPS, annual_statement

MANIFEST = "132a3c6d3ccc4711d1209746a7773729173f9e5eff904b0e7f4ec8d3a7fced16"
CUTOFF = "2026-12-23T21:00:00+00:00"
RESTRICTED = "CashCashEquivalentsRestrictedCashAndRestrictedCashEquivalents"
LEASE = "LongTermDebtAndCapitalLeaseObligationsIncludingCurrentMaturities"
CLASS_A = ("us-gaap:StatementClassOfStockAxis", "us-gaap:CommonClassAMember")
SEGMENT = "srt:ProductOrServiceAxis"
DISCOUNT = "DebtInstrumentUnamortizedDiscountPremiumAndDebtIssuanceCostsNet"
CARRY = "DebtInstrumentCarryingAmount"
REVIEWED = frozenset("AVGO BAC CAT CTSH CVX GE GOOGL GS IBM JPM KO MA MCD NFLX ORCL PG SBUX V WMT XOM".split())
PRODUCTS = ("cat:MachineryPowerEnergyMember", "cat:FinancialProductsMember")


def require(condition, reason):
    if not condition:
        raise ValueError(reason)


def manifest(root):
    data = (root / "SHA256SUMS").read_bytes()
    require(sha256(data).hexdigest() == MANIFEST, "Unreviewed snapshot")
    return {name: digest for digest, name in (line.split("  ", 1) for line in data.decode().splitlines())}


def checked(root, hashes, name):
    data = (root / name).read_bytes()
    require(sha256(data).hexdigest() == hashes[name], "Archive mismatch " + name)
    return data


def extra_facts(blob, report, start, company):
    """Index only the reviewed context, entity, unit and exact fiscal span."""
    require(b"<!ENTITY" not in blob.upper(), "Unexpected XML entity")
    root = ET.fromstring(blob)
    contexts, units, facts = {}, {}, {}
    for ctx in root.findall(".//{*}context"):
        if (ctx.findtext(".//{*}identifier", "").zfill(10) != report["cik"]
                or ctx.find(".//{*}scenario") is not None):
            continue
        segment = ctx.find(".//{*}segment")
        scope = None
        if segment is not None:
            members = segment.findall("./{*}explicitMember")
            if len(members) != 1 or len(segment) != 1:
                continue
            scope = (members[0].get("dimension"), members[0].text)
        if ctx.findtext(".//{*}instant") == report["report_date"]:
            contexts[ctx.get("id")] = None, scope
        elif ctx.findtext(".//{*}startDate") == start and ctx.findtext(".//{*}endDate") == report["report_date"]:
            contexts[ctx.get("id")] = start, scope
    for unit in root.findall(".//{*}unit"):
        measures = [x.text for x in unit.findall(".//{*}measure")]
        if measures == ["iso4217:USD"]:
            units[unit.get("id")] = "USD"
        if measures == ["iso4217:USD", "xbrli:shares"] and unit.find(".//{*}divide") is not None:
            units[unit.get("id")] = "USD/shares"
    for e in root.findall(".//{*}nonFraction"):
        ref = e.get("contextRef")
        if ref in contexts:
            period, scope = contexts[ref]
            facts.setdefault((e.get("name", "").removeprefix("us-gaap:"), period, scope), []).append(e)

    def find(tag, flow=False, scope=None):
        period = start if flow else None
        unit = "USD/shares" if tag == "EarningsPerShareDiluted" else "USD"
        matches = facts.get((tag, period, scope), [])
        require(matches, "Missing exact annual context for " + tag)
        values = set()
        for item in matches:
            require(units.get(item.get("unitRef")) == unit, "Wrong units for " + tag)
            text = "".join(item.itertext()).replace(",", "").strip()
            fmt = item.get("format", "").split(":")[-1]
            if fmt in ("fixed-zero", "zerodash"):
                text = "0"
            else:
                require(fmt in ("", "num-dot-decimal", "numdotdecimal"), "Unknown format")
            require(re.fullmatch(r"\d+(?:\.\d+)?", text) and item.get("sign") in (None, "-"), "Invalid amount")
            scale = int(item.get("scale", 0))
            require(abs(scale) <= 15, "Unexpected scale")
            values.add(Decimal(text).scaleb(scale) * (-1 if item.get("sign") else 1))
        require(len(values) == 1, "Inconsistent inline amounts for " + tag)
        value = values.pop()
        peers = [] if scope else [row for row in company.get(tag, {}).get("units", {}).get(unit, [])
                                   if row.get("accn") == report["accession"] and row.get("form") == "10-K"
                                   and row.get("filed") == report["filed"] and row.get("start") == period
                                   and row["end"] == report["report_date"]]
        require(all(value == Decimal(str(row["val"])) for row in peers), "CompanyFacts conflict for " + tag)
        src = "SEC CompanyFacts + inline XBRL" if peers else "SEC inline XBRL"
        result = sec._evidence(report, tag, period, int(value) if value == int(value) else float(value), src)
        result.update(context=matches[0].get("contextRef"), fact_id=matches[0].get("id"), unit=unit)
        if scope:
            result["dimensions"] = dict([scope])
        return result
    return find


def amount(*parts):
    return sum(x["value"] for x in parts)


def same(a, b, check):
    require(a == b, "Unreconciled " + check)


def expanded(symbol, report, start, current, fact):
    """Return comparable facts and section-specific alternatives separately."""
    fields, scoped, checks = {}, {}, []
    require(symbol in REVIEWED and report.get("form") == "10-K", "Unreviewed statement")

    def add(key, basis, *parts, section=None, value=None):
        require(parts and all(p["period_start"] == parts[0]["period_start"] and p["unit"] == parts[0]["unit"]
                              for p in parts), "Incompatible components")
        v = value if value is not None else amount(*parts)
        if parts[0]["period_start"] is None:
            require(all(p["value"] >= 0 for p in parts), "Negative balance")
        field = sec._field(list(parts), v, basis, parts[0]["period_start"])
        if section:
            scoped[key] = dict(field, section="get_" + section)
        else:
            fields[key] = field

    for key, tags in sec._FLOWS.items():
        if key == "revenue" and symbol in (*previous.BANKS, "WMT", "CVX"):
            continue
        candidates = [current[tag, start] for tag in tags if (tag, start) in current]
        if candidates:
            require(len({x["value"] for x in candidates}) == 1, "Conflicting " + key)
            add(key, sec._ANNUAL_BASES.get(key, "reported fiscal year"), candidates[0])

    if symbol in previous.BANKS:
        net = fact("RevenuesNetOfInterestExpense" if symbol != "BAC" else "Revenues", True)
        interest, other = fact("InterestIncomeExpenseNet", True), fact("NoninterestIncome", True)
        same(amount(interest, other), amount(net), "net bank revenue")
        checks.extend([interest, other])
        add("revenue_net_of_interest", "Net interest income plus noninterest income",
            net, section="income_statement")
    if symbol in ("WMT", "CVX"):
        sales = fact("RevenueFromContractWithCustomerExcludingAssessedTax", True)
        extra = [fact("OtherIncome", True)] if symbol == "WMT" else [
            fact("cvx:EquityMethodInvestmentIncome", True), fact("cvx:NonoperatingIncome", True)]
        total = fact("Revenues", True)
        same(amount(sales, *extra), amount(total), "total revenue and other income")
        checks.extend([sales, *extra])
        if symbol == "WMT":
            add("revenue", "Total revenue including membership and other income", total)
        else:
            add("sales_and_other_operating_revenue", "Sales and other operating revenues", sales,
                section="income_statement")
            add("total_revenue_and_other_income", "Includes equity income and other income", total,
                section="income_statement")
    if symbol in ("MA", "AVGO"):
        add("consolidated_net_income", "Consolidated profit including any noncontrolling interests",
            fact("ProfitLoss", True), section="income_statement")
    if symbol == "CAT":
        profit, nci = fact("ProfitLoss", True), fact("NetIncomeLossAttributableToNoncontrollingInterest", True)
        parent = fact("NetIncomeLossAvailableToCommonStockholdersBasic", True)
        same(amount(profit) - amount(nci), amount(parent), "parent profit")
        checks.extend([profit, nci])
        add("net_income", "Consolidated profit less signed noncontrolling profit", parent)
    if symbol == "V":
        add("eps_class_a", "Diluted EPS for traded Class A only", fact("EarningsPerShareDiluted", True, CLASS_A),
            section="income_statement")
    if symbol in ("JPM", "BAC", "GE", "PG", "SBUX"):
        cash = fact(RESTRICTED)
        if symbol in ("JPM", "BAC"):
            a, b = fact("CashAndDueFromBanks"), fact("InterestBearingDepositsInBanks")
            same(amount(a, b), amount(cash), "cash and deposits")
            checks.extend([a, b])
        add("cash_including_restricted", "Balance sheet cash line. Restrictions may apply.",
            cash, section="balance_sheet")
    elif (sec._CASH, None) in current:
        add("cash", "Cash and cash equivalents as presented", current[sec._CASH, None])

    if symbol in ("JPM", "BAC", "GS"):
        if symbol == "GS":
            parts = [fact("gs:UnsecuredShortTermBorrowingsIncludingCurrentPortionOfUnsecuredLongTermBorrowings"),
                     fact("UnsecuredLongTermDebt"), fact("OtherSecuredFinancings")]
        elif symbol == "JPM":
            parts = [fact("ShortTermBorrowings"), fact(LEASE)]
        else:
            parts = [fact("OtherShortTermBorrowings"), fact("LongTermDebt")]
        basis = "Selected short and long borrowings excluding deposits and repos."
        basis += {"JPM": " Long line includes lease obligations.", "BAC": " Commercial paper not re-added.",
                  "GS": " Includes separately presented other secured financings."}[symbol]
        add("bank_borrowings", basis, *parts, section="balance_sheet")
    elif symbol in ("CTSH", "NFLX"):
        add("debt", "Short and long debt as separately presented",
            fact("ShortTermBorrowings"), fact("LongTermDebtNoncurrent"))
    elif symbol == "ORCL":
        short, long = fact("NotesPayableCurrent"), fact("LongTermNotesAndLoans")
        face, costs, total = fact(CARRY), fact(DISCOUNT), fact("DebtLongtermAndShorttermCombinedAmount")
        same(amount(short, long), amount(total), "notes and loans")
        same(amount(face) - amount(costs), amount(total), "issuance costs")
        checks.extend([face, costs, total])
        add("debt", "Current plus noncurrent notes and other borrowings", short, long)
    elif symbol == "GOOGL":
        parts = [fact("LongTermDebtCurrent"), fact("LongTermDebtNoncurrent")]
        face, costs, paper = fact(CARRY), fact(DISCOUNT), fact("CommercialPaper")
        same(amount(paper), 0, "commercial paper")
        same(amount(face), amount(fact("LongTermDebt")), "note face amount")
        same(amount(face, costs), amount(*parts), "signed debt discount")
        checks.extend([face, costs, paper])
        add("debt", "Carrying amounts after signed issuance costs", *parts)
    elif symbol == "MCD":
        face, hedge = fact(CARRY), fact("mcd:DebtInstrumentFairValueAdjustment")
        costs = fact("DeferredFinanceCostsOwnshareLendingArrangementIssuanceCostsNet")
        long = fact("LongTermDebtNoncurrent")
        same(amount(face, hedge) - amount(costs), amount(long), "long-term debt note")
        checks.extend([face, hedge, costs, fact("CommercialPaper"), fact("LongTermDebtCurrent")])
        add("long_term_debt", "Reclassified paper and maturities included. Other bank lines excluded.",
            long, section="balance_sheet")
    elif symbol in ("KO", "CVX"):
        total = fact(LEASE)
        if symbol == "KO":
            short = fact("NotesAndLoansPayable")
            parts = [fact("LongTermDebtAndCapitalLeaseObligationsCurrent"), fact("LongTermDebtAndCapitalLeaseObligations")]
            same(amount(*parts), amount(total), "lease-inclusive term debt")
            checks.extend(parts)
        else:
            short = fact("ShortTermBorrowings")
            pre, refinanced = fact("DebtCurrent"), fact("ShortTermDebtRefinancedAmount", True)
            same(amount(pre) - amount(refinanced), amount(short), "refinanced short-term debt")
            checks.extend([pre, refinanced])
        add("borrowings_including_leases", "Short term plus term debt including capital leases",
            short, total, section="balance_sheet")
    elif symbol == "CAT":
        parts = [fact("LongTermDebtAndCapitalLeaseObligationsCurrent", scope=(SEGMENT, member)) for member in PRODUCTS]
        maturity = fact("LongTermDebtMaturitiesRepaymentsOfPrincipalInNextTwelveMonths")
        same(amount(*parts), amount(maturity), "two segment current maturities")
        checks.append(maturity)
        add("reported_borrowings", "Includes both segments' current maturities, potentially including leases",
            fact("ShortTermBorrowings"), *parts, fact("LongTermDebtNoncurrent"), section="balance_sheet")
    else:
        debt = sec._debt(current, report)
        if debt:
            fields["debt"] = debt
    if "capex" in fields and "operating_cash_flow" in fields:
        op, capex = fields["operating_cash_flow"], fields["capex"]
        require(capex["value"] >= 0, "Negative capex")
        if symbol not in previous.BANKS:
            add("fcf", sec._ANNUAL_BASES["fcf"], *op["sources"], *capex["sources"], value=op["value"] - capex["value"])
    return fields, scoped, checks


def summarize(fields, scoped):
    requests = {}
    for key in GROUPS:
        response = annual_statement(key, fields)
        extended = sorted(k for k, v in scoped.items() if v["section"] == key)
        req = {"get_balance_sheet": ("cash", "debt"),
               "get_cashflow": ("operating_cash_flow",),
               "get_income_statement": ("revenue", "net_income", "eps")}[key]
        missing = [field for field in req if field not in fields]
        requests[key] = dict(available=sorted(response["facts"]), scoped=extended,
                             missing=response["missing"], missing_core=missing,
                             comparable=not missing, has_evidence=bool(response["facts"] or extended))
    return requests


def review(root, hashes, symbol, cik, bank, cutoff):
    base = root / "evidence/sec"
    reader = sec._Reader(symbol, base, None)
    raw = f"evidence/sec/raw/{symbol}-"
    submission = json.loads(checked(root, hashes, raw + "submissions.json"))
    if symbol == "XOM":
        raise ValueError("Successor lacks two 10-K periods under the same CIK. No predecessor inheritance.")
    if symbol in previous.BANKS:
        report, prior = bank["original"], bank["prior_filing"]
        eligible = sec._eligible_filings(submission, symbol, cik, cutoff, annual=True)
        require(eligible == [report], "Unreviewed bank period")
        for receipt in bank["archived_sources"]:
            checked(root, hashes, "evidence/supplement/" + receipt["file"])
    else:
        report, prior = sec._annual_filings(submission, symbol, cik, cutoff)
    start, end = sec._fiscal_year(report, prior, cik, cutoff)
    age = (cutoff.astimezone(sec._NY).date() - date.fromisoformat(end)).days
    require(0 <= age <= sec._ANNUAL_AGE_LIMIT, "Stale annual data")
    blob = checked(root, hashes, raw + report["accession"] + ".htm")
    previous.signed_period(html.fromstring(blob), report, symbol)
    checked(root, hashes, raw + "companyfacts.json")
    issues = []
    company = sec._company_facts(reader, cik, issues)
    current = sec._load(reader, report, company, issues)
    require(not issues, ", ".join(issues))
    fields, scoped, checks = expanded(symbol, report, start, current, extra_facts(blob, report, start, company))
    requests = summarize(fields, scoped)
    return dict(issuer=symbol, filing=report, prior_filing=prior, start=start, end=end,
                evidence=[{"file": symbol + "-submissions.json", "sha256": hashes[raw + "submissions.json"]},
                          *reader.inputs, *(bank or {}).get("archived_sources", [])],
                checks=checks, fields=fields, scoped_fields=scoped, requests=requests,
                comparable_core=all(r["comparable"] for r in requests.values()),
                three_sections=all(r["has_evidence"] for r in requests.values()),
                absent=[k for k in sec._REQUIRED if k not in fields])


def study(root):
    hashes = manifest(root)
    frozen = json.loads(checked(root, hashes, "results/annual50/annual-coverage.json"))
    prior = json.loads(checked(root, hashes, "results/amendments/supplement-final.json"))
    cutoff = sec._time(CUTOFF)
    require(sec._time(prior["cutoff"]) == cutoff, "Supplement cutoff")
    old = previous.frozen_annual(frozen, cutoff)
    ready = {s for s, r in old.items() if all(r["requests"][k]["usable"] for k in GROUPS)}
    additions = {s for s in previous.AMENDMENTS
                 if all(prior["symbols"][s]["annual"]["requests"][k]["usable"] for k in GROUPS)}
    require(len(ready) == 28 and additions == {"AMD", "TSLA"} and not ready & additions, "Baseline mismatch")
    before = ready | additions
    require(old.keys() - before == REVIEWED, "Unreviewed population")
    rows = {}
    for symbol in sorted(old.keys() - before):
        try:
            rows[symbol] = review(root, hashes, symbol, old[symbol]["cik"], prior["symbols"].get(symbol), cutoff)
        except (ValueError, KeyError, TypeError, OSError, ET.ParseError, ArithmeticError, IndexError) as exc:
            rows[symbol] = dict(issuer=symbol, comparable_core=False, three_sections=False, issue=str(exc))
        rows[symbol]["prior_issues"] = prior["symbols"].get(symbol, {}).get("annual", old[symbol]).get("issues")
    comparable = [s for s, v in rows.items() if v["comparable_core"]]
    scoped = [s for s, v in rows.items() if v["three_sections"] and not v["comparable_core"]]
    return dict(cutoff=CUTOFF, source_manifest=MANIFEST, legacy_graph_modified=False,
                research_only=True, default_usable=len(ready), before=len(before), previous_additions=sorted(additions),
                comparable_additions=comparable, comparable_coverage=len(before)+len(comparable),
                scoped_only=scoped, evidence_in_three_sections=len(before)+len(comparable)+len(scoped),
                unresolved=[s for s, v in rows.items() if not v["three_sections"]], rows=rows)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--archive", type=Path, required=True)
    parser.add_argument("--out", type=Path, required=True)
    args = parser.parse_args()
    result = study(args.archive)
    args.out.parent.mkdir(parents=True, exist_ok=True)
    with args.out.open("x", encoding="utf-8") as out:
        json.dump(result, out, indent=2, allow_nan=False)
        out.write("\n")
    print(json.dumps({k: v for k, v in result.items() if k != "rows"}))


if __name__ == "__main__":
    main()
