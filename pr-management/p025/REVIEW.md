# Independent review of internal drafts 2–4

Reviewed all seven changed files at #2 `9be2479225`, #3 `62931ea394`, #4 `720527d5eb`. Traced the v23.20 Worker at `b57f53d92fdd` and PRS2 adapter at `ac581569859c`. Executed the Worker backtest, risk, summarize and #4 decisionSample locally with synthetic data on Node 24. No production data, cloud run or rerun of all earlier suites.

## High · #2 and independent Worker risk

The #2 tests require the separate risk overlay. They do not change the v23.20 Worker. Its lib/v20/metrics.mjs risk() checks exact equality. Roundoff in a constant growth path produced a spurious Sharpe of about 5.06e13 through backtest().portfolio[5] with the default fee. Reproduce from worker/v2312/lib/v20 using Node in module mode.

```js
import { backtest } from './backtest.mjs'
const AAPL = []
for (let i=1; AAPL.length<56; i++) {
  const d=new Date(Date.UTC(2025,0,i))
  if ([0,6].includes(d.getUTCDay())) continue
  const n=AAPL.length
  const open=n<=50 ? 90 : 100*1.001**(n-51)
  const close=n<50 ? 90 : n===50 ? 100 : 100*1.001**(n-50)*1.0005/(n===55 ? .9995 : 1)
  AAPL.push({day:d.toISOString().slice(0,10),symbol:'AAPL',open,close,high:close,low:open,volume:1000})
}
console.log(backtest({AAPL}).portfolio[5].sharpe)
```

Expected null for a constant 0.1% daily net return. Add a separate Worker precision guard and preserve genuine small variation. No evidence this fixture occurred in live data.

## Medium · #4 raw sample risk

The technical backtest consumes bars. A repeated bar date failed with invalid_series. The separate daily17 journal keeps one valid record per day. PRS2 detailed inspection rejects repeated dates. Neither path reads the raw engine JSONL in the reviewed code. The daily key cannot be reused to evaluate multiple symbols per day.

Passing unfiltered synthetic net returns [+10,+10,-10] with the two winners replayed directly to summarize raised count from 3 to 5, mean from 3.33% to 6% and win rate from 66.67% to 80%. decisionSample restored the original summary on decision-shaped fixtures. Before a future raw import, deduplicate decisions by ID, validate the outcome join separately, reject conflicting payloads and preserve different instruments. The projection skips outcome records.

## Low · #3 regression sensitivity

Linear rising fixtures give identical SMA and seeded EMA values. Add a nonlinear shock. For 20 closes of 100 followed by 121, expect SMA20 = 101.05 and EMA20 = 102. The existing boundary tests remain useful.

The three drafts are suitable as isolated test assets. Runtime deployment, Worker remediation and raw-log integration remain separate decisions.

## Manager verification and isolated candidate

Run `node replay.mjs /path/to/worker/v2312/lib/v20 /path/to/p0/memory/decisions.mjs` on the cited revisions. Apply worker-risk.patch in a disposable Worker checkout and repeat with --fixed. The fixture returned 50552780438463.99 before and null after. The candidate preserves the measured 1e-11 variation and the signed drawdown fixture. Daily ledger tests stub role and symbol lists. No Worker files or deployed systems were changed.
