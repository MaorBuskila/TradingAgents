"""Opt-in SEC statement evidence. Pass archive=... for strictly offline replay."""
from __future__ import annotations

from datetime import date, datetime, timedelta, timezone
from decimal import Decimal, InvalidOperation
from hashlib import sha256
import json
import math
from pathlib import Path
import re
import time
from xml.etree import ElementTree as ET
from zoneinfo import ZoneInfo

import requests

_NY = ZoneInfo("America/New_York")
_CIK = {"NVDA": "0001045810", "AAPL": "0000320193", "MSFT": "0000789019"}
_FLOWS = {
    "revenue": ("RevenueFromContractWithCustomerExcludingAssessedTax", "Revenues", "SalesRevenueNet"),
    "net_income": ("NetIncomeLoss",),
    "eps": ("EarningsPerShareDiluted",),
    "operating_cash_flow": ("NetCashProvidedByUsedInOperatingActivities",),
    "capex": ("PaymentsToAcquirePropertyPlantAndEquipment",),
    "combined_capex": ("PaymentsToAcquireProductiveAssets",),
}
_REQUIRED = ("revenue", "net_income", "eps", "cash", "debt", "operating_cash_flow", "capex", "fcf")
_ANNUAL_CORE = ("revenue", "net_income", "eps", "cash", "debt", "operating_cash_flow")
_ANNUAL_AGE_LIMIT = 470
_ANNUAL_BASES = {
    "cash": "balance at fiscal year end",
    "debt": "reported borrowings excluding leases",
    "combined_capex": "productive asset purchases, not standalone PP&E",
    "fcf": "fiscal year operating cash flow less cash PP&E purchases",
}
_CASH = "CashAndCashEquivalentsAtCarryingValue"
_DEBT = ("DebtCurrent", "LongTermDebtNoncurrent", "LongTermDebtCurrent", "CommercialPaper",
         "ShortTermBorrowings", "LongTermDebt")
_TAGS = {_CASH, *_DEBT, *(t for group in _FLOWS.values() for t in group)}
_FILING_KEYS = ("cik", "form", "accession", "filed", "published_at", "report_date", "url")
_ACCESSION = r"\d{10}-\d{2}-\d{6}"
_SEC_FACT_SOURCES = ("SEC CompanyFacts", "SEC inline XBRL", "SEC CompanyFacts + inline XBRL")
_AMZN = "0001018724"
_QCOM = "0000804328"
_CARRYING = "us-gaap:DebtInstrumentCarryingAmount"
_DISCOUNT = "us-gaap:DebtInstrumentUnamortizedDiscountPremiumNet"
_FACE = "us-gaap:DebtInstrumentFaceAmount"
_COSTS = "us-gaap:DebtInstrumentUnamortizedDiscountPremiumAndDebtIssuanceCostsNet"
_HEDGE = "qcom:HedgeAccountingAdjustmentsRelatedToLongTermDebt"
_TERM_DEBT = "us-gaap:DebtLongtermAndShorttermCombinedAmount"
_PAPER = "us-gaap:CommercialPaper"
_DEBT_NOTES = {
    _AMZN: {_CARRYING: None, _DISCOUNT: ("us-gaap:LongtermDebtTypeAxis", "us-gaap:SeniorNotesMember")},
    _QCOM: {_FACE: None, _COSTS: None, _HEDGE: None, _TERM_DEBT: None,
            _PAPER: ("us-gaap:CreditFacilityAxis", "us-gaap:CommercialPaperMember")},
}
_REVIEWED_DEBT_ACCESSIONS = {_AMZN: "0001018724-26-000040", _QCOM: "0000804328-26-000128"}


class _Conflict(ValueError):
    def __init__(self, message, *, debt=None):
        super().__init__(message)
        self.debt = debt


def _time(value):
    stamp = datetime.fromisoformat(str(value).replace("Z", "+00:00"))
    if stamp.tzinfo is None:
        raise ValueError("as_of must include a time zone")
    return stamp.astimezone(timezone.utc)


def _unit(tag):
    return "USD/shares" if tag == "EarningsPerShareDiluted" else "USD"


