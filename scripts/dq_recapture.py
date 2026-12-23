"""Read-only follow-up on a saved session. No network, site, or trade operations."""
import argparse
from collections import Counter
from datetime import datetime, timezone, timedelta
from decimal import Decimal
import json
from pathlib import Path
import re
from zoneinfo import ZoneInfo

from tradingagents.dataflows import dq_prices
from tradingagents.dataflows.price_quality import FIELDS, TOLERANCE, parse_row, validate_bar

DAY = "2026-12-23"
NY = ZoneInfo("America/New_York")
SA, CX, YF, INV = "Stock Analysis", "ChartExchange", "Yahoo Finance", "Investing.com"


def load(path):
    return json.loads(path.read_text(encoding="utf-8"))


def instant(value):
    x = datetime.fromisoformat(value.replace("Z", "+00:00"))
    if x.tzinfo is None:
        raise ValueError("missing timezone")
    return x.astimezone(timezone.utc)


def later_stamp(day, t):
    return datetime.strptime(day + " " + t + " PM", "%Y-%m-%d %I:%M:%S %p").replace(tzinfo=NY).astimezone(timezone.utc)


def diff(a, b):
    return {k: abs(Decimal(str(a[k]))-Decimal(str(b[k]))) for k in FIELDS}


def historical_check(row, history):
    prior = next((v for v in history if v["date"] == row["date"]), None)
    if prior is None or diff(row, prior)["close"] > TOLERANCE:
        raise ValueError("previous-close mismatch")


def yahoo_rows(path):
    result = []
    for line in path.read_text().splitlines():
        s, seen, regular, after, *v = line.split("|")
        if len(v) != 14 or v[-2:] != ["true", "true"]:
            raise ValueError("unconfirmed Yahoo instrument/currency")
        def row(fields, day):
            o,h,l,c,a,volume = fields
            return dict(date=day,open=float(o),high=float(h),low=float(l),close=float(c),adj_close=float(a),volume=int(volume))
        result.append(dict(symbol=s,source=YF,url=f"https://finance.yahoo.com/quote/{s}/history/",
                           retrieved_at=seen,close_header=regular,after_hours=after,
                           quote=row(v[:6], DAY), prior=row(v[6:12], "2026-12-21"),
                           surface="browser history table"))
    return result


def parse_page(r, day, history, old_market):
    source, sym = r["source"], r["symbol"]
    if r.get("error"):
        raise ValueError(r["error"])
    evidence = r["evidence"]
    text = "\n".join(evidence)
    if source == SA:
        if not re.search(r"\b"+re.escape(sym)+r" · Real-Time Price · USD", text):
            raise ValueError("unconfirmed stock analysis instrument")
        if not re.search(r"At close: Dec 23, 2026, 4:00 PM EST", text, re.I):
            raise ValueError("no explicit target close status")
    elif source == CX:
        if not re.search(r"\b"+re.escape(sym)+r" Historical Prices", text):
            raise ValueError("unconfirmed chart exchange instrument")
        if not re.search(r"At Close Dec 23, 2026 (?:3:59:[0-5]\d|4:0[0-4]:[0-5]\d) PM EST", text, re.I):
            raise ValueError("no explicit target close status")
    elif source == INV:
        if r["url"] not in [a.get("url") for a in old_market["attempts"] if a["source"] == INV] or "Currency in USD" not in text:
            raise ValueError("unconfirmed investing instrument/currency")
        if sym == "CRH" and "ADR" in " ".join(r.get("meta", [])):
            raise ValueError("ambiguous ADR label; listing identity not independently verified")
        if "Closed·" not in text:
            raise ValueError("no explicit closed status")
    else:
        raise ValueError("unsupported source")
    row = parse_row(source,evidence,day)
    historical_check(parse_row(source,evidence,"2026-12-22"), history)
    # Capture page-display after-hours quote time as evidence of page currency, not a daily-bar revision timestamp.
    match = re.search(r"After-hours:? Dec 23, 2026,? (\d+:\d+(?::\d+)?) PM EST", text, re.I)
    if match:
        stamp = match[1] + (":00" if match[1].count(":")==1 else "")
        after = later_stamp(day, stamp).isoformat()
    else:
        after = None
    return row, after


def normalize(r, history, old_market):
    source = r["source"]
    seen = instant(r["retrieved_at"])
    if seen <= instant(old_market["captured_at"]):
        raise ValueError("not a later receipt")
    if source == YF:
        if r.get("surface") != "browser history table":
            raise ValueError("no browser observation")
        reg = later_stamp(DAY, r["close_header"])
        if not instant(old_market["close_at"]) <= reg <= seen:
            raise ValueError("invalid Yahoo closing timestamp")
        historical_check(r["prior"], history)
        bar = r["quote"]
        after = later_stamp(DAY,r["after_hours"]).isoformat()
    else:
        bar, after = parse_page(r, DAY, history, old_market)
    validate_bar(bar)
    if bar["date"] != DAY:
        raise ValueError("wrong session")
    result = dict(bar,source=source,family=source,symbol=r["symbol"],currency="USD",basis="raw",session="regular",
                  fetched_at=seen.isoformat())
    newer = (after is not None and instant(old_market["captured_at"]) < instant(after) <= seen)
    return result, dict(page_quote_at=after, page_time_after_baseline=newer,
                        precision="rounded volume" if source==INV else "as displayed (OHLC rounded to cents)")


