# Indicator warm-up regression suite

Reviewed [#1682](https://github.com/TauricResearch/TradingAgents/pull/1682) at `76d825f06b0c` and [#1686](https://github.com/TauricResearch/TradingAgents/pull/1686) at `787f7e594da0`. Both address premature indicator values in the Python Yahoo implementation. The latter also changes history cache coverage and global news. Keep those topics separate.

The engine base `a42b62e7001d` uses TradingAgents 1.0.4 at `d25ed9596a620534371509bad36966af32d732e0`. Its TypeScript `src/compute/indicators.ts` enforces full windows and its `src/tools/indicators.ts` uses all supplied bars before restricting summary facts. No corresponding warm-up failure reproduced. Retain these regression tests and skip both Python patches for this issue.

From the repository root, with Node.js 22+ and the upstream submodule initialized, build once if needed.

```sh
(cd upstream && npm ci --ignore-scripts && npm run build)
node --test p0/window/window.test.mjs
```

The 11 cases passed on Node.js 22 and 24 using the original built tool with synthetic daily inputs. They cover SMA and EMA 20/50/100/200, summary range, null closes, default crossing and Bollinger/RSI boundaries. Synthetic dates serve as ordered session labels. Coverage ends at the supplied history. Provider date selection, calendar accuracy, live data, Python caches and news remain outside this suite.
