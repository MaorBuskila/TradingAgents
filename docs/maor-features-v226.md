# Sniper DT feature checks · v22.6.1

The development experiment keeps the native optimizer, site and scheduled inputs unchanged. The four settings isolate changes to the score and the weekly trend. Rebuild the training and evaluation frames with the same setting. Both scores enter the classifiers. The bullish score also gates a candidate at 5 out of 10, after the two probability checks.

| Setting | MACD weight | Weekly trend |
| --- | --- | --- |
| `baseline` | Two points | Native mapping |
| `macd` | One vote with proportional normalization | Native mapping |
| `weekly` | Two points | Previous completed week |
| `both` | One vote with proportional normalization | Previous completed week |

## One MACD vote

The histogram equals the MACD line minus its signal line. A positive histogram and a line above its signal therefore give identical votes. The same holds for both negative votes. At zero neither side earns a point. The experiment validates that relationship, sets the line comparison weight to zero and multiplies the remaining weights by 10/9. This preserves the score range and the 50% gate. Under native rounding, 4.5 out of 9 now passes at exactly 5 out of 10.

The raw model columns stay fixed to isolate the composite score effect. In particular, `macd_gap` still matches `macd_hist`. The optimized histogram also matches when using the default periods. Dropping model columns would change the classifier input space and is a separate experiment.

## Last completed week

Native code labels a weekly close on Sunday, shifts by one week and fills forward to daily bars. That puts an extra week between the close and its use. The alternative maps each daily observation to the preceding Monday–Sunday period directly. A Thursday close before Good Friday becomes usable at the next week's first session. A Friday before a Monday holiday becomes usable on Tuesday. Friday never uses its own week's close even after the bell.

Compute the 9- and 21-week exponential averages recursively from the first observed week. Return false until 21 prior weekly closes exist. The native 210-session training warmup excludes that interval. Use ordered, screened dates with one price per trading session. The function rejects an entirely absent calendar week, invalid closes, weekend labels and duplicate days. The upstream session calendar check must distinguish an exchange holiday from a missing individual quote.

## Local use

From the checkout, use Python 3.12, pandas 2.3, exchange-calendars and the native Sniper dependencies. Supply screened daily Date, Open, High, Low, Close and Volume columns in ascending order. The empty default symbol skips all optimizer parameter caches.

```python
from scripts.sniper_features_v226 import apply_variant, build_features

native = build_features(bars)
experiment = apply_variant(native, "both")
```

Always pass the original frame to `apply_variant`. To exercise score equality, holiday boundaries, future-prefix stability and the untouched control, run `python -m pytest -q tests/test_sniper_features_v226.py`.