class _Reader:
    def __init__(self, symbol, archive, user_agent):
        self.symbol = symbol
        self.root = Path(archive) if archive is not None else None
        self.ua = user_agent
        self.inputs = []
        self.manifest = None
        if self.root and (self.root / "manifest.json").is_file():
            self.manifest = json.loads((self.root / "manifest.json").read_text())

    def get(self, suffix, url):
        name = f"{self.symbol}-{suffix}"
        try:
            if self.root is not None:
                data = (self.root / "raw" / name).read_bytes()
            else:
                time.sleep(.4)
                resp = requests.get(url, headers={"User-Agent": self.ua}, timeout=45,
                                    allow_redirects=False)
                if resp.status_code != 200:
                    self.inputs.append(dict(url=url, status=resp.status_code))
                    return None
                data = resp.content
        except (requests.RequestException, OSError):
            self.inputs.append(dict(url=url, status="unavailable"))
            return None
        digest = sha256(data).hexdigest()
        if self.manifest is not None and self.manifest["files"].get(name, {}).get("sha256") != digest:
            raise _Conflict(f"Archive hash mismatch for {name}")
        self.inputs.append(dict(url=url, file=name, sha256=digest))
        return data

    def read_json(self, suffix, url):
        data = self.get(suffix, url)
        try:
            return json.loads(data or b"null")
        except (ValueError, UnicodeError):
            return None


def _eligible_filings(submission, symbol, cik, cutoff, *, annual=False):
    if str(submission["cik"]).zfill(10) != cik or symbol not in submission["tickers"]:
        raise _Conflict("SEC ticker/CIK mismatch")
    rows = submission["filings"]["recent"]
    eligible = []
    forms = ("10-K", "10-K/A") if annual else ("10-K", "10-Q", "10-K/A", "10-Q/A", "8-K")
    for i, form in enumerate(rows["form"]):
        if form not in forms:
            continue
        if form == "8-K" and "2.02" not in rows["items"][i].split(","):
            continue
        filed, end = rows["filingDate"][i], rows["reportDate"][i]
        stamp = rows["acceptanceDateTime"][i]
        if annual and not stamp and date.fromisoformat(filed) <= cutoff.astimezone(_NY).date():
            raise _Conflict("Missing exact annual filing acceptance time")
        if not stamp or not end or _time(stamp) > cutoff or date.fromisoformat(filed) > cutoff.astimezone(_NY).date():
            continue
        acc, doc = rows["accessionNumber"][i], rows["primaryDocument"][i]
        if end > filed or not re.fullmatch(_ACCESSION, acc) or not re.fullmatch(r"[\w.-]+\.html?", doc):
            raise ValueError("Invalid SEC filing identity")
        base = f"https://www.sec.gov/Archives/edgar/data/{int(cik)}/{acc.replace('-', '')}/"
        eligible.append(dict(cik=cik, form=form, accession=acc, filed=filed,
                             published_at=stamp, report_date=end, url=base+doc))
    return eligible


def _filings(submission, symbol, cik, cutoff):
    eligible = _eligible_filings(submission, symbol, cik, cutoff)
    reports = sorted((r for r in eligible if r["form"] != "8-K"),
                     key=lambda r: (r["report_date"], _time(r["published_at"])), reverse=True)
    if not reports:
        raise ValueError("No eligible quarterly or annual report in recent submission history")
    current = reports[0]
    end = date.fromisoformat(current["report_date"])
    prior = next((r for r in reports if 75 <= (end - date.fromisoformat(r["report_date"])).days <= 105), None)
    if any(r and r["form"].endswith("/A") for r in (current, prior)):
        raise _Conflict("Review amendment before using this report")
    release = max((r for r in eligible if r["form"] == "8-K"
                   and 0 <= (date.fromisoformat(r["report_date"]) - end).days <= 75),
                  key=lambda r: r["published_at"], default=None)
    return current, prior, release


def _annual_filings(submission, symbol, cik, cutoff):
    eligible = _eligible_filings(submission, symbol, cik, cutoff, annual=True)
    dates = sorted({r["report_date"] for r in eligible}, reverse=True)
    if len(dates) < 2:
        raise ValueError("Need the latest and preceding accepted 10-K fiscal period ends")
    reports = []
    for end in dates[:2]:
        candidates = [r for r in eligible if r["report_date"] == end]
        if len(candidates) != 1 or candidates[0]["form"] != "10-K":
            raise _Conflict("Review duplicate or amended 10-K before using the fiscal period")
        reports.append(candidates[0])
    return reports


