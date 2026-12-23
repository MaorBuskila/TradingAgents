# v22.8 · Close review and delegated validation

The development tools operate on one US closing session in a fresh directory. They never refresh a Site, modify its schedules, submit orders, or write production memory. The older v22.3.15 and v22.7 input paths are separate.

## Reproduce the panel

Use Python 3.12 and the project dependencies, including `scripts/requirements-dq.txt`. The tests also require pytest, pytest-timeout and the project's model adapters. Set ARCHIVE to the directory containing market, sec and media and choose a new REVIEW directory. Run from the checkout root.

```sh
PYTHONPATH=. python scripts/dq_v228.py --archive "$ARCHIVE" --out "$REVIEW"
PYTHONPATH=. python -m pytest -q -m 'not integration'
```

An offline archive contains normalized `market/SYMBOL.json` with daily quotes, prior rows, corroborating rows and collection evidence, `sec/SYMBOL.json` plus `sec/map.json`, and `media/SYMBOL.snapshot.json` with a shared macro sample. Treat these as private, trusted local transfers. A digest can detect accidental changes. It cannot authenticate a supplier.

For optional fresh HTTP collection supply SEC_USER_AGENT with your organization and contact email, respect source access requirements, and choose another fresh output directory.

```sh
PYTHONPATH=. python scripts/dq_v228.py --live --out "$NEW_REVIEW"
```

Both modes accept `--symbols NVDA AAPL` for a subset. The output includes a summary in panel.json and four files in each symbol/session directory. The acquisition timestamp and the publication cutoff are different fields. Filing, article and post availability is bounded by the close. A later retrieval cannot establish real-time availability at that instant. The panel is a fixed convenience sample of 50 listed US equities. It does not address delisting bias or estimate investment returns.

## Reading the results

* [Corporate actions](dq-dividends.md) use complete sets of adjustment alternatives. A stable result can produce a warning only for the narrow two-method dividend ambiguity. Incomplete prices, missing event coverage, a basis conflict and decision changes still block that dimension.
* [Media](dq-media.md) separates approved, dated macro sources from company news. A directional sample requires five distinct labelled accounts on **each** of at least two platforms in 24 hours. The calculation gives eligible platforms equal weight. Investment horizons differ. Counts of publishers and accounts cannot prove independence.
* [Market quotes](dq-panel-market.md) retain one whole bar per publisher. Inconsistent target rows from the same publisher are excluded and preserved as attempts. A complete series is checked against a separately recorded peer close on every prior session. Corroborating a previous close does not repair a missing bar in a different series.
* [SEC facts](dq-sec.md) have a separate quality state. Conflicting debt components block the financial packet. Missing fields stay missing. The number of required quarterly fields is eight.
* Verified, warning and blocked indicate evidence quality. No composite average can cancel a blocking issue. Critical dimensions are price, history, corporate actions, stale or conflicting or unavailable financials, and absent or conflicting news. Partial fields and missing optional context are disclosed. These publication-filtered captures remain research-only at best. The execution guard always withholds an actionable decision.
* Set TRADINGAGENTS_DQ_DIR to the local review directory to inspect cards in the development app. The read-only endpoint is `GET /api/data-quality/{symbol}?day=YYYY-MM-DD`. The report view requires an exact session match. The stock view shows the latest saved check. Expired results cannot clear a review.

## Isolated 12-role run

Use a new local queue, with a host that can delegate to distinct ChatGPT workers. Follow [the worker protocol](maor-chat-bridge.md). Worker activity requires explicit orchestration. No model transcripts can be reconstructed by replaying prices.

```sh
python -m tradingagents.graph.verify_run NVDA --day 2026-12-23 \
  --panel-inputs "$REVIEW/NVDA/2026-12-23/inputs.json" --chat-queue "$QUEUE"
python scripts/audit_v228.py "$RUN_LOG" "$QUEUE" "$WORKERS_JSON" \
  "$REVIEW/NVDA/2026-12-23/card.json"
```

The verification command prints the private run log path and returns 2 for a completed Wait. WORKERS_JSON maps role names to distinct host-assigned agent IDs or paths. The audit validates the transport, symbol, date, review, request and reply binding, visible successful evidence, and the final guard. Identity attestation comes from the host. Do not publish the queue, prompts, private evidence or intermediate proposals.

## December 23, 2026 development sample

Publication cutoff 21:00 UTC. Market data was retrieved after the close. All 50 symbols remained in the denominator.

| Test | Observed |
| --- | --- |
| Prior close checks | 18,500 within USD 0.015 across 370 prior sessions per symbol |
| Current quotes | 122 rows from two or three publishers per symbol. 30 symbols had conflicting Stock Analysis variants excluded |
| Combined current price check | 9 passed, 6 diagnostic only, 35 withheld |
| Corporate actions | 12 verified, 6 warnings, 32 blocked |
| SEC | 17 complete, 31 partial, 2 conflicts |
| Media | 3,145 company headlines and 1,697 public items counted within each symbol, 70 shared macro headlines including 3 official releases |
| Two-platform sample | 2 eligible symbols, 48 scores withheld |
| Overall | 5 research-only warnings, 45 blocked. Failure categories overlap |

The earlier December 22 comparison is an independent regression. Eight previously ambiguous dividend events across NVDA, MSFT and AAPL did not change the tested technical decision states in 69 evaluations. The result only applies to those inputs. A separate CRH comparison found different March cash amounts on the [issuer page](https://www.crh.com/investors/shareholder-center/dividends/) and [publisher page](https://stockanalysis.com/stocks/crh/dividend/). The May amounts agreed. No blanket correction was applied.

Twelve separate ChatGPT workers handled 17 handoffs for NVDA with the native graph. All roles cited accessible, successful evidence. Twenty of 23 tool records were usable. The remaining three were annual statement requests outside the quarterly adapter. A provisional OHLC conflict and missing target adjustment prevented clearance independently of the standing research guard. The final result was Wait. This single isolated run contributes no observations to the scheduled six-close study.
