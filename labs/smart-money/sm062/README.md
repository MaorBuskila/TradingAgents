# SM-006.2 | Extended replay and isolated paper ledger

Branch-only research. [Results](results.tsv), [period coverage](coverage.tsv), [manager picks and weights](allocation.tsv), [candidate evidence](evidence.tsv), [initial simulation targets](targets.json).

## Interpretation

Same 100 CIKs as SM-006.1. This is a backward extension of a later-selected cohort and is subject to survivorship bias. 98 CIKs appear in the legacy segment. Across 54 reporting quarters there are 5,124 filing versions, including late amendments. The first comparison is 2013 Q3 vs Q2. The dynamic rule starts Nov 20 2015 after eight prior cycles. No deployment or broker integration. No verified persistent excess return.

As of day 50 after each quarter end, resolve 13F versions via the prior strict book function. Reject reviewed or ambiguous versions. Pick each manager's largest by reported value among positive share increases in existing equity positions. Exclude quarter splits when detected and missing quotes. On the following session close weight active picks equally. For dynamic selection require at least four prior active cycles in the last eight. Rank by compounded returns through the previous session including 10 bp each side, zero return when inactive. Select up to ten current candidates. Duplicate votes accumulate before caps, excess stays in non-interest-bearing cash. Classifications and historical symbol links are retrospective. Selection depends on usable quotes, including entry availability. This can bias realized results.

Compare equal votes with dynamic selection, 10% security and 25% sector limits at entry, 70% and 50% scaling of those limits, higher fees, broad index and buy-and-hold SPY, plus equal-weight top three available US sector ETFs by 252-session momentum skipping the latest 21 sessions. Full quarterly refresh costs 10 bp each side on active positions, including final liquidation. Benchmark series are frictionless. Annualized Sharpe uses daily returns with zero cash rate. The parent bootstrap uses 5,000 paired 21-session blocks of realized returns, without re-running stops in resampled paths. No correction for selecting variants. Costs and timing of the prospective ledger differ from the historical full refresh approximation.

The 70% variant without a stop returned 240.36% with 25.49% drawdown vs 330.50% for the total return index. The one-way 20% closing stop at the next close locked cash on 2020-03-17. No subsequent re-entry under this rule. The 30% objective is not a guarantee. The forward ledger is a fresh simulation, not a continuation of a locked historical account.

## Sources and checks

Python 3.12, NumPy. Run python -B -m unittest here. Frozen summaries render offline via python -B render.py /tmp/Smart-Money-SM006-2.html. The editorial text applies to this snapshot only.

1. history.py CACHE uses [55 SEC archives](archives.tsv) and the parent 100-manager input. Never apply an amendment before its filing date. For earlier N-PORT identifiers supplement the prior Q3 crosswalk via the same sm061/nport.py on 2019–2021 Q4 ZIPs (nport.sha256). Run candidates.py EARLY_DIR LATE_DIR using per-year TSVs. The trading signal requires the same CUSIP in adjacent filings.
2. quotes.py CACHE takes lookup symbols, SPY, ^SP500TR and sector ETFs from stdin. Match Yahoo chart response hashes against sources.tsv. For Stock Analysis supplements run delisted.py ALT --fetch. Independent identities require matching CUSIP with at least two quarter anchors and 80% agreement within 2.5%. The five-year secondary windows include quote outages and delistings. See delisted.tsv. Revisions may change provider output. Vendor price caches are not committed.
3. replay62.py CACHE ALT regenerates the snapshot in a clean checkout. Of 3,152 candidates, 2,634 use primary data and 69 use secondary data. 359 price gaps, five identity mismatches and 85 split cases were omitted. Four secondary paths terminate early. Freeze the last available quote as an explicit proxy. A 50% haircut stress on these four did not change the capped path because none was selected. Merger payments and delisting returns remain incomplete. No claim that this is an investable historical universe.

## Forward pilot

The live simulation state is a separate private Library file, Smart-Money-Paper.json. Never write to a trading account. Do not initialize twice. The initial target uses 70% of the most recent capped quarterly weights as of the Dec 24 close, executed no earlier than the Dec 28 close. No retroactive November fill. The 63% allocation is nine 7% positions. Keep idle funds as cash. The paper ledger uses fractional simulated USD holdings and turnover-based fees.

Use mark.py LEDGER on a working copy after 18:00 New York time. It applies consecutive complete daily closes and corporate actions, refusing ambiguous missing prices or a catch-up across a subsequent split. A 20% closing drawdown queues full liquidation for the next close and locks new entries. Paper and historical records are independent. Only replace the designated ledger with an expected-version check after successful replay. No strategy edits, automatic re-entry or automatic quarter rollover. New target review is due Feb 19 2027. Calendar table ends in 2028. Holiday changes, restructurings and missing data require review.
