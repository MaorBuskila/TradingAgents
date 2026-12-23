# v22.6.3 · Paired portfolio-manager memory exercise

This opt-in script tests the native Reflector and Portfolio Manager, with scripted upstream research, transaction and risk perspectives. It operates on a private queue and log. The ordinary graph, scheduler, default memory, site and v22.3.15 code paths remain unchanged. The A/B exercise makes no provider requests.

## Exact five-session outcome adapter

`MatchedResolver(as_of, history, log, reflector).resolve(ticker)` runs the native pending-decision resolver using the injected dependencies. The decision date and all five subsequent New York exchange dates must be present in both the stock and SPY series. The last close must precede the decision session in `as_of`. An origin on a holiday, a partial history, missing or duplicate dates, malformed prices, or a failed provider query leaves the observation pending. Inspect `resolver.deferred` for the affected keys. Duplicate decisions for the same symbol and day fail before resolving that symbol.

For a separately enabled provider experiment pass `live_history` as the callable, a dedicated private TradingMemoryLog and a Reflector instance. The adapter asks for adjusted daily bars with an exclusive end date and compares local exchange dates. It accepts a naive daily date index or timezone-aware New York midnights. A provider may revise adjusted closes after the fact. Previous-day availability of the completed lesson still requires a trustworthy timestamp and receipt through [the v22.5 filter](maor-memory-v225.md). The resolver cannot authenticate a market vendor or date the creation of an older decision.

## Replay a complete exercise

Use the graph environment from v22.5 including pandas 2.3.3 and exchange-calendars 4.13.4. Keep the original evidence and queues outside the checkout. Set PRIVATE to the memory folder of a trusted package and COLD to a new, empty destination path that does not exist.

```sh
python -m scripts.memory_ab_v226 "$PRIVATE/inputs.json" "$COLD" --replay "$PRIVATE/trial"
python -m pytest -q tests/test_memory_ab_v226.py
```

Replay requires matching inputs, role names, dates, prompts, schemas, request and reply identities, measurement lengths, ratings, audits and byte-identical memory logs. Host latency and any provider usage from the original handoff are excluded from replay timing. The archive itself should be authenticated separately.

## Start a new isolated exercise

Prepare a JSON file with a valid XNYS session `as_of`, two distinct `sources` labels, and arrays `primary` and `secondary` of exactly 31 consecutive adjusted closing prices through the decision date. Each row contains an ISO `day` and positive numeric `AAPL`, `MSFT`, `NVDA` and `SPY` fields. Both feeds must agree within five basis points on each rebased level and change in daily return. This checks input agreement only. Distinct labels do not demonstrate vendor independence.

```sh
python -m scripts.memory_ab_v226 "$INPUTS" "$NEW_PRIVATE_FOLDER"
```

Process the requests via the existing chat bridge. The independent queue root for each handoff is `$NEW_PRIVATE_FOLDER/$WORKER/$SYMBOL/$ROLE`. For each of the three tickers, the control and the memory arm go to different responders named `one` and `two`. The pairing uses seed 2263. The driver first waits for all controls, then asks for one `reflection` per symbol in the `lessons` folder, and finally requests the corresponding managers with memory. Keep paired answers concealed from each other. Submitting an unsupported current citation can result in a withheld decision and exit code 2.

```sh
python -m tradingagents.graph.chat_bridge "$QUEUE" "$ROLE"
python -m tradingagents.graph.chat_bridge "$QUEUE" "$ROLE" --reply "$ID" < "$REPLY"
```

For a manager supply a JSON object conforming to its PortfolioDecision schema. A reflection is a JSON string. For provider measurement receipts, follow the [host usage format](maor-memory-v225.md). The driver records visible message and schema characters, response characters, wall time including queue delay, and any validated host usage. Missing provider usage stays unknown.

The first six closes support a simulated prior overweight hypothesis. A real model response produces each lesson from the measured relative return. Its creation time is synthetic. The default filter excludes that lesson, and the isolated arm explicitly enables it for the matching symbol only. The current evidence uses the final 21 closes, with historical citations held in a separate namespace. The two manager prompts must match when the lesson block is removed. No evidence from the other side's answer enters either prompt.

## Limits

A comparison between two workers can reflect worker variation, order and previous context as well as memory. Workers can see whether a lesson is present. Assignment is crossed across tickers while the control always runs first. A small number of linked handoffs cannot isolate predictive skill or provider latency. This exercise covers only two native roles. The upstream brief is a deterministic fixture and no complete analyst-debate round is simulated. Treat all outputs as software diagnostics.
