# SM-006.3 | Shared increases and new positions

Offline research only. Keep the SM-006.2 ledger, schedules and engine unchanged. No promotion. The long-window drawdown exceeds 30%.

## How to inspect the results

- [Current manager evidence](latest.tsv) gives previous and current reported share counts and the estimated increment as a percentage of each filtered stock book. Q3 2026 has 86 comparable pairs, 103 CUSIPs with at least two preliminary votes and 69 passing data checks. 49 distinct filers contribute 111 votes to 20 positions across seven sector labels. Visa qualifies from four other managers, not Troy.
- [Quarterly portfolios](holdings.tsv) and [coverage](audit.tsv) show 898 slots across 45 quarters. Of 3,965 shared CUSIP-quarter candidates 2,715 passed data screens. Missing coverage is substantial.
- [Results](results.tsv) use cumulative returns and positive maximum drawdown magnitudes in percent. Baseline allocation70 is the legacy uncircuit-broken 70% sizing experiment, not live paper returns. The shorter window rebases the same paths at the close before May 23, 2022. It is not an independent holdout.

## Method and limits

Use both books as known on day 50 following quarter end. Count at most one vote per CIK and CUSIP. Require a new position or at least 10% share growth, and incremental shares times implied end price worth at least 0.25% of the current filtered book. A missing prior position means new to that book. This cannot distinguish purchases from transfers, reorganizations or amended disclosures. Votes are gross and ignore sales by other filers. CIKs may be related.

Require two voters, order by voter count then summed incremental book fractions then CUSIP. Limit to one share class per six-character issuer prefix, four names per sector and 20 total. 3.5% per slot, remaining cash earns zero. Parameters chosen for this exploratory run, without tuning to a drawdown target. Use SM-006.2 calendar, adjusted quotes, quarterly full roll with 10 bp each side including terminal exit and no stop. Matched uses the same initial equity fraction in the total return index at each rebalance and the same cost rule. This differs from the weekly static 63/37 comparator. Stress halves a holding at first lost quote. No selected series truncated here.

Selection uses retrospective symbols, sector labels, later-selected managers and the limited SM-006.2 primary price cache. No delisting supplement here. Check entry availability, quarter splits and approximate reported unit price consistency. Future splits are used only to undo vendor back-adjustments for that check. Historical eligibility and entry availability introduce bias. Bootstrap (5,000 paired 21-session blocks) vs matched has one-sided p=0.169 full and 0.086 shorter. Full-sample simulated breach fraction 29.84%. No established edge or guaranteed risk limit.

Run python -B consensus.py /path/to/long then python -B -m unittest here with Python and NumPy. Requires original Yahoo chart JSON cache matching ../sm062/sources.tsv SHA-256 values. Vendor revisions can prevent exact reproduction. Filing inputs and old NAV come from the two sibling research directories.