def _inline(blob, report):
    """Extract USD facts and narrowly scoped debt-note reconciliation inputs."""
    if b"<!ENTITY" in blob.upper():
        raise ValueError("Unsupported XML entities")
    root = ET.fromstring(blob)
    contexts, units, result = {}, {}, {}
    notes = _DEBT_NOTES.get(report["cik"], {})
    for c in root.findall(".//{*}context"):
        if c.find(".//{*}scenario") is not None:
            continue
        if c.findtext(".//{*}identifier", "").zfill(10) != report["cik"]:
            continue
        dimension = None
        segment = c.find(".//{*}segment")
        if segment is not None:
            members = segment.findall("./{*}explicitMember")
            if len(members) != 1 or len(segment) != 1:
                continue
            dimension = (members[0].get("dimension"), members[0].text)
            if dimension not in notes.values():
                continue
        end = c.findtext(".//{*}instant") or c.findtext(".//{*}endDate")
        if end == report["report_date"]:
            contexts[c.get("id")] = c.findtext(".//{*}startDate"), dimension
    for u in root.findall(".//{*}unit"):
        measures = [v.text for v in u.findall(".//{*}measure")]
        if measures == ["iso4217:USD"]:
            units[u.get("id")] = "USD"
        elif measures == ["iso4217:USD", "xbrli:shares"] and u.find(".//{*}divide") is not None:
            units[u.get("id")] = "USD/shares"
    for e in root.findall(".//{*}nonFraction"):
        name = e.get("name", "")
        context = e.get("contextRef")
        if context not in contexts:
            continue
        start, dimension = contexts[context]
        if name in notes and start is None and dimension == notes[name]:
            tag = name
        elif name.startswith("us-gaap:") and dimension is None and name.removeprefix("us-gaap:") in _TAGS:
            tag = name.removeprefix("us-gaap:")
        else:
            continue
        if units.get(e.get("unitRef")) != _unit(tag):
            continue
        text = "".join(e.itertext()).replace(",", "").strip()
        fmt = e.get("format", "").split(":")[-1]
        if fmt in ("fixed-zero", "zerodash"):
            text = "0"
        elif fmt not in ("", "num-dot-decimal", "numdotdecimal"):
            continue
        if not re.fullmatch(r"\d+(?:\.\d+)?", text):
            continue
        scale = int(e.get("scale", 0))
        precision = int(e.get("decimals", "0")) if e.get("decimals") != "INF" else 15
        if abs(scale) > 15 or abs(precision) > 15:
            continue
        value = Decimal(text).scaleb(scale) * (-1 if e.get("sign") == "-" else 1)
        key = (tag, start)
        if key in result:
            prev, digits = result[key]
            if abs(prev - value) > Decimal(".5").scaleb(-min(precision, digits)):
                raise _Conflict(f"Conflicting inline values for {tag}")
            if digits >= precision:
                continue
        result[key] = value, precision
    return {k: int(v) if v == int(v) else float(v) for k, (v, _) in result.items()}


def _evidence(report, tag, start, value, source):
    return dict(**report, source=source, tag=tag, unit=_unit(tag), value=value,
                period_start=start, period_end=report["report_date"])


def _load(reader, report, facts, issues):
    blob = reader.get(report["accession"] + ".htm", report["url"])
    try:
        inline = _inline(blob, report) if blob else {}
    except (ET.ParseError, InvalidOperation):
        inline = {}
    if not inline:
        issues.append("Inline filing unavailable or unsupported for " + report["accession"])
    values = {}
    for tag in sorted(_TAGS):
        for row in facts.get(tag, {}).get("units", {}).get(_unit(tag), []):
            if (row.get("accn") != report["accession"] or row.get("end") != report["report_date"]
                    or row.get("form") != report["form"] or row.get("filed") != report["filed"]):
                continue
            value = row.get("val")
            if type(value) not in (int, float) or not math.isfinite(value):
                continue
            key = tag, row.get("start")
            if key in values and values[key] != value:
                raise _Conflict(f"CompanyFacts disagreement for {tag}")
            values[key] = value
    out = {}
    for key in sorted(set(values) | set(inline), key=str):
        tag, start = key
        if key in values and key in inline and values[key] != inline[key]:
            raise _Conflict(f"CompanyFacts vs inline filing disagreement for {tag}")
        source = ("SEC CompanyFacts + inline XBRL" if key in values and key in inline else
                  "SEC CompanyFacts" if key in values else "SEC inline XBRL")
        out[key] = _evidence(report, tag, start, values.get(key, inline.get(key)), source)
        dimension = _DEBT_NOTES.get(report["cik"], {}).get(tag)
        if dimension:
            out[key]["dimensions"] = dict([dimension])
    return out


