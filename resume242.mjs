// Offline regression test. Synthetic input and model responses; real upstream tools and engine.
import test from "node:test";
import assert from "node:assert/strict";
import { Engine } from "./upstream/dist/engine/engine.js";
import { ToolRegistry } from "./upstream/dist/tools/registry.js";
import { calcTool } from "./upstream/dist/tools/calc.js";
import { EvidenceStore, restoreEvidence } from "./upstream/dist/tools/evidence-store.js";

const clone = x => JSON.parse(JSON.stringify(x));
function makeEngine(rows, checkpoint) {
  const evidence = new EvidenceStore(
    batch => rows.push(...batch),
    checkpoint && restoreEvidence(rows, new Set(["t1"]))
  );
  const client = {
    model: "offline",
    async *stream({ messages }) {
      const needTool = messages.at(-1).role === "user";
      if (needTool) {
        yield {
          type: "tool-call", name: "calc", callId: checkpoint ? "second" : "first",
          args: checkpoint
            ? { expression: "x*2", values: { x: { ref: "e1", path: "value" } } }
            : { expression: "12*3", values: {} }
        };
      } else {
        yield { type: "text", text: checkpoint ? "Doubled [e2]" : "Calculated [e1]" };
      }
      yield { type: "finish", reason: needTool ? "tool-calls" : "stop",
        usage: { inputTokens: 1, outputTokens: 1 } };
    }
  };
  return new Engine({
    ...checkpoint, evidence, client, registry: new ToolRegistry(), core: [calcTool()],
    main: { name: "main", system: "Test", tools: [], caps: { steps: 3 } }, version: "1.0.4"
  });
}

test("restore committed evidence and use e1 in a new engine without recalculating the first result", async () => {
  const rows = [];
  const original = makeEngine(rows);
  const first = await original.ask("Multiply 12 by 3").outcome;
  assert.equal(first.status, "completed");
  assert.equal(first.evidence[0].payload.value, 36);
  const saved = clone({ session: original.session, restore: original.state() });
  const copied = clone(rows);
  const resumed = makeEngine(copied, saved);
  const turn = resumed.ask("Double the previous result");
  const second = await turn.outcome;
  assert.equal(turn.id, "t2");
  assert.equal(second.status, "completed");
  assert.equal(second.evidence.length, 1);
  assert.equal(second.evidence[0].id, "e2");
  assert.equal(second.evidence[0].payload.value, 72);
  assert.deepEqual(second.evidence[0].inputs, ["e1"]);
  // Simulate a crash after t2 wrote evidence but before its commit marker.
  const recovered = restoreEvidence(clone(copied), new Set(["t1"]));
  assert.deepEqual(recovered.records.map(r => r.id), ["e1"]);
  assert.equal(recovered.next, 3);
});
