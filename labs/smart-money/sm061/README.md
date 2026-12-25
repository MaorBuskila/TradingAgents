# SM-006.1 | 100-manager validation

Research branch only. [Design](rules.md) · [100 reporting entities](panel.tsv) · [Ranking](ranks.tsv) · [54 paths](results.tsv) · [Walk-forward](holdout.tsv) · [Selection log](walk.tsv).

Increase gained 97.83% vs 66.28% on the S&P 500 total return index, with 23.72% observed drawdown. Its one-sided p was 0.0562, and 25.32% of simulated paths breached 30%. The 70% initial allocation variant gained 68.21%, drew down 16.65% and breached in 5.12% of resampled paths. No base rule passed the adjusted evidence test. Treat all results as exploratory.

## Data

Frozen inputs are in input.json.gz (sorted rows of CIK, report date, filing date, accession, type, review status and per-security quantities and reported values), mapping.tsv, excluded.tsv, outliers.tsv and sectors.tsv. Outputs are tab separated. Total and drawdown columns are cumulative percentages, excess and sector differences are percentage points, p and breach use a 0–1 scale. Sector gaps are meaningful for base rows only. The index has no sector comparison. _walk and _control include the index warmup, while holdout.tsv starts at the first post-training execution. The dashboard uses the latter.

- Rebuild with panel.py on a cache of the [SEC ZIPs](../sec/archives.tsv) referenced by SM-004. Input comes from archive windows through Nov 2026, covering the last scheduled decision on Nov 19. The 100 CIKs have 1,946 distinct manager-quarters, including one with an extra late base, and 2,129 versions. Do not reuse future filings to fill missing reports. No trades on amendments. Empty or rejected sleeves move to the index. 80–93 eligible books per decision. Universe continuity is required only for the original 30. The added firms include non-fund institutions. Reported value outliers can distort sample membership.
- For each year 2022–26 run nport.py against the SEC N-PORT Q3 zip named YYYY.zip, then rename YYYY.zip.tsv to YYYY.tsv. See nport.sha256. Run selection.py with the mapping directory and the SM-006 SEC list text directory. The latest qualifying plurality is a retrospective identifier bridge. Sector sources and fallback rules are in sector_build.py.
- Use the parent sm006/fetch.py with mapping.tsv column 3 plus SPY, ^SP500TR and the eleven sector ETFs in sectors.tsv. Verify quote fingerprints in quotes.tsv. Live chart data is mutable. Value/quantity checks in sanity.py quarantine gross mismatches where comparable data exists, with tolerance for reporting scales. Exclude recycled PARA and old BHVN. Those checks are partial and cannot establish full historical identity. Source prices were not redistributed.
- 8,584 candidate slots across Top3, Increase, New and pooled signals. 7,603 priced, 539 gaps or quarantines in index substitutes, 339 listing and 103 split exclusions. Excluded securities drop out before sizing. Diary in ledger.tsv. Same security can occur in different signals. No tax, FX or cash yield. No full delisting reconstruction. Unmapped sector exposure uses the index, and the sector benchmark includes stock-like trading costs. Individual sleeves drift between reports. The cap applies at entry only. SMA and RSI use strictly earlier closes. See rules.md for thresholds.
- 5,000 paired resamples per path. These resample realized returns including stops, without replaying the stop state in a synthetic price environment. Historical frequencies are not probabilities of future loss. Walk-forward selection uses eight previous decision cycles, the first selection after training is Feb 20 2024. Selection is simulated out of time, but the original cohort had already been examined. No independent prospective validation.

## Checks

From this directory with Python 3.12 and NumPy, run:

    python -B -m unittest
    python -B render.py /tmp/Smart-Money-SM006-1.html

For a new run in a clean copy use sanity.py then validate.py, each with the price cache directory as its single argument. Both update generated tables. Check source hashes and review editorial statements in report.in before republishing. All sector labels, historical classifications, sampling thresholds and technical settings are experimental.