def _field(parts, value, basis, start=None):
    first = parts[0]
    return dict(value=value, basis=basis, unit=first["unit"], period_start=start,
                period_end=first["period_end"], accession=first["accession"], url=first["url"],
                published_at=max((x["published_at"] for x in parts), key=_time),
                source=first["source"] if len(parts) == 1 else "Derived from SEC filings", sources=parts)


def _debt(current, report=None):
    """Carrying amounts of reported borrowings, excluding lease liabilities."""
    components = [current[(tag, None)] for tag in _DEBT if (tag, None) in current]
    cur, long, due, paper, short, total = (current.get((tag, None)) for tag in _DEBT)
    if any(v["value"] < 0 for v in components):
        raise _Conflict("Negative debt carrying amount", debt=components)
    mismatch = total and long and due and total["value"] != long["value"] + due["value"]
    reviewed = bool(report and _REVIEWED_DEBT_ACCESSIONS.get(report["cik"]) == report["accession"])
    if reviewed and not (total and long and due):
        raise _Conflict("Missing term-debt carrying comparison for reviewed filing", debt=components)
    short_term = short or paper
    if cur and long:
        if any(x and x["value"] > cur["value"] for x in (due, paper, short)):
            raise _Conflict("Current debt component exceeds reported total", debt=components)
        parts = [cur, long]
    elif due and long:
        parts = [due, long]
        if short_term:
            parts.append(short_term)
    elif total:
        parts = [total]
        if short_term:
            parts.append(short_term)
    else:
        return None
    field = _field(parts, sum(v["value"] for v in parts), "reported borrowings excluding leases")
    if mismatch or reviewed:
        cik = total["cik"]
        notes = {tag: current[(tag, None)] for tag in _DEBT_NOTES.get(cik, {}) if (tag, None) in current}
        evidence = components + list(notes.values())
        if (set(notes) != set(_DEBT_NOTES.get(cik, {}))
                or not all("inline XBRL" in part["source"] for part in evidence)
                or any(part["value"] < 0 for part in notes.values())):
            raise _Conflict("Debt components do not reconcile", debt=evidence)
        term_debt = long["value"] + due["value"]
        numbers = {tag: note["value"] for tag, note in notes.items()}
        if (cik == _AMZN and not cur and short and (not paper or paper["value"] == 0)
                and numbers[_CARRYING] == long["value"]
                and total["value"] - numbers[_DISCOUNT] == term_debt):
            explanation = "Note face value less unamortized discount and issuance costs equals term-debt carrying amount"
        elif (cik == _QCOM and cur and (not short or short["value"] == numbers[_PAPER])
              and (not paper or paper["value"] == numbers[_PAPER])
              and total["value"] == long["value"] and numbers[_TERM_DEBT] == term_debt
              and numbers[_FACE] - numbers[_COSTS] - numbers[_HEDGE] == term_debt
              and cur["value"] == due["value"] + numbers[_PAPER]):
            explanation = "Term debt reconciles to the notes after costs and hedge adjustments; current debt also includes commercial paper"
        else:
            raise _Conflict("Debt components do not reconcile", debt=evidence)
        field["diagnostics"] = dict(components=evidence, term_debt_carrying_amount=term_debt,
                                    explanation=explanation)
    return field


def _flow(current, prior, tags, start, end):
    for tag in tags:
        direct = current.get((tag, start))
        if direct:
            return _field([direct], direct["value"], "reported quarter", start)
        if tag == "EarningsPerShareDiluted":
            continue
        candidates = []
        for (concept, first), item in current.items():
            if concept != tag or not first or first >= start or (tag, first) not in prior:
                continue
            prior_item = prior[tag, first]
            days = (date.fromisoformat(end) - date.fromisoformat(first)).days + 1
            if not any(low <= days <= high for low, high in ((165, 200), (255, 290), (350, 380))):
                continue
            if date.fromisoformat(prior_item["period_end"]) + timedelta(days=1) != date.fromisoformat(start):
                continue
            candidates.append(_field([item, prior_item], item["value"] - prior_item["value"],
                                     "quarter from cumulative difference", start))
        if len(candidates) > 1:
            raise _Conflict(f"Ambiguous period for {tag}")
        if candidates:
            return candidates[0]
    return None


