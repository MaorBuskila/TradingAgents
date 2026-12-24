"""Verify cash-only settlement terms and archived last marks for original US listings."""
import argparse
from datetime import datetime, timezone
from decimal import Decimal
from hashlib import sha256
import json
from pathlib import Path
import re

import pandas as pd
from parsel import Selector

from fit_v2244 import HASHES
from compare_v21 import require
from tradingagents.dataflows.dq_market import instant, sessions
from tradingagents.dataflows.price_quality import TOLERANCE

SYMBOLS = {"CTLT", "DAY", "K"}


def _filing(submission, accession):
    matches = [i for i, value in enumerate(submission["accessionNumber"])
               if value.replace("-", "") == accession.replace("-", "")]
    require(len(matches) == 1, "Missing or repeated SEC accession")
    index, = matches
    return {key: submission[key][index] for key in ("form", "acceptanceDateTime", "primaryDocument")}


def _secondary(path, event, last):
    if not path.exists():
        return None
    raw = path.read_bytes()
    page = Selector(raw.decode("utf-8"))
    symbol = event["symbol"]
    url = f"https://stockanalysis.com/stocks/{symbol.lower()}/history/"
    canonical = page.xpath('string(//link[@rel="canonical"]/@href)').get()
    description = page.xpath('string(//meta[@name="description"]/@content)').get()
    require(canonical == url and "(" + symbol + ")" in description, "Wrong secondary-price listing")
    expected = ["Date", "Open", "High", "Low", "Close", "Adj. Close", "Change", "Volume"]
    def normalize(node):
        return " ".join(node.xpath("string(.)").get().split())

    tables = [table for table in page.xpath("//table")
              if [normalize(cell) for cell in table.xpath(".//tr[th][1]/th")] == expected]
    require(len(tables) == 1, "Unexpected secondary history table")
    skipped = []
    for row in tables[0].xpath(".//tr[td]"):
        columns = [normalize(cell) for cell in row.xpath("./td")]
        require(len(columns) == len(expected), "Unexpected secondary history row")
        day = datetime.strptime(columns[0], "%b %d, %Y").date().isoformat()
        values = [Decimal(value.replace(",", "")) for value in columns[1:6]]
        volume = columns[-1].replace(",", "")
        if day > event["last_date"] and volume in ("", "-", "—", "0") and len(set(values)) == 1:
            skipped.append(day)
            continue
        require(day == event["last_date"] and volume.isdigit() and int(volume) > 0,
                "Secondary last traded session differs")
        raw_close, adjusted = values[3:]
        discrepancy = abs(Decimal(str(last.close))-raw_close)
        if discrepancy > TOLERANCE or abs(Decimal(str(last.adj_close))-adjusted) > TOLERANCE:
            raise ValueError("Secondary last-price conflict")
        return dict(source="Stock Analysis", url=url, sha256=sha256(raw).hexdigest(),
                    receipt_file_mtime_utc=datetime.fromtimestamp(path.stat().st_mtime, timezone.utc).isoformat(),
                    direct_retrieval_clock=None, day=day, close_usd=float(raw_close), adj_close_usd=float(adjusted),
                    volume=int(volume), archive_volume=int(last.volume), volume_diff=int(volume) - int(last.volume),
                    skipped_nontrading_placeholders=skipped, independent_upstream=False)
    raise ValueError("Missing secondary last traded quote")


