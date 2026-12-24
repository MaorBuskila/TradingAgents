"""Check frozen Stock Analysis dividend pages against independent Yahoo chart receipts."""
import argparse
from collections import Counter
from datetime import datetime
from decimal import Decimal
from hashlib import sha256
from itertools import combinations
import json
from pathlib import Path
import re

from parsel import Selector

from scripts.dq_v2292_market import BASE_DAY, api_capture, load, session_report, sup_action_receipts
from tradingagents.dataflows import data_quality, dq_dividends, dq_market, dq_panel_market as panel, dq_prices
from tradingagents.dataflows.price_quality import FIELDS, TOLERANCE

HEADINGS = ["Ex-Dividend Date", "Cash Amount", "Record Date", "Pay Date"]


def _text(node):
    return " ".join(node.xpath("string(.)").get().split())


def check_page(folder, symbol, dates):
    metadata = load(folder / (symbol + ".json"))
    html = (folder / (symbol + ".html")).read_bytes()
    url = f"https://stockanalysis.com/stocks/{symbol.lower()}/dividend/"
    if (metadata["symbol"], metadata["source"], metadata["url"], metadata["status"],
            metadata["sha256"]) != (symbol, panel.SA, url, 200, sha256(html).hexdigest()):
        raise ValueError("Wrong dividend receipt or response digest")
    page = Selector(html.decode("utf-8"))
    canonical = page.xpath('string(//link[@rel="canonical"]/@href)').get()
    identity = page.xpath('string(//meta[@name="description"]/@content)').get()
    has_usd = page.xpath('//*[contains(text(),"USD") and contains(text(),"Real-Time Price")]')
    if url != canonical or not re.search(r"\(" + re.escape(symbol) + r"\)", identity or "") or not has_usd:
        raise ValueError("Dividend page instrument or currency mismatch")
    tables = [table for table in page.xpath("//table")
              if [_text(c) for c in table.xpath(".//tr[th][1]/th")] == HEADINGS]
    if len(tables) > 1:
        raise ValueError("Repeated dividend history")
    as_of = dq_market.instant(metadata["fetched_at"])
    records = {}
    wanted = set(dates)
    for row in tables[0].xpath(".//tr[td]") if tables else []:
        cells = [_text(c) for c in row.xpath("./td")]
        if len(cells) != len(HEADINGS):
            raise ValueError("Invalid dividend table row")
        observed, raw_cash, record, payable = cells
        day = datetime.strptime(observed, "%b %d, %Y").date().isoformat()
        if day not in wanted:
            continue
        value = re.fullmatch(r"\$(\d+(?:\.\d+)?)", raw_cash)
        if day in records or not value or Decimal(value[1]) <= 0:
            raise ValueError("Invalid or repeated cash amount")
        details = dict(date=day, kind="cash_dividend", cash=float(Decimal(value[1])),
                       amount_basis="unspecified")
        for key, text in (("record_date", record), ("payable_date", payable)):
            if text not in ("", "-", "—"):
                details[key] = datetime.strptime(text, "%b %d, %Y").date().isoformat()
        records[day] = details
    empty_notice = bool(page.xpath('//*[contains(text(),"There is no dividend history available")]'))
    if not tables and not empty_notice:
        raise ValueError("No supported dividend table or explicit empty notice")
    return dict(panel.instrument(symbol), source=panel.SA, family=panel.SA, role="provider",
                url=url, fetched_at=as_of.isoformat(), sha256=metadata["sha256"],
                events=[records[d] for d in sorted(records)],
                surface="history_table" if tables else "no_history_available",
                limitation="Page does not establish complete coverage, announcement times or gross/net policy")


def compare(receipt, independent):
    if not independent:
        return None
    primary = {row["date"]: row for row in receipt["events"]}
    peer = {row["date"]: row for row in independent[0]["events"] if row["kind"] == "cash_dividend"}
    results = {}
    for day in sorted(primary.keys() | peer.keys()):
        a, b = primary.get(day, {}).get("cash"), peer.get(day, {}).get("cash")
        # Yahoo API event quantities may be rounded. Keep the exact captured
        # amounts and match only if their displayed values are identical.
        status = "same_amount" if a == b else "one_provider_missing" if None in (a, b) else "amount_conflict"
        difference = float(abs(Decimal(str(a)) - Decimal(str(b)))) if None not in (a, b) else None
        results[day] = dict(stock_analysis=a, yahoo=b, status=status, difference_usd=difference)
    return results