def _release(reader, filing, start, end, issues):
    """Narrow 8-K exhibit parser for the supported Apple and NVIDIA layouts."""
    from lxml import html

    if not filing or reader.symbol not in ("NVDA", "AAPL"):
        return {}
    key = filing["accession"]
    index = reader.get(key + "-index.htm", filing["url"])
    if not index:
        return {}
    link = next((a.get("href") for a in html.fromstring(index).xpath("//a[@href]")
                 if "press release" in a.text_content().lower()), None)
    if not link or not re.fullmatch(r"[\w.-]+\.html?", link):
        return {}
    url = filing["url"].rsplit("/", 1)[0] + "/" + link
    raw = reader.get(key + "-release.htm", url)
    if not raw:
        return {}
    fmt = date.fromisoformat(end)
    header = f"{fmt.strftime('%B')} {fmt.day},"
    data, reconciliation = {}, False

    def take(name, tag, value):
        if name in data and data[name]["value"] != value:
            raise _Conflict("Inconsistent 8-K disclosure for " + name)
        src = _evidence(dict(filing, url=url), tag, start, value, "Issuer 8-K exhibit")
        src["period_end"] = end
        data[name] = _field([src], value, "issuer quarter", start)

    for table in html.fromstring(raw).xpath("//table"):
        rows = [[v for cell in row.xpath("./td") if (v := " ".join(cell.text_content().split()))]
                for row in table.xpath(".//tr")]
        rows = [r for r in rows if r]
        item = next((i for i, r in enumerate(rows) if r[0] == "Three Months Ended"), None)
        current = False
        if item is not None and item + 1 < len(rows):
            label = rows[item+1][0]
            if label == header and item + 2 < len(rows):
                label += rows[item+2][0]
            current = label.replace(" ", "") == (header + str(fmt.year)).replace(" ", "")
        title = " ".join(r[0] for r in rows[:4]).lower()
        if current and reader.symbol == "AAPL":
            for i, row in enumerate(rows):
                if (i >= 2 and rows[i-2][0] == "Earnings per share:" and row[:2] == ["Diluted", "$"]
                        and len(row) >= 3 and re.fullmatch(r"\d+\.\d\d", row[2])):
                    take("eps", "EarningsPerShareDiluted", float(row[2]))
        if reader.symbol == "NVDA":
            # The reconciliation continues in the immediately following table.
            cash = current and "cash flows" in title and "in millions" in title
            if cash or reconciliation:
                for row in rows:
                    fields = {"Net cash provided by operating activities": "operating_cash_flow",
                              "GAAP net cash provided by operating activities": "operating_cash_flow",
                              "Purchases related to property and equipment and intangible assets": "combined_capex",
                              "Principal payments on property and equipment and intangible assets": "principal",
                              "Free cash flow": "issuer_fcf"}
                    key = fields.get(row[0])
                    if not key or len(row) < 2:
                        continue
                    text = row[1] if row[1] != "$" else row[2]
                    if not re.fullmatch(r"\(?[\d,]+\)?", text):
                        continue
                    value = int(text.strip("()").replace(",", "")) * 1_000_000
                    if text.startswith("(") and key not in ("combined_capex", "principal"):
                        value *= -1
                    take(key, row[0], value)
            reconciliation = current and "in millions" in title and "reconciliation of gaap" in title
    if "issuer_fcf" in data:
        components = ("operating_cash_flow", "combined_capex", "principal")
        if not all(k in data for k in components):
            data.pop("issuer_fcf")
            issues.append("Issuer FCF reconciliation incomplete")
        else:
            op, combined, principal = [data[k]["value"] for k in components]
            if op - combined - principal != data["issuer_fcf"]["value"]:
                raise _Conflict("Issuer FCF arithmetic mismatch")
            data["issuer_fcf"]["basis"] = "issuer non-GAAP, OCF less combined purchases and principal"
            for k in components:
                data["issuer_fcf"]["sources"].extend(data[k]["sources"])
    return data


