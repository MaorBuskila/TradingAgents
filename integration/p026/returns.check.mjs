// Run through verify.sh on the temporary patched tree.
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

test("constant geometric growth has undefined return correlation",()=>{
 const a=Array.from({length:121},(_,i)=>100*1.001**i);
 assert.deepEqual(correlate(pair(a,a),"returns").matrix,empty);
 assert.equal(correlate(pair(a,a),"levels").matrix[0][1],1);
 a[60]*=1+1e-11;
 assert.equal(correlate(pair(a,a),"returns").matrix[0][1],1);
});
