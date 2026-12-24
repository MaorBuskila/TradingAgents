"""Review named SEC amendments and archived prior-period filing identities offline."""
import argparse
from copy import deepcopy
from datetime import date, datetime
from hashlib import sha256
import json
from pathlib import Path
import re

from lxml import html

from tradingagents.dataflows import dq_sec as sec
from tradingagents.dataflows.dq_inputs import GROUPS, annual_statement
from tradingagents.dataflows.dq_panel_market import SYMBOLS


AMENDMENTS = {
    "AMD": ("0000002488", (("2025-12-27", "0000002488-26-000021", "0000002488-26-000018"),)),
    "TSLA": ("0001318605", (("2025-12-31", "0001104659-26-053166", "0001628280-26-003952"),
                            ("2024-12-31", "0001104659-25-042659", "0001628280-25-003063"))),
}
BANKS = {
    "JPM": ("0000019617", ("009", "010"), "0000019617-25-000270", "0001628280-26-008131"),
    "BAC": ("0000070858", ("005",), "0000070858-25-000139", "0000070858-26-000157"),
    "GS": ("0000886982", ("004", "005"), "0000886982-25-000005", "0000886982-26-000091"),
}
XOM = "0002115436"
XOM_PREDECESSOR = "0000034088"
ROW_FIELDS = ("accessionNumber", "filingDate", "reportDate", "acceptanceDateTime", "form", "primaryDocument")


def hashed_json(path):
    data = path.read_bytes()
    return json.loads(data), sha256(data).hexdigest()


def load_receipt(folder, filename, url, receipts):
    item = receipts[filename]
    blob = (folder / filename).read_bytes()
    if item["url"] != url or item["sha256"] != sha256(blob).hexdigest():
        raise ValueError(f"Archived SEC receipt mismatch for {filename}")
    sec._time(item["collected"])
    return blob, dict(item, file=filename)


def primary_issue(submission, symbol, cik):
    if str(submission["cik"]).zfill(10) != cik or symbol not in submission["tickers"]:
        raise ValueError("SEC ticker and CIK are inconsistent")
    return submission["filings"]["recent"]


def predecessor_rows(former):
    if (str(former["cik"]).zfill(10) != XOM_PREDECESSOR or former["name"].upper() != "EXXON MOBIL CORP"
            or former["stateOfIncorporation"] != "NJ" or former["tickers"] != []):
        raise ValueError("Predecessor name, CIK, state or enrollment does not match the redomiciliation document")
    return former["filings"]["recent"]


def identity(rows, cik, form, accession, report_date, cutoff):
    positions = [i for i, value in enumerate(rows["accessionNumber"]) if value == accession]
    if len(positions) != 1:
        raise ValueError("SEC accession missing or ambiguous")
    row = {key: rows[key][positions[0]] for key in ROW_FIELDS}
    published = sec._time(row["acceptanceDateTime"])
    if (row["form"] != form or row["reportDate"] != report_date or not re.fullmatch(sec._ACCESSION, accession)
            or not re.fullmatch(r"[\w.-]+\.html?", row["primaryDocument"])
            or date.fromisoformat(report_date) > date.fromisoformat(row["filingDate"])
            or date.fromisoformat(report_date) > published.astimezone(sec._NY).date()
            or date.fromisoformat(row["filingDate"]) > cutoff.astimezone(sec._NY).date() or published > cutoff):
        raise ValueError("Filing form, fiscal period, acceptance or primary document does not match")
    url = f"https://www.sec.gov/Archives/edgar/data/{int(cik)}/{accession.replace('-', '')}/{row['primaryDocument']}"
    return dict(cik=cik, form=form, accession=accession, report_date=report_date,
                filed=row["filingDate"], published_at=row["acceptanceDateTime"], url=url)


def signed_period(document, report, symbol):
    wanted = {"dei:entitycentralindexkey", "dei:documenttype", "dei:documentperiodenddate", "dei:tradingsymbol"}
    tags = {name: set() for name in wanted}
    for item in document.xpath('//*[@name]'):
        tag = item.get("name", "").lower()
        if tag in tags:
            text = " ".join(" ".join(item.itertext()).split())
            if tag == "dei:documentperiodenddate":
                text = datetime.strptime(re.sub(r"\s+,", ",", text), "%B %d, %Y").date().isoformat()
            tags[tag].add(text)
    if (tags["dei:entitycentralindexkey"] != {report["cik"]} or tags["dei:documenttype"] != {report["form"]}
            or tags["dei:documentperiodenddate"] != {report["report_date"]} or symbol not in tags["dei:tradingsymbol"]):
        raise ValueError("Primary document cover does not match SEC issuer, form and report period")


