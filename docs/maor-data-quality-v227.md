# TradingAgents v22.7 · Data quality review

The development path is opt-in. It does not schedule work, publish a site, alter existing NVDA inputs or write to the memory ledger. It cannot authorize an order or a backtest. The three supported symbols in this pilot are NVDA, MSFT and AAPL.

## Running the review

Use Python 3.12 with the project's normal dependencies in the development checkout. Install the collector dependencies and choose one input mode. Every command requires a **new output directory**. Keep receipt directories private and outside version control.

```sh
python -m pip install -r scripts/requirements-dq.txt

# Frozen SEC documents, normalized bar receipts and normalized public feeds
PYTHONPATH=. python scripts/dq_v227.py --archive "$ARCHIVE" --out "$REVIEW"

# Alternatively, check a single trusted normalized packet offline
PYTHONPATH=. python scripts/dq_v227.py --inputs "$PACKET" --out "$SECOND_REVIEW"

# Optional fresh collection. Set SEC_USER_AGENT to your organization and contact email.
PYTHONPATH=. python scripts/dq_v227.py --live --symbols NVDA MSFT AAPL --out "$NEW_REVIEW"
```

The archive layout is `market/SYMBOL.json`, `news/SYMBOL.snapshot.json` and `sec/` with raw files and a digest manifest. Offline replay never fetches missing evidence. Live collection reads public sources concurrently per symbol and processes symbols serially. Yahoo, Nasdaq, Stock Analysis, ChartExchange and Investing.com may be delayed or unavailable. Respect provider access terms. The caller is responsible for aggregate SEC request limits.

Read `$REVIEW/SYMBOL/YYYY-MM-DD/`. The date is the last completed regular US session at the requested publication cutoff. The folder contains normalized inputs, a recomputed review, a compact card and a Markdown report. The review's market timestamp records actual collection. The publication cutoff filters media and SEC acceptance times. A later reconstruction cannot establish what a provider had published to its clients at that instant.

## What is checked

1. [Financial facts](dq-sec.md) retain filing IDs, units, reporting periods and derivation. The two SEC formats represent one issuer. Missing standalone capital spending remains unknown even if a combined figure is available.
2. [Price differences](dq-prices.md) retain each valid regular-session USD row. Test each field at USD 0.015 before evaluating RSI, MACD, ATR, moving averages, Sniper and price levels. An optional `position` or `levels` in the input packet exercises stop or level sensitivity. No user positions are inferred.
3. Dividends, splits and spin-offs use explicit terms. Automatic checks use Yahoo terms and the Stock Analysis adjusted series when available. The independent spin-off reconstruction needs supplied child prices. Multiple matching methods within 0.05 basis points stay partial. Arithmetic alone cannot prove the provider's policy.
4. [News and social data](dq-news.md) keep publication times and group syndicated headlines. A score requires at least five distinct authors with explicit single-stock labels in 24 hours. The resulting sample covers only Stocktwits.
5. Quality is broken down by dimension. The last completed XNYS session accounts for weekends, holidays and early closes. A card expires at the next close, 36 hours from the market close or 24 hours from the requested cutoff, whichever occurs first. Financial periods older than 135 days are flagged. Recent news coverage uses 48 hours. Publisher and platform counts approximate independence. Common upstream data remains possible.
6. On missing, late, inconsistent or invalid rows, try additional publishers without mixing fields. A provider with no current quote may still supply a validated prior series. Compare 370 prior session closes from two sources. A conflict in those closes, missing corroboration, unresolved adjustments, failed or stale filings, unusable news or a failed price check keeps the review at `wait`. Incomplete noncritical evidence remains visible. A clean technical pass alone never clears the combined review.
7. Set `TRADINGAGENTS_DQ_DIR` to the absolute review directory for a local development API process. The ticker detail page reads the latest card. Agent reports request the exact ticker and session and label the snapshot as a separate check. The API projects only the card, never full inputs. Without a matching local file it returns null. It has no collector or write endpoint.

## Isolated agent verification

Pass `--quality-inputs "$REVIEW/NVDA/2026-12-22/inputs.json"` to `python -m tradingagents.graph.verify_run NVDA --day 2026-12-22` for an explicit, isolated graph review. A live model run requires a configured provider and may cost money. The normal ChatGPT worker queue is also supported. No external model is required for the test suite. The review path checks symbol, day, isolated paths, disabled memory and disabled checkpoints. It rejects external price overrides. It restricts fields and headlines to closing time, recalculates the in-window social sample and marks unavailable global coverage. All roles receive quality instructions. The manager withholds an executable decision and logs its reasons. A completed withheld run exits with code 2. The summary in the run log includes the separately timed review.

## Verification on December 23, 2026

The public-data sample had a 17:00 UTC publication cutoff and a December 22 closing session. Market receipts were captured around 18:21 UTC on December 23. Nasdaq returned 503 and Yahoo's target OHLCV row was empty for all three. The remaining three publishers supplied usable quotes for each symbol. The two prior histories agreed on all 1,110 closes within the stated tolerance. Replacing the history source across 18 quote and history combinations left the tested decision states unchanged.

| Symbol | Maximum OHLC spread in USD | Unambiguous dividend methods | Required SEC fields | Unique headlines | Public posts | Eligible authors |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| NVDA | 0.005 | 3/6 | 6/8 | 81 | 76 | 9 |
| MSFT | 0.000 | 4/6 | 8/8 | 93 | 44 | 3 |
| AAPL | 0.010 | 3/6 | 8/8 | 73 | 41 | 5 |

All three latest price checks passed. All three reviews stayed at Wait because eight of 18 dividend adjustments fit more than one convention. The separate CRH example remains partial. A divisor using 75% of the declared amount fits one series, but the provider's method is unconfirmed. In a separate archived NVDA comparison, a hypothetical stop at USD 133.90 changed the exit outcome across quotes even when the default Sniper state was unchanged.

The native NVDA graph was exercised on the new real packet with deterministic model doubles. All 12 role audits were recorded, and the unavailable global news tool remained a gap. This was an isolated wiring test. Local UI verification used the actual cards, mocked surrounding APIs and Chromium at 390 and 1280 pixels. The FastAPI route was also exercised directly.

```sh
PYTHONPATH=. python -m pytest -q -m 'not integration'
cd frontend
npm ci
npm run build
```

The development suite passed 567 tests and 42 subtests with eight external integration cases deselected. No private receipts, account data, queue artifacts or generated reports are included in Git.