def price_result(bars, history, symbol, captured):
    result = dq_prices.assess(bars,history,symbol=symbol,day=DAY,as_of=captured)
    # This follow-up never promotes a trade or whole research packet.
    return {**result, "actionable":False}


def classify(old, new, common, common_before):
    if old["status"] != "conflict":
        return "new_conflict" if new["status"]=="conflict" else "previously_nonconflicting"
    if new["status"]=="conflict":
        return "persistent_in_recapture"
    if new["status"]=="verified":
        if common_before and common_before["status"]=="conflict" and common and common["status"]=="verified":
            return "resolved_on_common_publishers"
        return "apparent_pass_changed_coverage"
    return "not_retested_to_resolution"


def run(baseline, pages, yahoo, out):
    pages = load(pages)
    observations = [r for r in pages if r["source"] != YF]+yahoo_rows(yahoo)
    assert len({(r["symbol"],r["source"]) for r in observations}) == len(observations)
    results=[]
    for path in sorted((baseline/"market").glob("*.json")):
        old_market = load(path); symbol=old_market["symbol"]
        if old_market["day"] != DAY:
            raise ValueError("wrong baseline session")
        baseline_review=load(baseline/"cards"/symbol/DAY/"review.json")["prices"]
        history=old_market["series"]["Stock Analysis"]
        old=price_result(old_market["bars"],history,symbol,old_market["captured_at"])
        for key in ("status","gate"):
            if old[key] != baseline_review[key]:
                raise ValueError(f"baseline divergence {symbol} {key}: {old[key]} vs {baseline_review[key]}")
        if old["impact"]["changed"] != baseline_review["impact"]["changed"]:
            raise ValueError(f"baseline sensitivity divergence {symbol}")
        accepted=[]; attempts=[]
        for r in sorted((r for r in observations if r["symbol"] == symbol),key=lambda r:r["source"]):
            attempt=dict(source=r["source"],url=r["url"],retrieved_at=r["retrieved_at"])
            try:
                bar, freshness=normalize(r,history,old_market)
                accepted.append(bar); attempt.update(status="accepted",quote=bar,**freshness)
            except (ValueError, KeyError, IndexError, ArithmeticError) as e:
                attempt.update(status="unavailable",reason=str(e))
            attempts.append(attempt)
        # The diagnostic time is the latest actual retrieval, not a claim that every source was refreshed then.
        capture=max(instant(r["retrieved_at"]) for r in attempts).isoformat()
        new=price_result(accepted,history,symbol,capture)
        prior_map={r["source"]:r for r in old_market["bars"]}
        new_map={r["source"]:r for r in accepted}
        common_keys=sorted(prior_map.keys() & new_map.keys())
        common=None
        common_before=None
        if len(common_keys)>=2:
            common=price_result([new_map[k] for k in common_keys],history,symbol,capture)
            common_before=price_result([prior_map[k] for k in common_keys],history,symbol,old_market["captured_at"])
        revisions={k:{"ohlc_delta":{n:float(v) for n,v in diff(prior_map[k],new_map[k]).items()},
                      "volume_delta":new_map[k]["volume"]-prior_map[k]["volume"]}
                   for k in common_keys}
        results.append(dict(symbol=symbol,day=DAY,baseline_captured_at=old_market["captured_at"],recapture_at=capture,
                            original_status=old["status"],original_gate=old["gate"],original_changed=old["impact"]["changed"],
                            original_sources=old["sources"],original_bars=old_market["bars"],original_impact=old["impact"],
                            recapture=new,common_publishers=common_keys,common_before=common_before,common_recapture=common,
                            classification=classify(old,new,common,common_before),revisions=revisions,attempts=attempts,
                            trade_authorized=False,overall_gate_changed=False))
    if len(results)!=50:
        raise ValueError("incomplete frozen panel")
    doc=dict(day=DAY,tolerance_usd=float(TOLERANCE),baseline_regression=50,
             counts=dict(Counter(r["classification"] for r in results)),
             new_status=dict(Counter(r["recapture"]["status"] for r in results)),
             old_status=dict(Counter(r["original_status"] for r in results)),
             priority=[r["symbol"] for r in results if r["original_changed"]],
             priority_still_sensitive=[r["symbol"] for r in results if r["original_changed"] and r["recapture"]["impact"]["changed"]],
             all_new_sensitive=[r["symbol"] for r in results if r["recapture"]["impact"]["changed"]],
             rows=results)
    with out.open("x") as f:json.dump(doc,f,allow_nan=False,indent=2)
    return doc


if __name__=="__main__":
    cli=argparse.ArgumentParser(description=__doc__)
    cli.add_argument("--baseline",type=Path,required=True)
    cli.add_argument("--pages",type=Path,required=True)
    cli.add_argument("--yahoo",type=Path,required=True)
    cli.add_argument("--out",type=Path,required=True)
    a=cli.parse_args()
    d=run(a.baseline,a.pages,a.yahoo,a.out)
    print({k:v for k,v in d.items() if k!="rows"})