def paragraph(document, *terms):
    matches = []
    for node in document.xpath("//p|//div"):
        text = " ".join(" ".join(node.itertext()).split())
        if all(term.casefold() in text.casefold() for term in terms):
            matches.append(text)
    if not matches or len(min(matches, key=len)) > 1800:
        raise ValueError("Expected explanatory disclosure not found in reviewed primary document")
    return min(matches, key=len)


def amendment_scope(document, symbol):
    if symbol == "AMD":
        explanation = paragraph(document, "solely for the purpose", "inadvertently transposed", "MD&A",
                                "15% increase in unit shipments", "31% increase in average selling price")
        limitation = paragraph(document, "does not amend, update or change any other items or disclosures", "Original Filing")
        return dict(scope="management_discussion", correction=dict(unit_shipments_change=0.15, average_selling_price_change=0.31),
                    explanatory_note=explanation, limitation=limitation, replaces_statement_facts=False)
    if symbol == "TSLA":
        whole = " ".join(" ".join(document.xpath("//body")[0].itertext()).split())
        start = whole.find("being filed solely to:")
        stop = whole.find("TESLA, INC. AMENDMENT NO.", start)
        text = whole[start:stop].strip() if start >= 0 and stop >= 0 else ""
        if not all(marker in text for marker in ("amend Part III, Items 10, 11, 12, 13 and 14",
                                                 "file new certifications of our principal executive officer",
                                                 "does not otherwise change or update any of the disclosures")) or len(text) > 1800:
            raise ValueError("Expected limited Tesla Part III amendment scope was not found")
        return dict(scope="part_iii_and_certifications", explanatory_note=text, replaces_statement_facts=False)
    raise ValueError("Filing outside this supplemental review")


def raw_submissions(archive, symbol, cik):
    filename = f"{symbol}-submissions.json"
    document, digest = hashed_json(archive / "raw" / filename)
    rows = primary_issue(document, symbol, cik)
    return document, rows, dict(file=filename, sha256=digest, url=f"https://data.sec.gov/submissions/CIK{cik}.json")


def remove_reviewed(rows, excluded):
    keep = [i for i, acc in enumerate(rows["accessionNumber"]) if acc not in excluded]
    return {key: [values[i] for i in keep] for key, values in rows.items()}


def extract(archive, symbol, cik, cutoff, original, adjusted):
    if "10-K" != original["form"]:
        raise ValueError("Statements must come from an original 10-K")
    signed_file = archive / "raw" / f"{symbol}-{original['accession']}.htm"
    signed_period(html.fromstring(signed_file.read_bytes()), original, symbol)
    reader = sec._Reader(symbol, archive, None)
    issues = []
    normalized = json.dumps(adjusted, sort_keys=True, separators=(",", ":")).encode()
    try:
        latest, _ = sec._annual_filings(adjusted, symbol, cik, cutoff)
        if latest != original:
            raise ValueError("Expected original filing is not the latest eligible statement")
        result = sec._annual(reader, cutoff, cik, issues, adjusted)
    except (KeyError, ValueError, TypeError, AttributeError, OverflowError, OSError) as exc:
        result = dict(status="conflict" if isinstance(exc, sec._Conflict) else "blocked", fields={})
        issues.append(str(exc))
        diagnostic = getattr(exc, "debt", None)
        if diagnostic:
            result["debt_diagnostics"] = diagnostic
    packet = dict(result, symbol=symbol, cik=cik, as_of=cutoff.isoformat(), period="annual", issues=issues,
                  raw_amount_inputs=reader.inputs,
                  inspected_primary=dict(url=original["url"], sha256=sha256(signed_file.read_bytes()).hexdigest()),
                  derived_submissions_sha256=sha256(normalized).hexdigest())
    try:
        validated = sec.annual_fields(packet, symbol, cik, cutoff)
    except (KeyError, ValueError, TypeError, AttributeError, OverflowError) as exc:
        validated = {}
        packet["adapter_issue"] = str(exc)
    packet["requests"] = {method: dict(usable=bool(response["facts"]), available=list(response["facts"]),
                                       missing=response["missing"])
                          for method in GROUPS for response in (annual_statement(method, validated),)}
    return packet


