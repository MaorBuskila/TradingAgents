// Run only after #1816 is applied to a disposable upstream copy and built with ta-lib.
import assert from "node:assert/strict";
import {resolve} from "node:path";
import {pathToFileURL} from "node:url";
const dir = process.argv[2];
if (!dir) throw new Error("Usage: node candlesticks-runtime-check.mjs <built-upstream-copy>");
const {patternsOf, PATTERN_COUNT, PATTERN_NEEDS} = await import(
  pathToFileURL(resolve(dir, "dist/compute/candlesticks.js")).href
);
assert.equal(PATTERN_COUNT,61);
assert.ok(Number.isInteger(PATTERN_NEEDS) && PATTERN_NEEDS > 0);
const count=120;
const dates=Array.from({length:count},(_,i)=>new Date(Date.UTC(2023,0,i+1)).toISOString().slice(0,10));
const open=dates.map((_,i)=>100+i*.1+(i%2===0?-.5:.5));
const close=dates.map((_,i)=>100+i*.1+(i%2===0?.5:-.5));
const candles={open,close,high:open.map((o,i)=>Math.max(o,close[i])+.3),
  low:open.map((o,i)=>Math.min(o,close[i])-.3)};
const from=Math.max(PATTERN_NEEDS - 1, 40);
const results=patternsOf(dates,candles,from);
const knownDates=new Set(dates.slice(from));
assert.ok(Array.isArray(results));
for(const pattern of results) {
  assert.ok(pattern.function.startsWith("CDL"));
  assert.ok(pattern.hits.length>0);
  for(const hit of pattern.hits){
    assert.ok(knownDates.has(hit.date));
    assert.ok(["bullish","bearish","neutral"].includes(hit.reading));
  }
  for(const date of pattern.confirmed ?? []) assert.ok(knownDates.has(date));
}
for(let i=1;i<results.length;i++)assert.ok(results[i-1].hits.length<=results[i].hits.length);
console.log(JSON.stringify({packages:"actual ta-lib",patterns:results.length,catalogue:PATTERN_COUNT,checkedFrom:dates[from]}));
