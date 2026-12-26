import { decisionSample } from "./decisions.mjs";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { MEMORY_DIR } from "../../upstream/src/config/index.ts";
import { Memory } from "../../upstream/src/engine/memory.ts";
import { readLog } from "../../upstream/src/store/index.ts";

async function run(dir, phase) {
  const events = [];
  const memory = new Memory(dir, {
    client: { model: "offline", stream() { throw Error("Unexpected model call"); } },
    clock: () => new Date("2026-12-10T15:00:00Z"),
  });
  const open = (turn) => memory.turnTools({ session: "s", turn, emit: e => events.push(e) });
  const call = (turn, name, args) => {
    const tool = turn.tools.find(t => t.name === name);
    assert.ok(tool);
    return tool.run(tool.input.parse(args), { signal: new AbortController().signal });
  };
  const rate = (turn, instrument, rating) => call(turn, "record_decision", {
    instrument, rating, horizon: "12 months", thesis: "Offline regression fixture for " + instrument.trim().toUpperCase(),
  });
  const recall = async (turn, instrument) => (await call(turn, "recall_memory", { instrument })).text;
  const rows = async () => (await readLog(join(dir, MEMORY_DIR, "decisions.jsonl")))
    .map(({ id, instrument, rating }) => [id, instrument, rating]);
  const expected = [["s.t1.AAPL", "AAPL", "Buy"], ["s.t1.MSFT", "MSFT", "Sell"]];
  if (phase === "write") {
    const t = open("t1");
    await rate(t, "AAPL", "Hold");
    await rate(t, "MSFT", "Sell");
    await rate(t, " aapl ", "Buy");
    assert.equal(events.length, 0);
    assert.match(await recall(open("observer"), "MSFT"), /No past research/);
    await t.commit();
    await t.commit();
    assert.deepEqual(await rows(), expected);
    assert.equal(events.filter(e => e.type === "memory.written" && e.kind === "decision").length, 2);
    await rate(open("abandoned"), "NVDA", "Sell");
  } else if (phase === "restart") {
    assert.deepEqual(await rows(), expected);
    const t = open("t2");
    const a = await recall(t, "aapl");
    const m = await recall(t, "msft");
    assert.match(a, /Buy, horizon/);
    assert.doesNotMatch(a, /Hold, horizon|Sell, horizon/);
    assert.match(m, /Sell, horizon/);
    assert.doesNotMatch(m, /Buy, horizon/);
    assert.match(await recall(t, "NVDA"), /No past research/);
    await rate(t, "AAPL", "Hold");
    await t.commit();
    assert.deepEqual(await rows(), [...expected, ["s.t2.AAPL", "AAPL", "Hold"]]);
  } else {
    assert.equal(phase, "replay");
    const t = open("t1");
    await rate(t, "MSFT", "Sell");
    await rate(t, "AAPL", "Buy");
    await t.commit();
    const physical = await rows();
    const log = await readLog(join(dir, MEMORY_DIR, "decisions.jsonl"));
    const sample = decisionSample([...log, { kind: "outcome", decision: log[0].id }]);
    assert.deepEqual(sample.decisions.map(d => d.id), physical.slice(0, 3).map(r => r[0]));
    assert.equal(sample.duplicates, physical.length - 3);
    assert.throws(() => decisionSample([...log, { ...log[0], rating: "Sell" }]), /Conflicting/);
    assert.throws(() => decisionSample([{kind: "decision"}]), /Missing/);
    const unique = new Set(physical.map(r => r[0]));
    const expectedDistinct = [...expected, ["s.t2.AAPL", "AAPL", "Hold"]];
    assert.deepEqual(physical.slice(0, 3), expectedDistinct);
    assert.equal(unique.size, 3);
    for (const row of physical.slice(3)) {
      assert.deepEqual(row, expected.find(r => r[0] === row[0]));
    }
    const observer = open("t3");
    const a = await recall(observer, "AAPL");
    const m = await recall(observer, "MSFT");
    assert.equal(a.match(/Buy, horizon/g)?.length, 1);
    assert.equal(a.match(/Hold, horizon/g)?.length, 1);
    assert.equal(m.match(/Sell, horizon/g)?.length, 1);
    assert.equal(a.match(/, horizon/g)?.length, 2);
    assert.equal(m.match(/, horizon/g)?.length, 1);
    console.log("Replayed t1 in reverse order", {
      physicalRows: physical.length, uniqueIds: unique.size, duplicateRows: physical.length - unique.size,
      recalledDecisions: 3,
    });
  }
}

if (process.argv.length === 2) {
  const dir = await mkdtemp(join(tmpdir(), "memory-1781-"));
  try {
    for (const phase of ["write", "restart", "replay"]) {
      const child = spawnSync(process.execPath, [import.meta.path, phase, dir], { stdio: "inherit" });
      if (child.error) throw child.error;
      assert.equal(child.status, 0, phase);
      console.log("PASS #1781 " + phase);
    }
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
} else {
  await run(process.argv[3], process.argv[2]);
}