def amendments(archive, supplemental, receipts, symbol, cutoff):
    cik, named = AMENDMENTS[symbol]
    document, rows, raw = raw_submissions(archive, symbol, cik)
    records = []
    for period, revision, origin in named:
        changed = identity(rows, cik, "10-K/A", revision, period, cutoff)
        original = identity(rows, cik, "10-K", origin, period, cutoff)
        if sec._time(changed["published_at"]) <= sec._time(original["published_at"]):
            raise ValueError("Amendment acceptance predates the original filing")
        raw_html, receipt = load_receipt(supplemental, f"{symbol}-{revision}.htm", changed["url"], receipts)
        if sec._time(receipt["collected"]) < sec._time(changed["published_at"]):
            raise ValueError("Amendment receipt predates SEC acceptance")
        doc = html.fromstring(raw_html)
        signed_period(doc, changed, symbol)
        records.append(dict(original=original, amendment=changed, source=receipt, **amendment_scope(doc, symbol)))
    adjusted = deepcopy(document)
    adjusted["filings"]["recent"] = remove_reviewed(rows, {row["amendment"]["accession"] for row in records})
    return dict(symbol=symbol, submissions_source=raw, amendment_scopes=records,
                annual=extract(archive, symbol, cik, cutoff, records[0]["original"], adjusted))


def bank(archive, supplemental, receipts, symbol, cutoff):
    cik, suffixes, previous, latest = BANKS[symbol]
    document, rows, raw = raw_submissions(archive, symbol, cik)
    descriptors = {entry["name"]: entry for entry in document["filings"]["files"]}
    originals, candidates = [], []
    for suffix in suffixes:
        filename = f"CIK{cik}-submissions-{suffix}.json"
        raw_json, source = load_receipt(supplemental, f"{symbol}-{filename}", f"https://data.sec.gov/submissions/{filename}", receipts)
        filed = json.loads(raw_json)
        descriptor = descriptors[filename]
        if (len(filed["accessionNumber"]) != descriptor["filingCount"]
                or min(filed["filingDate"]) != descriptor["filingFrom"] or max(filed["filingDate"]) != descriptor["filingTo"]):
            raise ValueError("Archived submissions portion does not reconcile to its SEC index descriptor")
        originals.append(dict(source, index_descriptor=descriptor))
        candidates.extend((filed, i) for i, report_day in enumerate(filed["reportDate"])
                          if filed["form"][i] in ("10-K", "10-K/A") and report_day == "2024-12-31"
                          and sec._time(filed["acceptanceDateTime"][i]) <= cutoff)
    if len(candidates) != 1:
        raise ValueError("Prior annual filing missing, ambiguous or amended")
    past, i = candidates[0]
    prior = identity(past, cik, "10-K", previous, "2024-12-31", cutoff)
    original = identity(rows, cik, "10-K", latest, "2025-12-31", cutoff)
    adjusted = deepcopy(document)
    for key, values in adjusted["filings"]["recent"].items():
        values.append(past[key][i] if key in past else "")
    return dict(symbol=symbol, submissions_source=raw, archived_sources=originals, prior_filing=prior,
                prior_evidence="SEC archived submission index metadata", original=original,
                annual=extract(archive, symbol, cik, cutoff, original, adjusted))


def successor(archive, supplemental, receipts, cutoff):
    _, rows, raw = raw_submissions(archive, "XOM", XOM)
    change = identity(rows, XOM, "8-K12B", "0001193125-26-291990", "2026-07-01", cutoff)
    body, receipt = load_receipt(supplemental, "XOM-0001193125-26-291990.htm", change["url"], receipts)
    if sec._time(receipt["collected"]) < sec._time(change["published_at"]):
        raise ValueError("Successor filing receipt predates SEC acceptance")
    doc = html.fromstring(body)
    statement = paragraph(doc, "completed its previously announced redomiciliation reorganization", "July 1, 2026",
                          "New Jersey corporation and the predecessor registrant", "Texas corporation", "successor registrant")
    trading = paragraph(doc, "automatically exchanged for one share", "New York Stock Exchange", "XOM")
    pred, pred_receipt = load_receipt(supplemental, "XOM-predecessor.json",
                                     f"https://data.sec.gov/submissions/CIK{XOM_PREDECESSOR}.json", receipts)
    prior_rows = predecessor_rows(json.loads(pred))
    previous = identity(prior_rows, XOM_PREDECESSOR, "10-K", "0000034088-26-000045", "2025-12-31", cutoff)
    return dict(symbol="XOM", status="predecessor_history_only", successor=change, predecessor=previous,
                explanatory_note=statement, share_exchange=trading, sources=[raw, receipt, pred_receipt],
                inherited_annual_facts=False, annual=sec.collect("XOM", cutoff, archive=archive, cik=XOM, period="annual"))


