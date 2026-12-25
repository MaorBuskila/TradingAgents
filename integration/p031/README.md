# INT-031 · Local end-to-end verification

Use the private output of INT-030 and an absolute directory containing authorized read-only MCP read results named 244.json and 245.json. Do not commit snapshots or the output. The 245 read is the compact version with day and close pairs. Set LAB_ROOT to a separate source tree containing cloud244 from 191512b24567337c12c03c75791904465fa07f19, cloud245 from 7787700f03408e4a0f002560da941784f4501cd0 and governance/contract from 97a20b175098bd7a366715b9081c301a37a325d0. The required blobs are pinned in labs.json. Use Python 3.11+ with jsonschema 4.x.

    LAB_ROOT=/absolute/lab-root CAPTURES=/absolute/private-inputs sh integration/p031/verify.sh /absolute/new-build

The wrapper imports compiled INT-030 modules instead of rebuilding against a different upstream. Only local in-memory storage receives writes. The research interface accepts the host's tool requests. Replay scripts are test fixtures. They do not establish autonomous child model inference or a fresh live research run.

## 26 December 2026

- 17 Worker, engine transport and contract tests passed. Three Python contract tests passed. Both terminal envelopes passed GOV-006 validation and duplicate detection.
- LAB-244 replayed all 11 recorded choices and matched the stored answers, with 10 evidence records.
- LAB-245 used the 50 recorded raw closes. The first risk response matched the saved answer. Its compact read omits original choices. A controlled equity handoff and cited final response exercised three steps with two evidence records. The two later steps are fixtures. This is not an exact replay of eight historical steps.
- Every step was serialized, restored and retried with the same key without increasing the attempt count. Nonzero provider or AI budgets were rejected. The source snapshots remain raw and lack confirmed close flags. Signals and trading are disabled. Provider authenticity, cloud disconnection during external requests and full checkout verification are outside this local result.