def _company_facts(reader, cik, issues):
    endpoint = f"https://data.sec.gov/api/xbrl/companyfacts/CIK{cik}.json"
    cf = reader.read_json("companyfacts.json", endpoint)
    if cf and str(cf["cik"]).zfill(10) != cik:
        raise _Conflict("CompanyFacts CIK mismatch")
    facts = (cf or {}).get("facts", {}).get("us-gaap", {})
    if not facts:
        issues.append("CompanyFacts unavailable, using SEC filing fallback")
    return facts


def _quarter(reader, cutoff, cik, issues, submission):
    report, previous, exhibit = _filings(submission, reader.symbol, cik, cutoff)
    facts = _company_facts(reader, cik, issues)
    current = _load(reader, report, facts, issues)
    if not current:
        raise ValueError("No supported facts in latest filing")
    end = report["report_date"]
    age = (cutoff.astimezone(_NY).date() - date.fromisoformat(end)).days
    if age > 135:
        issues.append("Stale report, period ended more than 135 days ago")
    if previous:
        start = (date.fromisoformat(previous["report_date"]) + timedelta(days=1)).isoformat()
    else:
        starts = {s for _, s in current if s and 75 <= (date.fromisoformat(end)-date.fromisoformat(s)).days <= 105}
        start = next(iter(starts)) if len(starts) == 1 else None
    prior = {}
    if previous and previous["form"] == "10-Q":
        prior = _load(reader, previous, facts, issues)
    out = {}
    if cash := current.get((_CASH, None)):
        out["cash"] = _field([cash], cash["value"], "balance at period end")
    if debt := _debt(current, report):
        out["debt"] = debt
    if start:
        for name, tags in _FLOWS.items():
            if found := _flow(current, prior, tags, start, end):
                out[name] = found
        if "capex" not in out or "eps" not in out:
            try:
                release = _release(reader, exhibit, start, end, issues)
            except (ImportError, IndexError, InvalidOperation):
                release = {}
                issues.append("Issuer exhibit parser unavailable")
            for key, field in release.items():
                if key in out:
                    diff = field["value"] - out[key]["value"]
                    tolerance = 1_000_000 if out[key]["basis"] == "quarter from cumulative difference" else 0
                    if abs(diff) > tolerance:
                        raise _Conflict(f"Material discrepancy between 8-K and filing for {key}")
                    field["cumulative_check"] = out[key]
                    if diff:
                        issues.append(f"{key} direct minus cumulative is {diff} USD, within rounding tolerance")
                out[key] = field
    if "combined_capex" in out:
        out["combined_capex"]["basis"] = "productive asset purchases, not standalone PP&E"
    if "capex" in out and out["capex"]["value"] < 0:
        raise _Conflict("Unexpected negative PP&E purchase amount")
    if "capex" in out and "operating_cash_flow" in out:
        op, cap = out["operating_cash_flow"], out["capex"]
        out["fcf"] = _field(op["sources"] + cap["sources"], op["value"] - cap["value"],
                            "quarter operating cash flow less cash PP&E purchases", start)
    missing = [k for k in _REQUIRED if k not in out]
    if missing:
        issues.append("Unavailable quarterly fields: " + ", ".join(missing))
    return dict(fields=out, filing=report, period_start=start, period_end=end, period_age_days=age,
                stale=age > 135, status="partial" if issues else "verified")


def _fiscal_year(report, prior, cik, cutoff):
    """Bind the full fiscal year to two consecutive, accepted 10-K end dates."""
    for filing in (report, prior):
        accession = filing["accession"]
        if not re.fullmatch(_ACCESSION, accession) or filing["cik"] != cik or filing["form"] != "10-K":
            raise ValueError("Invalid annual filing identity")
        directory = f"https://www.sec.gov/Archives/edgar/data/{int(cik)}/{accession.replace('-', '')}/"
        end, filed = date.fromisoformat(filing["report_date"]), date.fromisoformat(filing["filed"])
        accepted = _time(filing["published_at"])
        if (not re.fullmatch(re.escape(directory) + r"[\w.-]+\.html?", filing["url"])
                or end > accepted.astimezone(_NY).date() or end > filed or accepted > cutoff
                or filed > cutoff.astimezone(_NY).date()):
            raise ValueError("Invalid annual filing date, acceptance time or primary document")
    end, previous_end = (date.fromisoformat(v["report_date"]) for v in (report, prior))
    if (report["accession"] == prior["accession"] or not 350 <= (end - previous_end).days <= 380
            or _time(prior["published_at"]) >= _time(report["published_at"])):
        raise ValueError("Annual report dates do not establish a full fiscal year")
    return (previous_end + timedelta(days=1)).isoformat(), end.isoformat()


