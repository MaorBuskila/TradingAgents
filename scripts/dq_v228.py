"""Build a read-only panel. Use a fresh output directory, never the live log."""
import argparse
from collections import Counter
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timezone
import json
import os
from pathlib import Path

import requests

from tradingagents.dataflows import dq_market, dq_panel_market, dq_media, dq_sec
from tradingagents.dataflows.data_quality import markdown
from tradingagents.dataflows.dq_inputs import GROUPS, annual_statement
from tradingagents.dataflows.dq_v228 import evaluate


def load(path):
    return json.loads(path.read_text(encoding="utf-8"))


def save(path, doc):
    tmp = path.with_suffix(".tmp")
    tmp.write_text(json.dumps(doc, indent=2, allow_nan=False) + "\n", encoding="utf-8")
    tmp.replace(path)


def frozen(root, symbol, annual_sec_archive=None):
    """Use normalized filings by default. Every section remains bound to the closing time."""
    if symbol not in dq_panel_market.SYMBOLS:
        raise ValueError("Ticker outside frozen panel")
    market = load(root / "market" / f"{symbol}.json")
    end = market["as_of"]
    snapshot = load(root / "media" / f"{symbol}.snapshot.json")
    media = dq_media.collect(symbol, end, snapshot=snapshot)
    sec = load(root / "sec" / f"{symbol}.json")
    mapping = load(root / "sec" / "map.json")
    if (market["symbol"] != symbol or sec["cik"] != mapping[symbol] or
            dq_market.instant(end) != dq_market.instant(market["close_at"])):
        raise ValueError("Mismatched issuer, ticker or close")
    bundle = dict(market=market, sec=sec, media=media)
    if annual_sec_archive is not None:
        bundle["annual_sec"] = dq_sec.collect(symbol, end, archive=annual_sec_archive, cik=mapping[symbol],
                                              period="annual")
    return bundle


def live(symbols):
    contact = os.environ.get("SEC_USER_AGENT")
    if not contact:
        raise ValueError("SEC_USER_AGENT requires organization and email")
    _, end = dq_market.sessions(datetime.now(timezone.utc))
    registry = requests.get("https://www.sec.gov/files/company_tickers.json", timeout=30,
                            headers={"User-Agent": contact}, allow_redirects=False)
    registry.raise_for_status()
    mapping = {v["ticker"]: str(v["cik_str"]).zfill(10) for v in registry.json().values()}
    macro = dq_media.capture_macro(end)
    with ThreadPoolExecutor(max_workers=3) as pool:
        for symbol in symbols:
            prices = pool.submit(dq_panel_market.collect, symbol, end)
            filings = pool.submit(dq_sec.collect, symbol, end, cik=mapping[symbol], user_agent=contact)
            media = dq_media.collect(symbol, end, macro=macro)
            yield dict(market=prices.result(), sec=filings.result(), media=media)


def review(root, bundle):
    result = evaluate(bundle)
    card = result["card"]
    market, media = bundle["market"], bundle["media"]
    folder = root / card["symbol"] / card["day"]
    folder.mkdir(parents=True, exist_ok=False)
    for key, doc in (("inputs", bundle), ("review", result), ("card", card)):
        save(folder / (key + ".json"), doc)
    (folder / "quality.md").write_text(markdown(result), encoding="utf-8")
    breadth = media["social"]["breadth"]
    return dict(symbol=card["symbol"], day=card["day"], quality=card["quality"], gate=card["gate"],
                blockers=card["blockers"], reasons=card["reasons"],
                sections={x["id"]: x["status"] for x in card["sections"]},
                publishers=len(result["prices"]["sources"]),
                checks=result.get("history_coverage", {}).get("checked", 0),
                close_conflicts=result.get("history_coverage", {}).get("conflicts", 0),
                max_ohlc_usd=result["prices"]["impact"].get("max_ohlc_usd"),
                missing=result["missing"], headlines=len(media["news"]["items"]),
                social=len(media["social"]["items"]), accounts=breadth["sample_size"],
                score=breadth["score"], macro=len(media["macro"]["items"]),
                scenarios=result["adjustments"]["evaluations"],
                exclusions=sum(a.get("reason") == "Inconsistent rows at one publisher"
                               for a in market["attempts"]))


def annual_coverage(bundle):
    packet, quarter = bundle["annual_sec"], bundle["sec"]
    symbol, cik, cutoff = quarter["symbol"], quarter["cik"], bundle["market"]["close_at"]
    error = None
    try:
        fields = dq_sec.annual_fields(packet, symbol, cik, dq_market.instant(cutoff))
    except (ValueError, KeyError, TypeError, AttributeError, OverflowError) as exc:
        fields, error = {}, str(exc)
    requests = {}
    for method in GROUPS:
        result = annual_statement(method, fields)
        requests[method] = dict(usable=bool(result["facts"]), available=list(result["facts"]),
                                missing=result["missing"])
    return dict(symbol=symbol, cik=cik, as_of=cutoff, status=packet["status"],
                period_start=packet.get("period_start"), period_end=packet.get("period_end"),
                filing=packet.get("filing"), issues=packet["issues"], adapter_issue=error, requests=requests)


def main():
    cli = argparse.ArgumentParser(description=__doc__)
    src = cli.add_mutually_exclusive_group(required=True)
    src.add_argument("--live", action="store_true")
    src.add_argument("--archive", type=Path)
    cli.add_argument("--annual-sec-archive", type=Path, help="Include separate annual filings in frozen bundles")
    cli.add_argument("--out", type=Path, required=True)
    cli.add_argument("--symbols", nargs="+", choices=dq_panel_market.SYMBOLS, default=dq_panel_market.SYMBOLS)
    args = cli.parse_args()
    if len(args.symbols) != len(set(args.symbols)):
        cli.error("Duplicate ticker")
    if args.live and args.annual_sec_archive:
        cli.error("Annual filing replay requires --archive")
    args.out.mkdir(parents=True, exist_ok=False, mode=0o700)
    inputs = live(args.symbols) if args.live else (frozen(args.archive, s, args.annual_sec_archive) for s in args.symbols)
    rows = []
    annual = []
    for bundle in inputs:
        row = review(args.out, bundle)
        if rows and row["day"] != rows[0]["day"]:
            raise ValueError("Mixed sessions in panel")
        rows.append(row)
        if "annual_sec" in bundle:
            annual.append(annual_coverage(bundle))
        print(row["symbol"], row["quality"], row["blockers"], flush=True)
    counts = Counter(x["quality"] for x in rows)
    save(args.out / "panel.json", dict(counts=counts, symbols=len(rows), rows=rows))
    if annual:
        yearly = Counter(r["status"] for r in annual)
        usable = {method: sum(r["requests"][method]["usable"] for r in annual) for method in GROUPS}
        save(args.out / "annual-coverage.json", dict(counts=yearly, usable=usable, symbols=len(annual), rows=annual))
    print(counts)


if __name__ == "__main__":
    main()
