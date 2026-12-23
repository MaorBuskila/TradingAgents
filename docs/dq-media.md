# v22.8.2 · Dated macro headlines and public direction labels

This opt-in collector covers the 50 issuers in `dq_media.NAMES`. The mapping includes the primary exchange used for the public ideas page. Match ambiguous symbols such as V and MA using a cashtag, an exchange-qualified ticker, or the issuer name in headline context. Short plain tags in community searches are excluded. These filters reduce false matches. Remaining metadata may still mention a company incidentally.

## Collection

```python
from tradingagents.dataflows import dq_media

cutoff = "2026-12-23T21:00:00Z"
shared = dq_media.capture_macro(cutoff)
snapshot = dq_media.capture("NVDA", cutoff, macro=shared)
result = dq_media.collect("NVDA", cutoff, snapshot=snapshot)
```

Use one shared macro capture per cutoff and lookback. Treat the inputs as trusted private receipts. Replay with a snapshot performs no HTTP requests. Capture records response digests, source status, timestamps and rejection counts. A feed that fails remains a gap. The panel capture retried only timed-out feeds once, retaining their previous receipts. The normal collector makes no automatic retry.

[Government releases](https://www.federalreserve.gov/feeds/feeds.htm) and [BLS updates](https://www.bls.gov/feed/bls_latest.rss) use first-party domains and their RSS publication times. Google News supplements these with dated headlines about inflation, Treasury yields, GDP and monetary policy. Canonical URLs and matching titles collapse duplicates. Older first-party updates can remain in the seven-day window while coverage counts track 48-hour recency separately. Macro publishers may discuss the same underlying release. Coverage and the reliability of each reported claim require different checks. Publisher counts alone cannot establish independence.

## Direction labels

The [original collector](dq-news.md) reports a Stocktwits-only sample. The new `social.breadth` adds a separate comparison between two types of explicit public position labels.

* Stocktwits requires a native bullish or bearish label on a direct post tagged with one stock.
* [TradingView](https://www.tradingview.com/symbols/NASDAQ-NVDA/ideas/?sort=recent) requires an exact stock and exchange match, a public visible chart idea, a corresponding chart link and a rendered Long or Short badge agreeing with the direction field. Education and broker promotion cards are excluded. Missing or ambiguous badges contribute no vote.
* Hacker News comments and Mastodon posts count toward coverage only. Headlines and text never produce a direction vote.

Within each platform the latest eligible direction per account within 24 hours gets one vote. A tie with opposing directions at the same timestamp withholds the score. Account identities are platform-scoped hashes. There is no cross-platform person matching. Stable URLs and normalized content fingerprints reduce reposts. TradingView provides an idea title for this fingerprint, while the other sources provide post text. This can miss cross-posts and collapse distinct ideas with identical titles.

The platform mean equals the difference between positive and negative counts divided by the number of eligible accounts. Only platforms with at least five eligible accounts qualify. The combined comparison requires two qualifying platforms and gives them equal weight. An insufficient sample yields a null score. A numeric comparison stays partial because idea horizons vary, public selections are incomplete and accounts can overlap. It conveys sampled direction only and cannot clear a trading gate.

## Frozen close review

On 23 December 2026 the panel used a 21:00 UTC cutoff. The sources were retrieved after the cutoff. Publication and available edit timestamps were filtered. This reconstruction cannot establish when the provider first made the material available. The public streams use limited pages, including a dated Stocktwits pagination anchor when available.

The sample contained 3,145 headlines and 1,697 public items after per-ticker grouping. A story mentioning more than one ticker can occur in several groups. All 50 tickers had some coverage, and 48 met the news coverage checks. The shared macro sample had 70 distinct entries including three official items. Native labels from both platforms appeared for 13 symbols. Only NVDA and TSLA had five qualifying accounts on each platform. The cross-platform score was withheld on the other 48.

Run `PYTHONPATH=. python -m pytest -q tests/test_dq_media.py` in the development checkout. The accompanying private replay script compares all 50 outputs from their normalized receipts offline.
