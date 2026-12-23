"""Read-only v22.7 CLI. Run in the dev checkout with PYTHONPATH=."""
import argparse
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timezone
import json
import os
from pathlib import Path

from tradingagents.dataflows import data_quality as dq, dq_market, dq_news, dq_sec


def read(path):
    return json.loads(path.read_text(encoding="utf-8"))


def collect(symbol, archive=None):
    """One issuer at a time to bound total SEC traffic. No network in archive mode."""
    if symbol not in ("NVDA", "MSFT", "AAPL"):
        raise ValueError("This pilot supports NVDA, MSFT and AAPL")
    if archive:
        market = read(archive / "market" / f"{symbol}.json")
        end = market["as_of"]
        snap = read(archive / "news" / f"{symbol}.snapshot.json")
        sec = dq_sec.collect(symbol, end, archive=archive / "sec")
    else:
        ua = os.environ.get("SEC_USER_AGENT")
        if not ua:
            raise ValueError("Set SEC_USER_AGENT to the operator organization and contact email")
        end = datetime.now(timezone.utc).isoformat()
        with ThreadPoolExecutor(max_workers=3) as pool:
            prices = pool.submit(dq_market.collect, symbol, end)
            filings = pool.submit(dq_sec.collect, symbol, end, user_agent=ua)
            snap = dq_news.capture(symbol, end)
            market, sec = prices.result(), filings.result()
    media = dq_news.collect(symbol, end, snapshot=snap)
    return dict(market=market, media=media, sec=sec)


def save(root, bundle):
    result = dq.evaluate(bundle)
    card = result["card"]
    folder = root / card["symbol"] / card["day"]
    folder.mkdir(parents=True, exist_ok=False)
    for key, obj in (("inputs", bundle), ("review", result), ("card", card)):
        # The server reads only the final, atomically installed card.
        temporary = folder / f".{key}.tmp"
        temporary.write_text(json.dumps(obj, indent=2, allow_nan=False) + "\n", encoding="utf-8")
        temporary.replace(folder / f"{key}.json")
    (folder / "quality.md").write_text(dq.markdown(result), encoding="utf-8")
    return card


def main():
    cli = argparse.ArgumentParser(description=__doc__)
    source = cli.add_mutually_exclusive_group(required=True)
    source.add_argument("--archive", type=Path, help="Offline market, news and SEC receipts")
    source.add_argument("--live", action="store_true", help="Explicit public HTTP collection")
    source.add_argument("--inputs", type=Path, help="Review one previously normalized inputs.json offline")
    cli.add_argument("--symbols", nargs="+", default=["NVDA", "MSFT", "AAPL"])
    cli.add_argument("--out", type=Path, required=True, help="New, isolated directory")
    args = cli.parse_args()
    args.out.mkdir(parents=True, exist_ok=False)
    bundles = [read(args.inputs)] if args.inputs else (collect(s, args.archive) for s in args.symbols)
    for bundle in bundles:
        card = save(args.out, bundle)
        print(card["symbol"], card["day"], card["gate"], ", ".join(card["reasons"]))


if __name__ == "__main__":
    main()