def legacy_classification(prices, actions, symbol, dates):
    primary = next((row for row in prices if row["family"] == panel.SA and row["range"] == "5Y"), None)
    if primary is None or [row["date"] for row in primary["rows"]] != list(dates) or not actions:
        return dict(status="blocked", issues=["missing_original_method_inputs"])
    targets = [row["rows"][-1] for row in prices if row["family"] == panel.SA and row["rows"]
               and row["rows"][-1]["date"] == dates[-1]]
    fields = (*FIELDS, "adj_close")
    if any(abs(Decimal(str(left[key])) - Decimal(str(right[key]))) > TOLERANCE
           for left, right in combinations(targets, 2) for key in fields
           if left.get(key) is not None and right.get(key) is not None):
        return dict(status="blocked", issues=["conflicting_primary_range_targets"])
    bars = {}
    for row in prices:
        if row["rows"] and row["rows"][-1]["date"] == dates[-1]:
            source = row["family"]
            # The fixed five-year series supplies the target for its history.
            if source not in bars or row is primary:
                bars[source] = dict(row["rows"][-1], source=source, symbol=symbol, currency="USD",
                                    basis="raw", session="regular")
    prior = primary["rows"][:-1]
    terms = {}
    for event in actions[0]["events"]:
        evt = {key: event[key] for key in ("kind", "cash", "ratio", "prior_basis") if key in event}
        terms[event["date"]] = evt
    market = dict(symbol=symbol, day=dates[-1], bars=list(bars.values()), events=terms,
                  series={panel.SA: prior})
    checks, _ = data_quality._actions(market, prior, panel.SA)
    return dq_dividends.assess_adjustments(market, checks, panel.SA)


def archived_cases(input_path, report_path):
    source, baseline = load(input_path), load(report_path)
    if len(source) != len(baseline):
        raise ValueError("Incomplete corporate action replay")
    result = []
    for row, original in zip(source, baseline):
        if any(row[k] != original[k] for k in ("symbol", "day", "kind")):
            raise ValueError("Mismatched corporate action baseline")
        primary = dq_prices.reconcile_action(*row["primary"], **row["terms"])
        peer = dq_prices.reconcile_action(*row["secondary_bars"], **row["terms"])
        if primary != original["primary"] or peer != original["secondary"]:
            raise ValueError(f"Archived corporate action calculation diverged: {row['symbol']}")
        result.append(dict(symbol=row["symbol"], day=row["day"], kind=row["kind"], primary=primary,
                           comparison=peer, sources=row["sources"], arithmetic_only=True))
    return result


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    for arg in ("dividend_pages", "api_captures", "baseline", "output"):
        parser.add_argument(arg, type=Path)
    parser.add_argument("--action-evidence", action="append", default=[], type=Path)
    parser.add_argument("--archived-action-cases", nargs=2, type=Path)
    args = parser.parse_args()
    dates, close = dq_market.sessions(f"{BASE_DAY}T23:59:00Z")
    rows = []
    for symbol in panel.SYMBOLS:
        prices, actions, _ = api_capture(args.api_captures, symbol, dates)
        local = load(args.baseline / "cards" / symbol / BASE_DAY / "review.json")["adjustments"]
        same_rule = legacy_classification(prices, actions, symbol, dates)
        report = dict(symbol=symbol, source_page=None, compared=None, original_action_status=local["status"],
                      fresh_legacy_arithmetic_status=same_rule["status"], fresh_legacy_findings=same_rule["issues"])
        try:
            page = check_page(args.dividend_pages, symbol, dates)
            report.update(source_page=page, compared=compare(page, actions))
            later = [page, *sup_action_receipts(args.action_evidence, symbol, dates), *actions]
            observed = max(dq_market.instant(item["fetched_at"]) for item in [*later, *prices]).isoformat()
            strict = session_report(symbol, dates, close, prices, later, provenance="api-plus-dividends",
                                    observed_through=observed)
            report.update(strict_actions_status=strict["actions"]["status"],
                          strict_adjusted_status=strict["adjusted"]["status"],
                          strict_action_receipts=strict["actions"]["receipts"],
                          strict_conflicting_dates=strict["actions"]["conflicts"])
        except panel.ERRORS as error:
            report["unavailable"] = str(error)
        rows.append(report)
    money = Counter(v["status"] for row in rows for v in (row.get("compared") or {}).values())
    differences = [v["difference_usd"] for row in rows for v in (row.get("compared") or {}).values()
                   if v["status"] == "amount_conflict"]
    doc = dict(symbols=len(rows), parsed=sum(row["source_page"] is not None for row in rows),
               pages=Counter(row["source_page"]["surface"] for row in rows if row["source_page"]),
               compared=sum(row["compared"] is not None for row in rows), comparisons=money,
               nonzero_differences_within_half_mill=sum(gap <= .0005 for gap in differences),
               original=Counter(row["original_action_status"] for row in rows),
               fresh_legacy_arithmetic=Counter(row["fresh_legacy_arithmetic_status"] for row in rows),
               fresh_strict_actions=Counter(row.get("strict_actions_status", "missing") for row in rows),
               fresh_strict_adjusted=Counter(row.get("strict_adjusted_status", "missing") for row in rows),
               trade_authorized=False, rows=rows)
    if args.archived_action_cases:
        doc["archived_action_cases"] = archived_cases(*args.archived_action_cases)
    with args.output.open("x", encoding="utf-8") as output:
        json.dump(doc, output, indent=2, allow_nan=False)
        output.write("\n")
    print({key: value for key, value in doc.items() if key != "rows"})


if __name__ == "__main__":
    main()