def frozen_annual(frozen, cutoff):
    rows = frozen["rows"]
    old = {row["symbol"]: row for row in rows}
    if (len(rows) != 50 or len(old) != 50 or set(old) != set(SYMBOLS) or frozen["symbols"] != 50
            or any(sec._time(row["as_of"]) != cutoff for row in rows)
            or any(old[symbol]["cik"] != config[0] for symbol, config in AMENDMENTS.items())
            or any(type(row["requests"][method]["usable"]) is not bool for row in rows for method in GROUPS)):
        raise ValueError("Frozen annual coverage has inconsistent issuer identity, symbol count, cutoff or tool readiness")
    return old


def study(archive, supplemental, cutoff, frozen_coverage=None):
    cutoff = sec._time(cutoff)
    sources = {}
    for name in ("receipts.json", "prior-receipts.json"):
        more, _ = hashed_json(supplemental / name)
        if sources.keys() & more.keys():
            raise ValueError("Duplicate supplemental SEC receipt identity")
        sources.update(more)
    methods = {**dict.fromkeys(AMENDMENTS, amendments), **dict.fromkeys(BANKS, bank)}
    result = {}
    for symbol, method in methods.items():
        try:
            result[symbol] = method(archive, supplemental, sources, symbol, cutoff)
        except (KeyError, OSError, ValueError, TypeError, AttributeError, OverflowError) as exc:
            result[symbol] = dict(symbol=symbol, status="unresolved", issue=str(exc))
    try:
        result["XOM"] = successor(archive, supplemental, sources, cutoff)
    except (KeyError, OSError, ValueError, TypeError, AttributeError, OverflowError) as exc:
        result["XOM"] = dict(symbol="XOM", status="unresolved", issue=str(exc))
    dashboard = []
    for symbol, row in result.items():
        if row.get("status") == "unresolved":
            text = "עדיין לא הוכרע"
        elif symbol == "XOM":
            text = "שינוי מנפיק אומת · דיווחי הקודם בהיסטוריה בלבד"
        elif row.get("annual", {}).get("status") == "verified":
            text = "דוח שנתי אומת בבדיקה משלימה"
        else:
            text = "מועדי הדיווח אומתו · שדות נדרשים חסרים"
        dashboard.append([f"{symbol} · בדיקה משלימה", text])
    coverage = None
    if frozen_coverage is not None:
        frozen, checksum = hashed_json(frozen_coverage)
        old = frozen_annual(frozen, cutoff)
        verified = {symbol for symbol, row in old.items() if all(row["requests"][method]["usable"] for method in GROUPS)}
        additions = sorted(symbol for symbol in AMENDMENTS if symbol in old and symbol not in verified and all(
            result[symbol].get("annual", {}).get("requests", {}).get(method, {}).get("usable", False) for method in GROUPS))
        coverage = dict(frozen_file_sha256=checksum, frozen_usable=len(verified), hypothetical_usable=len(verified) + len(additions),
                        total=len(old), additional_issuers=additions)
        dashboard.append(["כיסוי שלושת כלי הדוחות השנתיים", f"{len(verified)}/50 בפאנל הקפוא · {coverage['hypothetical_usable']}/50 בבדיקה חלופית"])
    return dict(cutoff=cutoff.isoformat(), symbols=result, default_panel_modified=False,
                hypothetical_coverage=coverage, dashboard_rows=dashboard)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--sec-archive", type=Path, required=True)
    parser.add_argument("--supplement", type=Path, required=True)
    parser.add_argument("--cutoff", required=True)
    parser.add_argument("--frozen-coverage", type=Path, help="Read the existing panel annual-coverage.json for comparison")
    parser.add_argument("--out", type=Path, required=True)
    args = parser.parse_args()
    report = study(args.sec_archive, args.supplement, args.cutoff, args.frozen_coverage)
    with args.out.open("x", encoding="utf-8") as handle:
        json.dump(report, handle, indent=2, allow_nan=False)
        handle.write("\n")


if __name__ == "__main__":
    main()
