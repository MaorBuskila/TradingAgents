# v22.8.3 · Closing prices on a fixed 50-stock panel

Run from a development checkout after installing the project and `scripts/requirements-dq.txt`. The collector uses public HTTP reads and returns in-memory data. It does not change the original three-symbol collector. There is no scheduler, trade, site update or database write.

```python
from datetime import datetime, timezone
from tradingagents.dataflows.dq_panel_market import SYMBOLS, collect, verify_crosscheck

packet = collect(SYMBOLS[0], datetime.now(timezone.utc))
history = verify_crosscheck(packet)
print(packet["symbol"], packet["day"], history["checked"], history["status"])
```

The reviewed cohort is the ordered `SYMBOLS` constant, with 50 named US listings on two exchanges. It includes NVDA, MSFT, AAPL, CRH and CTSH. It is a development test set, with no claim of random selection, delisted-stock coverage or investable portfolio returns.

## Collection and scope

* The XNYS calendar selects the last regular close at the requested cutoff and 370 preceding sessions, including exchange holidays and shortened days. Times must include a zone. Record the receipt time separately from the cutoff. A later HTTP receipt cannot prove point-in-time availability.
* Read whole USD daily OHLCV rows. Yahoo Finance must echo the ticker, currency and exchange time zone. Its most recent regular-market timestamp must fall between the requested close and receipt. It is first in the provisional diagnostic order. ChartExchange uses a venue-specific canonical URL and symbol label. Investing.com is available on a mapped subset and must match the canonical page, symbol, venue and currency.
* The two Stock Analysis history queries request different ranges at one publisher. If that publisher supplies conflicting target rows beyond USD 0.015 on any OHLC field, withhold both rows from current-price voting. Preserve their data and the reason under `attempts`. A duplicate agreeing query never adds another vote. A range parameter alone does not establish the actual number of returned sessions. The issuer-specific endpoint may omit the ticker in the payload.
* At most one current bar per publisher enters the downstream price and indicator review. Page publishers can share upstream data. The number of publishers never proves agreement. For sources without a vendor market timestamp, the collection clock alone cannot exclude cached intraday quotes. Always inspect the downstream gate, the retained conflicts and the receipt times.
* The input history remains a complete series from a single publisher. When available, compare each earlier Stock Analysis close against Yahoo Finance, falling back to ChartExchange and then Investing.com only if the earlier source lacks a usable row for that date. Never replace a disagreement with another source, combine fields or fill a missing row in the primary input. The comparison is strictly about prior closes. It does not verify historical highs, lows, volumes or corporate-action adjustments.
* The comparison records preserve the peer row, source, date, primary close and difference. `verify_crosscheck` checks the receipt identities and dates, then recomputes all comparisons. It raises on inconsistencies. Use a separately verified archive digest for integrity because a normalized packet cannot authenticate itself.

## December 23, 2026 development exercise

The session cutoff was 21:00 UTC. Final HTTP receipts spanned 21:25:49 through 21:28:21 UTC. Yahoo's regular-market timestamps ranged from 21:00:00 through 21:04:04 UTC. The assessment is a post-close reconstruction. The 50 tickers each had two or three candidate publishers, for 122 submitted rows. For 30 symbols the two Stock Analysis endpoints disagreed on the current session, and their candidate rows were withheld. In particular NVDA had materially different OHLC values depending on the range. Its historical rows still met the continuity requirements.

Yahoo had no usable December 22 OHLCV row across the sample. Across 18,500 prior sessions, 18,450 closes were checked against Yahoo, 39 against ChartExchange and 11 against Investing.com. All matched within the specified USD 0.015 tolerance. The largest absolute gap was about USD 0.00502. This does not clear the December 23 price gate. The separate December 22 reconstruction uses the same retrospective receipts and must retain their actual timestamps.

Run the hermetic tests with `PYTHONPATH=. python -m pytest -q tests/test_dq_panel_market.py`.
