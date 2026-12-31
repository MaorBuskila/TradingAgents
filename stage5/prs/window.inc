import assert from "node:assert/strict";
import { test } from "node:test";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

const { indicatorsTool } = await import(pathToFileURL(resolve("upstream/dist/tools/indicators.js")));
const tool = indicatorsTool();

function seriesOf(count) {
  const closes = Array.from({length: count}, (_, i) => i + 1);
  const dates = closes.map(day => new Date(Date.UTC(2025, 0, day)).toISOString().slice(0, 10));
  return {
    symbol: "TEST", instrument: "stock", currency: "USD", interval: "daily",
    price_basis: "adjusted", from: dates[0], through: dates.at(-1), complete: true,
    notes: [], quoted_as: "price", dates, closes, opens: [...closes],
    highs: closes.map(x => x + 0.5), lows: closes.map(x => x - 0.5),
    volumes: closes.map(() => 1000), states: closes.map(() => null),
  };
}

async function compute(series, indicators, from) {
  const args = tool.input.parse({series, indicators, from});
  const {payload} = await tool.run(args);
  return tool.output.parse(payload);
}

for (const name of ["sma", "ema"]) {
  for (const n of [20, 50, 100, 200]) {
    test(name + " " + n + " refuses n-1, seeds at n, and keeps history before from", async () => {
      const request = [{name, periods: [n]}];
      const column = name + "_" + n;
      await assert.rejects(compute(seriesOf(n - 1), request), new RegExp("needs " + n + " sessions"));
      const exact = await compute(seriesOf(n), request);
      const seed = (n + 1) / 2;
      assert.deepEqual(exact.columns[column], [...Array(n - 1).fill(null), seed]);
      const series = seriesOf(n + 2);
      const result = await compute(series, request, series.dates[n]);
      assert.deepEqual(result.columns[column].slice(n - 1), [seed, seed + 1, seed + 2]);
      const {facts} = result.results[0].lines[0];
      assert.equal(facts.values, 2);
      assert.deepEqual(facts.start, {date: series.dates[n], value: seed + 1});
      assert.deepEqual(facts.end, {date: series.dates[n + 1], value: seed + 2});
    });
  }
}

test("a null close cannot complete a 200-session window or suppress a valid independent SMA50", async () => {
  const series = seriesOf(200);
  series.closes[0] = null;
  const result = await compute(series, [{name:"sma", periods:[50]}, {name:"sma", periods:[200]}]);
  assert.equal(result.closes.length, 199);
  assert.equal(result.columns.sma_50.at(-1), 175.5);
  assert.equal(result.columns.sma_200, undefined);
  assert.match(result.results[1].error, /needs 200 sessions.*199/);
});

test("default 50/200 cross cannot precede the first complete slow window", async () => {
  const series = seriesOf(201);
  const result = await compute(series, [{name:"sma"}]);
  const cross = result.results[0].crossings.at(-1);
  assert.equal(cross.since, series.dates[199]);
  assert.equal(cross.total, 0);
  assert.equal(cross.side, "above");
});

test("Bollinger and RSI have different minimum session counts", async () => {
  const request = [{name:"bollinger", periods:[20]}, {name:"rsi", periods:[20]}];
  const exact = await compute(seriesOf(20), request);
  assert.equal(exact.columns.bb_middle_20.at(-1), 10.5);
  assert.match(exact.results[1].error, /needs 21 sessions/);
  const next = await compute(seriesOf(21), request);
  assert.deepEqual(next.columns.rsi_20, [...Array(20).fill(null), 100]);
});
