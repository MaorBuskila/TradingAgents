# v22.5 | Checking the Maor dialogue and memory

This opt-in development experiment replays an existing private research transcript. It leaves the default graph, live log, checkpoints, scheduled jobs, collector and site unchanged. A passing replay establishes consistency of recorded inputs and the current templates. Neither the source identities nor every economic assertion can be authenticated by this check.

## What is preserved

The comparison baseline is Maor at `0f50c66098a2dc5eabba15c6ae345e7200ec06e7`. The following changes already existed on the development branch before this experiment.

| Area | Development behavior |
|---|---|
| Social, news, fundamentals, research manager, trader and portfolio manager | Same role modules as Maor. Shared helpers add evidence requirements and citation checks. |
| Bull, bear and the three risk perspectives | Same debate text, with a checked invocation replacing the bare one. |
| Market | Uses the actual RSI source and asks for the selected period. Fallback parameters carry no claim of successful calibration. |
| Discussion | Analysts have isolated tool histories. The sequence after the join remains bull, bear, research manager, trader, aggressive, conservative, neutral and portfolio manager for one round. |
| Output | Typed decisions, the five investment ratings, reflection prompt and stop conditions match Maor. A separate Wait outcome withholds unsupported decisions. Only explicit Hold means Hold. |

The script rebuilds the requests using the branch agent factories. It compares messages, tools, schemas, the chain of tool IDs, per-role citations, price gate and final decision against a selected, passing v22.3.15 journal. Its inputs are frozen tool responses and the recorded optimizer fields. It never re-fetches a quote or requests a new optimizer fit. The replay supports a single archived debate round.

## Replay

Run in a separate process from the checkout with the project's graph dependencies. Tested with Python 3.12, LangGraph 1.3.6, langchain-core 1.9.6, Pydantic 2.13.4, pandas 2.3.3 and exchange-calendars 4.13.4. The last package provides the XNYS session calendar for the memory path. Keep all journals and outputs in a private directory outside the checkout. Select a trusted archive and its independently recorded SHA-256.

```sh
python -m scripts.maor_memory_v225 "$JOURNAL" "$JOURNAL_SHA256"
python -m pytest -q tests/test_maor_memory_v225.py tests/test_signal_processing.py
```

The default command only replays. To run a separate exercise with two new workspace responses, give it six aligned US sessions of adjusted closes and a fresh private directory.

```sh
python -m scripts.maor_memory_v225 "$JOURNAL" "$JOURNAL_SHA256" \
  --closes "$CLOSES_JSON" --output "$NEW_DIR"
```

The JSON array contains one object per session with a YYYY-MM-DD `day`, `NVDA` and `SPY`. The first close starts the example. The last close must be the fifth subsequent session and must precede the archived decision day. The benchmark difference is the stock return less SPY's return. This close-to-close convention differs from a next-open entry. Each row must have both instruments on a consistent price basis.

The first workspace response uses the native Reflector and a hypothetical decision. The native pending resolver writes a private lesson. The next invocation reopens it, uses a simulated availability clock, namespaces the old citations and supplies the lesson to the native portfolio manager. The manager receives the upstream reports through Maor's usual context. The study clears the prior manager's answer. The same evidence and price controls run again. A withheld answer exits with code 2 and creates no new pending decision.

Use a separate worker for each request. In another process, read and reply to `reflection` first, then `portfolio_manager`. The request contains the expected schema. For plain text send a JSON string. Substitute the ID from that exact request.

```sh
python -m tradingagents.graph.chat_bridge "$NEW_DIR/queue" "$ROLE"
python -m tradingagents.graph.chat_bridge "$NEW_DIR/queue" "$ROLE" --reply "$ID" < "$REPLY_JSON"
```

## Reusable memory filter

`tradingagents.graph.study_memory.outcome(rows, target, ticker)` works for US stocks with SPY as the benchmark. The original market-data adapter can shorten the holding period when data is sparse. This study requires all five subsequent sessions, including matching the benchmark on intermediate dates. The live adapter remains unchanged.

`context_as_of(log, receipts, ticker, as_of)` reads a supplied TradingMemoryLog. Use a trusted receipt index keyed by the ticker and decision date tuple. Each receipt holds the following fields.

- `entry_sha256` is produced by `entry_digest(parsed_entry)` after the lesson is saved.
- `available_at` is a zoned timestamp when the complete lesson first became available. `end` is the fifth subsequent US session date.
- `benchmark` is SPY, `basis` is adjusted_close, and `simulated` must be a boolean.

Malformed, duplicate, pending, missing, simulated, future, late or incompatible records are excluded. Visibility requires completion after the outcome close and strictly before the decision's New York day. The default limits are five same-ticker decisions and three cross-ticker lessons. Use `n_cross=0` to suppress other symbols. The private exercise explicitly allows the synthetic example. Real deployments would require genuine availability timestamps and provenance. Never backdate a new reflection into an earlier production run.

## Measurements and limits

Each role's `wall_seconds` includes host orchestration and queue wait. Attribution to a particular model, token counts, provider time and cost stay unknown unless a trusted host supplies them. To report usage, publish an optional sibling `<id>.usage.json` before the reply. Include matching `id`, `run`, `role`, nonempty `provider` and `model`, and zoned `started_at` and `completed_at` within that handoff. Optional `input_tokens` and `output_tokens` are nonnegative integers. `cost_usd` is a nonnegative finite dollar amount. A bad receipt is marked invalid without reissuing the request. The host-reported interval can include provider overhead.

This experiment tests the memory path with frozen evidence. It cannot establish predictive value, rank agents, validate real portfolio limits or justify new signal weights. A prospective evaluation must record decisions before their outcomes and keep model settings and evidence versions fixed.