def validate(root, evidence, archive, event):
    symbol = event["symbol"]
    require(symbol in SYMBOLS and event["date"] == event["effective"] and event["adj_factor"] == 1 and
            event["price"] == event["cash"] > 0 and event["ratio"] == event["stock_price"] == 0 and
            not any(event[k] for k in ("acquirer", "quote_date", "quote_source")), "Invalid cash-only terms")
    path = evidence / "delist" / f"{symbol}.htm"
    raw = path.read_bytes()
    require(sha256(raw).hexdigest() == event["sha256"], "SEC filing bytes changed")
    submissions_path = path.with_suffix(".json")
    submission = json.loads(submissions_path.read_bytes())
    cik, accession, document = re.fullmatch(r"https://www.sec.gov/Archives/edgar/data/(\d+)/(\d{18})/([^/]+)",
                                             event["source"]).groups()
    require(str(cik).zfill(10) == submission["cik"] and
            event["acceptance_url"] == f"https://data.sec.gov/submissions/CIK{submission['cik']}.json",
            "Incorrect filing issuer")
    filed = _filing(submission["filings"]["recent"], accession)
    removed = _filing(submission["filings"]["recent"], event["form25_accession"])
    require(filed["form"] == "8-K" and filed["primaryDocument"] == document and removed["form"] == "25-NSE",
            "Unexpected filing type")
    seen, accepted, form25 = map(instant, (event["retrieved_at"], event["published_at"], event["form25_at"]))
    expected, close = sessions(f"{event['date']}T23:59:00Z", count=2)
    require([event["last_date"], event["date"]] == expected and
            accepted == instant(filed["acceptanceDateTime"]) and form25 == instant(removed["acceptanceDateTime"])
            and max(accepted, form25) <= instant(close) <= seen,
            "Unexpected session or disclosure chronology")
    body = " ".join(" ".join(Selector(raw.decode()).xpath("//text()").getall()).split())
    amount = re.escape(f"${event['cash']:.2f}")
    require(re.search(r"\b" + re.escape(symbol) + r"\s+(?:The\s+)?New York Stock Exchange", body, re.I) and
            re.search(r"(?:in cash equal to\s+" + amount + "|" + amount + r"\s+(?:per share\s+)?in cash)",
                      body, re.I) and re.search(r"Merger Consideration", body, re.I),
            "Cash amount or original listing not explicit in 8-K")
    marks = pd.read_parquet(root / "prices.parquet", filters=[("ticker", "=", symbol)])
    require(not marks.empty and marks.date.is_unique and marks.date.is_monotonic_increasing,
            "Missing or invalid listing bars")
    last = marks.iloc[-1]
    require(last.date.date().isoformat() == event["last_date"] and last.close == last.adj_close > 0 and
            last.dividends == 0 and last.stock_splits == 1 and pd.notna(last.source),
            "Wrong last quote or duplicate distribution risk")
    members = pd.read_parquet(root / "membership_intervals.parquet", filters=[("ticker", "=", symbol)])
    match = members.loc[(members.start <= last.date) & (members.end > last.date)]
    require(len(match) == 1, "Ambiguous membership identity")
    exit_date = match.end.iloc[0].date().isoformat()
    panel_slots = {}
    for file in sorted(archive.glob("*/audit.json")):
        selected = [row for row in json.loads(file.read_text(encoding="utf-8")) if row["symbol"] == symbol]
        require(len(selected) <= 1, "Duplicate historical slot")
        panel_slots[file.parent.name] = selected[0].get("train_bad") if selected else None
    difference = Decimal(str(event["cash"])) - Decimal(str(last.close))
    value = Decimal(str(last.close))
    try:
        secondary = _secondary(evidence / "delist" / f"{symbol}-history.html", event, last)
        secondary_issue = None if secondary else "Secondary quote unavailable"
    except (ValueError, ArithmeticError, AttributeError) as exc:
        secondary, secondary_issue = None, str(exc)
    return dict(symbol=symbol, venue="XNYS", last_quote_date=event["last_date"], last_close_usd=float(value),
                adjusted_last_close_usd=float(last.adj_close), archived_price_source=last.source,
                cash_per_share_usd=event["cash"], recognition_session=event["date"],
                index_exit_exclusive=exit_date, gross_difference_usd=float(difference),
                gross_difference_pct=float(100*difference/value), form8k_accepted_at=accepted.isoformat(),
                form25_accepted_at=form25.isoformat(), disclosure_source=event["source"],
                metadata_source=event["acceptance_url"], filing_ingested_at=seen.isoformat(),
                secondary_last_quote=secondary, secondary_issue=secondary_issue,
                archive_slots_missing_training=panel_slots,
                account_cash_receipt_date=None, distribution_double_counted=False,
                historical_results_revised=False, trade_authorized=False)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    for name in ("root", "evidence", "panels", "output"):
        parser.add_argument(name, type=Path)
    args = parser.parse_args()
    for name, expected in HASHES.items():
        require(sha256((args.root / name).read_bytes()).hexdigest() == expected, "PIT archive hash mismatch")
    source = args.evidence / "settlements.json"
    raw = source.read_bytes()
    entries = json.loads(raw)
    require(len(entries) == len(SYMBOLS) and {row["symbol"] for row in entries} == SYMBOLS,
            "Incomplete listing cohort")
    rows = [validate(args.root, args.evidence, args.panels, event) for event in entries]
    with args.output.open("x", encoding="utf-8") as output:
        json.dump(dict(source_sha256=sha256(raw).hexdigest(), verified_terms=len(rows),
                       corroborated_last_closes=sum(row["secondary_last_quote"] is not None for row in rows),
                       upstream_independence_verified=False, rows=rows), output, indent=2, allow_nan=False)
        output.write("\n")


if __name__ == "__main__":
    main()
