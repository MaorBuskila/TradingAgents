# v23 development pilot

The commands below run in the private research checkout. They retain the Maor prompts and the explicit research-only decision guard. No command installs a schedule, updates the hosted Site, triggers alerts or places orders. The Python SQLite ledger is local. Moving it to a hosted Worker and validating unattended writes is a separate deployment task.

## Setup and boundaries

Use Python 3.12 from the [replay guide](maor-v229-replay.md), project dependencies, the optional requirements in scripts/requirements-dq.txt and pytest with pytest-timeout. For the tested graph stack the lock file pairs langgraph 0.4.8 with langgraph-prebuilt 0.2.2 and langgraph-checkpoint 4.0.3. A SOCKS-configured HTTPX client also needs socksio. Run from the checkout root. Use an owner-only directory outside the repository for captures. Keep raw inputs, databases, outputs and queues private.

```sh
set -eu
umask 077
export PYTHONPATH=. OPENBLAS_NUM_THREADS=1 OMP_NUM_THREADS=1 MKL_NUM_THREADS=1
python -m pytest -q -m 'not integration' --disable-warnings
```

Set ARCHIVE to the directory containing the extracted private v22.9.5 packet and OUT to a new private directory. Verify the source ZIP against the recorded SHA-256 before extraction. The release digest is `c81d2319f45f43702d3e4b3b78cf9bb909aecd417931be2a57afba1aab602dd8`.

```sh
mkdir -p "$OUT"
(cd "$ARCHIVE" && sha256sum --quiet -c SHA256SUMS)
python -m scripts.v23_pilot replay --archive "$ARCHIVE/qa/extra_publishers.json" \
  --db "$OUT/replay.sqlite" --out "$OUT/replay.json"
python -m scripts.v23_annual --archive "$ARCHIVE" --out "$OUT/annual.json"
SID=$(python -c 'import json,sys; print(json.load(open(sys.argv[1]))["snapshot_id"])' "$OUT/replay.json")
```

The replay covers 50 stocks on 2026-12-23. It validates the pinned archive digest and saves 132 observations. A snapshot compares every available source pair on the same raw USD session. Any absolute per-field OHLC difference over $0.015 triggers a strict conflict. Twenty-one stocks fail this test. The original gate classified 18 as conflicts and the ATR distance changed on nine. Preserve the old labels. A price match says nothing about volume agreement, supplier independence, adjusted returns or the original time of availability.

The annual analysis is a separate comparison of 20 issuers using dated filings. The original annual adapter supported 28 of 50 issuers across all three statement tools. AMD and TSLA brought that to 30. Five further issuers have comparable core coverage after reconciliation. Thirteen have evidence across three sections using narrower or issuer-specific definitions. Keep those fields separate, especially bank borrowing and cash. IBM and XOM remain unresolved in the pinned inputs. The graph does not silently ingest these overlays.

## Run a private graph verification

Only the retrospective, manifest-checked panel is accepted for this path. It pins the 370 earlier Stock Analysis sessions and the full revised bar from the same source. The snapshot collection time is later than the close. Publication filtering of news and SEC filings still uses the original cutoff. Indicators and revised prices are for offline diagnostics. Using them to simulate a decision made at the original close would introduce lookahead.

In one process, use the command below. A host with delegation must handle the messages concurrently via the [ChatGPT bridge protocol](maor-chat-bridge.md). Start with a new queue. Run four analysts first, then follow the actual requests through debate, management and risk review. Each role gets a separate worker. Preserve successful evidence references. The graph returns 2 after a completed Wait, which is the expected outcome here. Any other outcome requires investigation.

```sh
rc=0
python -m tradingagents.graph.verify_run NVDA --day 2026-12-23 \
  --panel-inputs "$ARCHIVE/results/annual50/NVDA/2026-12-23/inputs.json" \
  --chat-queue "$OUT/queue" --v23-db "$OUT/replay.sqlite" --v23-snapshot "$SID" || rc=$?
test "$rc" -eq 2
```

Set LOG to the run JSON printed by the completed verification. WORKERS is a private JSON object mapping each role from scripts.audit_v228.ROLES to its distinct host-assigned worker identity. A valid audit binds all twelve roles to the selected snapshot, successful evidence, the session and matching request and reply IDs. The host attests worker identities. A test fixture cannot stand in for independent worker execution.

