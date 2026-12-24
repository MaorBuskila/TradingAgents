"""Save public price API payloads for offline US stock-panel replay."""
import argparse
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timezone
from hashlib import sha256
import json
from pathlib import Path
from time import sleep
from urllib.parse import quote

import requests

from tradingagents.dataflows.dq_panel_market import SYMBOLS


def now():
    return datetime.now(timezone.utc).isoformat()


def urls(provider, symbol):
    ticker = quote(symbol, safe="")
    if provider == "stockanalysis":
        for window in ("5Y", "2Y"):
            yield window, f"https://api.stockanalysis.com/api/symbol/s/{ticker}/history?range={window}"
    elif provider == "yahoo":
        yield "2y", (f"https://query1.finance.yahoo.com/v8/finance/chart/{ticker}"
                     "?range=2y&interval=1d&events=div%2Csplits")
    elif provider == "nasdaq":
        yield "20", f"https://api.nasdaq.com/api/quote/{ticker}/historical?assetclass=stocks&limit=20"


def capture_provider(root, provider, symbols, *, delay=1.0):
    failures = 0
    with requests.Session() as session:
        session.headers.update({"User-Agent": "Mozilla/5.0", "Accept": "application/json"})
        for symbol in symbols:
            for window, url in urls(provider, symbol):
                attempt = dict(symbol=symbol, provider=provider, range=window, url=url, started_at=now())
                filename = f"{provider}-{symbol}-{window}"
                stop = False
                try:
                    with session.get(url, timeout=(6, 12), allow_redirects=False, stream=True) as response:
                        answer = bytearray()
                        for chunk in response.iter_content(1 << 16):
                            answer.extend(chunk)
                            if len(answer) > 12_000_000:
                                raise ValueError("Oversize API response")
                        attempt.update(status=response.status_code, fetched_at=now(),
                                       content_type=response.headers.get("Content-Type"),
                                       sha256=sha256(answer).hexdigest(), payload=f"{filename}.body")
                        (root / attempt["payload"]).write_bytes(answer)
                        stop = response.status_code in (401, 403, 429)
                        failures = 0 if response.ok else failures + 1
                except (requests.RequestException, ValueError) as exc:
                    attempt.update(error=type(exc).__name__, fetched_at=now())
                    failures += 1
                (root / f"{filename}.json").write_text(json.dumps(attempt, indent=2)+"\n",
                                                        encoding="utf-8")
                if stop or failures >= 3:
                    return provider, symbol, "stopped after provider failures"
                sleep(delay)
    return provider, len(symbols), "completed"


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--output", type=Path, required=True)
    parser.add_argument("--symbols", nargs="+", choices=SYMBOLS, default=SYMBOLS)
    args = parser.parse_args()
    if len(args.symbols) != len(set(args.symbols)):
        parser.error("Repeated ticker")
    args.output.mkdir(mode=0o700, parents=True, exist_ok=False)
    providers = ("stockanalysis", "yahoo", "nasdaq")
    with ThreadPoolExecutor(max_workers=len(providers)) as executor:
        for result in executor.map(lambda p: capture_provider(args.output, p, args.symbols), providers):
            print(*result, flush=True)


if __name__ == "__main__":
    main()
