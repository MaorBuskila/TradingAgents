# v22.7 · News and public discussion coverage

This opt-in data flow uses anonymous public requests. It does not send content to an LLM or invoke the live research graph. A sample covers a rolling interval ending at a zoned cutoff. For a closing-price study give the exact session close as the cutoff. Using a later intraday timestamp may include post-close coverage.

## Use

```python
from tradingagents.dataflows.dq_news import capture, collect

cutoff = "2026-12-23T17:00:00Z"
snapshot = capture("NVDA", cutoff, days=7)
result = collect("NVDA", cutoff, days=7, snapshot=snapshot)
```

A direct call to `collect` without a snapshot performs the same two steps. The optional `fetch` callable receives a URL and returns bytes. It is mutually exclusive with a snapshot in `collect`. Save trusted snapshots privately and pin their hashes separately. The collector checks source, symbol, window and timestamps during replay. It cannot authenticate a supplied snapshot or reconstruct the original response from its digest. Run `python -m pytest -q tests/test_dq_news.py` from the checkout for offline tests.

## Source and time controls

* Two feeds supply headlines, Google News RSS and Yahoo Finance Search. Google links can be publisher redirects. Each retained headline has a publisher, family proxy, source link, publication time and age. Headlines are capped at twenty words. The collector ignores story bodies.
* Public Stocktwits messages, [Mastodon hashtag posts](https://docs.joinmastodon.org/methods/timelines/) and [Hacker News comments](https://hn.algolia.com/api) populate a separate discussion section. The post URL, hashed author key, content fingerprint, timestamps and any eligible label are retained. Post URLs may identify an account. No comment text is stored.
* Each feed uses a single bounded page. For an older cutoff, the public Stocktwits symbol page supplies a dated message ID for the stream's maximum cursor. This auxiliary lookup supplies no votes. At most six requests are made per ticker. The public page schema can change. Denials, timeouts and malformed responses are visible in source diagnostics. There is no login, paid API, retry loop or permission workaround.
* The inclusive UTC interval excludes future publications and known later edits. Collection time is recorded independently. Publication metadata can be revised and some feeds lack reliable edit timestamps. The output always declares `point_in_time_verified=false`. A retrieval after the cutoff is explicitly flagged. Do not treat these snapshots as historical model features.
* An article or post must mention the ticker or a configured alias. This is a text filter. The three included aliases are Nvidia, Microsoft and Apple. A passing mention may be incidental. Results can miss material when pagination is shallow, source search is sparse or a company is known under another name.

## Interpretation

A headline cluster joins canonical URLs, equal normalized headlines and near matches that preserve numbers and selected directional terms. The near-match threshold is a word-set intersection over union of at least 0.85 or a character sequence ratio of at least 0.93, with six or more words per headline. The earliest retained publication represents the cluster and the remaining links are preserved as copies. For discussions, equal URLs or equal normalized text fingerprints collapse duplicates. Reposts, links, automated accounts and deleted content may be imperfectly identified. Both false merges and unrecognized syndication remain possible.

The news section uses `verified` for coverage from both feeds after merging, with at least two named publisher families in the last 48 hours. This describes metadata coverage only. A normalized publisher family combines known aliases such as MarketWatch and Barron's. Social families count distinct platforms. The `independent_sources` counts are proxies. They cannot establish ultimate ownership, underlying reporting independence or factual accuracy.

The only directional measure uses explicit Bullish and Bearish labels on direct Stocktwits posts tagged with exactly the target stock. Count at most one recent label per distinct account, keeping its latest eligible labelled post in the past 24 hours. The score is (bullish − bearish) / (bullish + bearish). Fewer than five eligible authors gives a null score. Contradictory labels for the same URL produce a conflict and withhold the score. Any score remains partial because it describes a single-platform sample. No classifier guesses a stance from a headline, comment or aggregate mood.

Overall status is blocked without usable coverage, conflict on a contradictory label, and partial for the scoped or insufficient sentiment sample. Inspect issues, per-feed rejection counts, publication bounds, sample size and source families before using any metric. The fixed one-page policy does not estimate market-wide opinion or even all posts for the day.