```sh
python -m scripts.audit_v23 "$LOG" "$OUT/queue" "$WORKERS" "$SID" > "$OUT/roles-audit.json"
```

## Prospective sampling

The study fixes the 50 symbols in scripts/v23_universe.json. The ten [US sessions](https://www.nyse.com/trade/hours-calendars) are December 24 and 28–31, 2026, followed by January 4–8, 2027. December 24 closes at 13:00 New York time. The final follow-up is January 11. A missed window stays missing. A replacement cohort requires a separate study.

| Phase | New York window for the selected session | Sources |
| --- | --- | --- |
| early | Close plus 30 minutes through just before 20:15 | Historical SIP |
| late | 20:15 to just before midnight | Historical SIP and grouped daily |
| next | Next trading date, retaining the original target day | Same two feeds |

The first measurement is due at the beginning of its window. Record the actual acquisition time. Count each (symbol, session) at most once toward the proposed 495/500 primary coverage threshold by 05:00 Asia/Jerusalem on the following calendar date. Later corrections create new versions. Ever-matched and last states are separate. No automatic promotion follows from meeting the target.

Only enable providers whose account and data terms permit this private use, storage and processing. Supply credentials through the process secret store. Keep them out of CLI arguments, Git, reports and chat.

| Source | Secret names | Operator flag | Request |
| --- | --- | --- | --- |
| [Alpaca](https://docs.alpaca.markets/us/docs/market-data-faq) | APCA_API_KEY_ID and APCA_API_SECRET_KEY | V23_ALPACA_AUTHORIZED=1 | Daily historical SIP, raw, explicit day, at least 15 minutes delayed |
| [Massive](https://massive.com/knowledge-base/article/how-can-i-get-the-daily-prices-for-all-stocks-using-massives-market-data) | MASSIVE_API_KEY | V23_MASSIVE_AUTHORIZED=1 | Unadjusted grouped stocks. Track fractional and extended-session volume separately |

Set DAY to a frozen trading date, PHASE to the window and UNIQUE to a fresh output name for this attempt. The live clock comes from the process. A blocked or empty collection returns 2. Inspect blockers and request counts separately. No authorized provider means zero requests. Output files can be replaced by the pilot CLI, so keep distinct names. A dedicated database per mode retains the versioned snapshots.

```sh
python -m scripts.v23_pilot live --day "$DAY" --phase "$PHASE" \
  --db "$OUT/live.sqlite" --out "$OUT/$UNIQUE.json"
python -m scripts.v23_pilot status --db "$OUT/live.sqlite" --out "$OUT/status.json"
```

## Israel

The FX command accepts the [Bank of Israel](https://www.boi.org.il/information/bank-paymnts/guide/api-guide/) daily USD and EUR series against ILS with JSON and XML snapshots. Set CAPTURED to the actual UTC collection time, including its offset. Historical availability is conservatively bounded by the capture. The representative rate is separate from a broker's execution rate.

```sh
python -m scripts.v23_israel fx --history "$SDMX_CSV" --current-json "$BOI_JSON" \
  --current-xml "$BOI_XML" --collected-at "$CAPTURED" --out "$OUT/fx.json"
```

For an authorized private XTAE import, provide a verified exchange calendar with only real sessions, a point-in-time listing master and unadjusted regular-session prices. The caller must check coverage of local holidays and early closes. ILA quotes are divided by 100 once. ILS quotes are retained. US receipts cannot fill missing XTAE rows.

| File | CSV header |
| --- | --- |
| Sessions | `exchange,day,close_at` |
| Listings | `exchange,security_id,symbol,unit,valid_from,valid_through` |
| Quotes | `exchange,security_id,symbol,day,currency,unit,basis,session,open,high,low,close,volume,published_at` |

```sh
python -m scripts.v23_israel xtae --calendar "$SESSIONS" --listings "$LISTINGS" \
  --quotes "$QUOTES" --collected-at "$CAPTURED" --licensed --out "$OUT/xtae.json"
```

Only the FX path was tested against real Israeli data. Equity tests use synthetic rows. There is no assumed subscription, direct exchange feed or automated collection in this checkout.