def _annual(reader, cutoff, cik, issues, submission):
    report, prior = _annual_filings(submission, reader.symbol, cik, cutoff)
    start, end = _fiscal_year(report, prior, cik, cutoff)
    current = _load(reader, report, _company_facts(reader, cik, issues), issues)
    fields = {}
    if cash := current.get((_CASH, None)):
        fields["cash"] = _field([cash], cash["value"], _ANNUAL_BASES["cash"])
    if debt := _debt(current, report):
        fields["debt"] = debt
    for key, tags in _FLOWS.items():
        candidates = [current[(tag, start)] for tag in tags if (tag, start) in current]
        if not candidates:
            continue
        if len({candidate["value"] for candidate in candidates}) != 1:
            raise _Conflict(f"Conflicting annual concepts for {key}")
        value = candidates[0]["value"]
        basis = _ANNUAL_BASES.get(key, "reported fiscal year")
        fields[key] = _field(candidates[:1], value, basis, start)
    missing = [key for key in _ANNUAL_CORE if key not in fields]
    if missing:
        raise ValueError("Incomplete fiscal year statements: " + ", ".join(missing))
    if "capex" in fields:
        op, capex = fields["operating_cash_flow"], fields["capex"]
        if capex["value"] < 0:
            raise _Conflict("Unexpected negative PP&E purchase amount")
        fields["fcf"] = _field(op["sources"] + capex["sources"], op["value"] - capex["value"],
                               _ANNUAL_BASES["fcf"], start)
    else:
        issues.append("Unavailable fiscal year fields: capex, fcf")
    age = (cutoff.astimezone(_NY).date() - date.fromisoformat(end)).days
    stale = age > _ANNUAL_AGE_LIMIT
    if stale:
        issues.append(f"Latest annual period ended more than {_ANNUAL_AGE_LIMIT} days before cutoff")
    return dict(fields=fields, filing=report, prior_filing=prior, period_start=start,
                period_end=end, period_age_days=age, stale=stale, status="partial" if issues else "verified")


