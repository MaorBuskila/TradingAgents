// Run from repository root with Node.js 24: node --test p0/correlation/correlation.test.mjs
// Reviews #1791 and #1795. Both proposed guards already exist as flat() at d25ed959.
// Exercise the original TypeScript in memory, resolving its emitted .js import to the TS source.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { stripTypeScriptTypes } from "node:module";
import test from "node:test";

const source = name => readFileSync("upstream/src/compute/" + name + ".ts", "utf8");
const moduleUrl = ts => "data:text/javascript;base64," + Buffer.from(stripTypeScriptTypes(ts)).toString("base64");
const original = source("correlation").replaceAll('"./series.js"', JSON.stringify(moduleUrl(source("series"))));
const { correlate } = await import(moduleUrl(original));
const flat = n => Array(6).fill(n);
const pair = (a,b) => [{label:"A",values:a},{label:"B",values:b}];
const rising = [1,2,3,4,5,6];
const empty = [[null,null],[null,null]];

test("negative control: deleting just the guard reproduces the false correlation", async () => {
  const guard = "if (flat(xs) || flat(ys)) return null;";
  assert.ok(original.includes(guard), "Review the control against the new upstream version");
  const mutant = await import(moduleUrl(original.replace(guard,"")));
  assert.equal(mutant.correlate(pair(flat(10.2),flat(10.2)), "levels").matrix[0][1], 1);
});
for (const n of [0.1,0.7,10.2]) {
  test("constant decimals including diagonal: " + n, () => {
    assert.deepEqual(correlate(pair(flat(10.2), flat(n)), "levels").matrix, empty);
  });
}
test("one flat series, both orientations", () => {
  assert.deepEqual(correlate(pair(flat(10.2),rising),"levels").matrix, [[null,null],[null,1]]);
  assert.deepEqual(correlate(pair(rising,flat(10.2)),"levels").matrix, [[1,null],[null,null]]);
});
test("flat only after common-date alignment and dropping missing values", () => {
  const dates = [1,2,3,4,5].map(d => "2026-01-0"+d);
  const aligned = correlate([
    {label:"A", dates, values:[4,3,0.1,0.1,0.1]},
    {label:"B", dates:dates.slice(1), values:[null,1,2,3]},
  ],"levels");
  assert.equal(aligned.observations,3);
  assert.deepEqual(aligned.matrix, [[null,null],[null,1]]);
});
test("constant simple returns, despite changing levels", () => {
  assert.deepEqual(correlate(pair([1,2,4,8],[1,3,9,27]),"returns").matrix,empty);
});
test("tiny genuine moves are preserved", () => {
  const x = rising.map(i=>1+i*2**-35);
  assert.deepEqual(correlate(pair(x,x.toReversed()),"levels").matrix, [[1,-1],[-1,1]]);
});
