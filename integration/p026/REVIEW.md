# Independent review · P026

Reviewed the supplied local copies of PRs 5–7 and the Worker overlay. Node 24.24.0 passed all 12 peer/correlation tests, 2,000 deterministic optimizer cases, and the Worker replay with --fixed. No network calls or live deployment.

- **High · correlation on computed returns.** The exact equality guard handles constant levels and exactly representable returns. Using two copies of Array.from({length:121},(_,i)=>100*1.001**i) as price histories in returns mode produced [[1,1],[1,1]] in the reviewed baseline. The theoretical return is constant. Treat floating-point noise in derived returns separately from price levels and add a genuine small-movement control.
- **Medium · weights.** Final projection removed all 276 strict feasibility failures in the synthetic suite. At the one-third cap the baseline exceeded the cap by one floating-point step. The suite checks feasibility and proximity to baseline. It does not establish global optimality, full frontier behavior, or output rounding.
- **Low · peers.** The negative control and normalized symbol tests passed. Schema builders and upstream transport are stubbed. No claims about provider completeness or schema validation.
- **Worker.** Both the scalar risk fixture and end-to-end five-day technical backtest correctly returned null Sharpe after the patch. The tiny real move stayed measurable and the drawdown check passed. The four-epsilon range is an explicit numerical policy. The replay uses synthetic snapshots and stubbed journal dependencies.
