# SM-006 | Filing-date replay

Isolated research, no engine bindings. This is a retrospective screen, not actual manager performance. See [strategy results](strategies.tsv), [manager ranking](managers.tsv), [horizons](horizons.tsv), [signal ledger](events.tsv), [daily paths](nav.tsv) and [pooled intervals](intervals.tsv).

The S&P 500 total return index gained 66.28% across 1,250 sessions from 2022-01-03 to 2026-12-24. Its daily return correlation with SPY adjusted close was 0.99853. Only 8 of 26 rated top-three imitations beat the index. Net4 reached +343.12% with a 56.80% drawdown, seven single-security cycles and a 42.91% loss in the 2026 segment. Capping each security at 20% at rebalance lowered the full-window gain to 97.42%. The cap is a post-hoc sensitivity test.

## Timing and selection

- Use frozen parent SEC cohort at bf7da016. Twenty reporting quarters from 2021 Q4 through 2026 Q3. Order original filings by official filing date. Use only public versions as of each cutoff. Exclude any then-observed REVIEW or ambiguous same-day group. Apply restatements and additions prospectively when rebuilding the prior report. No separate trades on amendments.
- 570 possible adjacent pairs, 483 clear filing checks, 481 with positive equity positions in both quarters. Matrix has two empty recent equity reports. Each manager acts on the first session close strictly after the filing day. Pool decisions use day 50 after quarter end then next session close. All initial filings in this sample arrived by day 50. These are historical release dates with conservative execution lag, not intraday dissemination timestamps.
- Top3 uses the largest up to three eligible disclosed equity positions by reported value, equal weight. New uses the largest currently held new position. Increase uses the largest currently held position whose share count rose from a positive prior count. Dip additionally requires a negative quarter adjusted return, skipping the first change because the earlier close precedes the price window. No reselection after exclusions.
- Joint3 pools securities with at least three new holders. Net4 requires increases less decreases of at least four, including appearances and disappearances. Pool securities have equal weights. Net4Cap pads to at least five slots with the index. Other strategies allocate equal starting capital to 30 independent sleeves and let them drift. Reset each sleeve on the next base filing, even if rejected. No active selection defaults to the index.
- Check SEC list continuity on changes and exclude detected quarter splits for change signals. No full merger or delisting reconstruction. Missing prices use index exposure for the affected slot. Event studies omit unavailable prices. No borrowing, shorting or tax. Stock entry and exit each cost 10 bp, including liquidation at cutoff and full refreshes. Index exposure is frictionless. Sharpe uses daily returns, zero cash rate and sqrt(252). Drawdown uses daily closing wealth. CAGR uses 1,816 elapsed days.
- Horizons are calendar days from execution to the first session on or after the target. Each individual priced pick is one observation, net of costs against matching index dates. Results overlap and are not independent. The pooled interval ledger uses closing NAV on boundary dates and can include adjacent entry costs.

## Data and reproducibility

Use Python 3.12 and NumPy. Run from this directory.

    python -B -m unittest
    python -B render.py /tmp/Smart-Money-SM006.html
    cut -f2 symbols.tsv | (cat; echo '^SP500TR SPY') | python -B fetch.py /tmp/quotes6
    python -B replay.py /tmp/quotes6

Use a fresh checkout for refresh. Raw vendor quotes stay outside Git. Compare response hashes in sources.tsv. Provider revisions or changed availability can change results. The stored TSVs reproduce the report offline. The HTML includes commentary for this run only.

- [SEC](https://www.sec.gov/data-research/sec-markets-data/form-13f-data-sets) archive input in ../sec. Lists use https://www.sec.gov/files/investment/13flist2026q3.pdf with quarter substituted. Convert 20 PDFs via pdftotext -layout to YYYYqN.txt beside corresponding PDFs. Run prepare.py with the folder argument. lists.tsv stores PDF hashes and absent candidate IDs.
- symbols.tsv uses SEC N-PORT Q3 archives for 2022–26. Join FUND_REPORTED_HOLDING to IDENTIFIERS on holding ID, USD share units, most frequent ticker with at least two votes and 80% agreement, latest qualifying year. q3.zip means 2026. nport.sha256 records archive hashes. This is a retrospective identifier bridge, not vintage membership or an investment signal.
- Yahoo Finance chart requests are specified in fetch.py. Prices are adjusted closes. 68/1593 Top3 slots lack usable quotes. Exclude rankings below 12 priced quarters or 80% slot coverage. The 30-manager cohort is selected for continuous reporting, introducing survivorship bias. Symbol changes, unavailable delisted names, incomplete corporate-action data and revised histories limit inference. No independent holdout. Require vintage security master, delisting returns, risk-matched controls and forward validation before deployment.