def annual_fields(packet, symbol, cik, cutoff):
    """Check the independent annual packet before it is passed to an offline graph."""
    if (packet["symbol"] != symbol or packet["cik"] != cik or packet["period"] != "annual"
            or _time(packet["as_of"]) != cutoff or packet["status"] not in ("verified", "partial")):
        raise ValueError("Annual packet has a different identity, cutoff or unresolved filing status")
    report, prior = packet["filing"], packet["prior_filing"]
    start, end = _fiscal_year(report, prior, cik, cutoff)
    if (packet["period_start"], packet["period_end"]) != (start, end):
        raise ValueError("Annual packet has inconsistent fiscal dates")
    age = (cutoff.astimezone(_NY).date() - date.fromisoformat(end)).days
    if age > _ANNUAL_AGE_LIMIT or age != packet["period_age_days"] or packet["stale"] is not False:
        raise ValueError("Annual packet is stale or has an inconsistent age")
    fields = packet["fields"]
    if any(fields.get(key, {}).get("value") is None for key in _ANNUAL_CORE):
        raise ValueError("Incomplete fiscal year statements")
    concepts = {**_FLOWS, "cash": (_CASH,), "debt": _DEBT,
                "fcf": _FLOWS["operating_cash_flow"] + _FLOWS["capex"]}
    out = {}
    for name, tags in concepts.items():
        field = fields.get(name, {})
        value = field.get("value")
        if value is None:
            continue
        field_start = None if name in ("cash", "debt") else start
        unit = _unit(tags[0])
        if (type(value) not in (int, float) or not math.isfinite(value) or field["period_start"] != field_start
                or field["period_end"] != end or field["unit"] != unit
                or field["basis"] != _ANNUAL_BASES.get(name, "reported fiscal year")
                or any(field[k] != report[k] for k in ("accession", "published_at", "url"))):
            raise ValueError(f"Invalid annual field {name}")
        parts = field["sources"]
        for part in parts:
            if (any(part[k] != report[k] for k in _FILING_KEYS) or part["tag"] not in tags
                    or part["unit"] != unit or part["period_start"] != field_start or part["period_end"] != end
                    or type(part["value"]) not in (int, float) or not math.isfinite(part["value"])
                    or part["source"] not in _SEC_FACT_SOURCES or part.get("dimensions") is not None):
                raise ValueError(f"Invalid annual provenance for {name}")
        if name == "debt":
            components = field.get("diagnostics", {}).get("components", parts)
            notes = _DEBT_NOTES.get(cik, {})
            indexed = {}
            for part in components:
                tag = part["tag"]
                dimension = notes.get(tag)
                if (any(part[k] != report[k] for k in _FILING_KEYS) or part["unit"] != unit
                        or part["period_start"] is not None or part["period_end"] != end
                        or type(part["value"]) not in (int, float) or not math.isfinite(part["value"])
                        or part["source"] not in _SEC_FACT_SOURCES or tag not in (*_DEBT, *notes)
                        or (tag in notes and part["source"] != "SEC inline XBRL")
                        or part.get("dimensions") != (dict([dimension]) if dimension else None)
                        or tag in indexed):
                    raise ValueError("Invalid annual debt diagnostic provenance")
                indexed[tag] = part
            selected = _debt({(tag, None): part for tag, part in indexed.items()}, report)
            reconciles = bool(selected and selected["sources"] == parts and selected["value"] == value)
        elif name == "fcf":
            cfo, capex = out.get("operating_cash_flow", {}), out.get("capex", {})
            reconciles = bool(cfo and capex and parts == cfo["sources"] + capex["sources"]
                              and value == cfo["value"] - capex["value"])
        else:
            reconciles = (len(parts) == 1 and parts[0]["value"] == value
                          and (name != "capex" or value >= 0))
        if not reconciles:
            raise ValueError(f"Annual {name} fails reconciliation")
        out[name] = {key: field[key] for key in ("value", "unit", "basis", "period_start", "period_end",
                                               "published_at", "url", "accession", "sources")}
    return out


def collect(symbol, as_of, *, archive=None, user_agent=None, cik=None, period="quarterly"):
    """Read a dated filing snapshot. Explicit archive mode never uses HTTP."""
    if period not in ("quarterly", "annual"):
        raise ValueError("SEC period must be quarterly or annual")
    symbol = symbol.strip().upper()
    cutoff = _time(as_of)
    cik = str(cik or _CIK.get(symbol, "")).zfill(10)
    if not re.fullmatch(r"[A-Z][A-Z0-9.-]{0,14}", symbol) or not re.fullmatch(r"[0-9]{10}", cik) or int(cik) == 0:
        raise ValueError("Supply a valid symbol and CIK")
    if archive is None and (not user_agent or not re.fullmatch(r"[^\r\n]+\s+\S+@\S+\.\S+", user_agent)):
        raise ValueError("Supply your organization and contact email in user_agent")
    reader = None
    issues = []
    try:
        reader = _Reader(symbol, archive, user_agent)
        submission = reader.read_json("submissions.json", f"https://data.sec.gov/submissions/CIK{cik}.json")
        if not submission:
            raise ValueError("Submissions unavailable, cannot verify accession acceptance times")
        select = _annual if period == "annual" else _quarter
        result = select(reader, cutoff, cik, issues, submission)
    except _Conflict as exc:
        result = dict(status="conflict", fields={})
        issues.append(str(exc))
        if exc.debt is not None:
            result["debt_diagnostics"] = dict(components=exc.debt)
    except (ValueError, KeyError, TypeError, IndexError, AttributeError, OverflowError, OSError) as exc:
        result = dict(status="blocked", fields={})
        issues.append(str(exc))
    for key in (*_REQUIRED, "combined_capex", "issuer_fcf"):
        result["fields"].setdefault(key, dict(value=None, basis="unavailable", sources=[],
                                              unit="USD/shares" if key == "eps" else "USD"))
    if period == "annual":
        result["period"] = period
    return dict(symbol=symbol, cik=cik, as_of=cutoff.isoformat().replace("+00:00", "Z"),
                issues=issues, inputs=reader.inputs if reader else [], **result)
